// Background worker that replaces the Python WebSocket server.
// Receives a 16 kHz mono recording, runs the ported pitch pipeline and
// Whisper (via Transformers.js), and replies with the same
// `audio_processed` / `error` messages the server used to send.

import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
import { analysePitch, buildResponse } from './voice-pipeline.js';

// Same Whisper size as the Python server ("base"), exported with word-level
// timestamps. Downloaded once (~95 MB with WebGPU, ~77 MB without) and cached
// by the browser.
const MODEL_ID = 'onnx-community/whisper-base_timestamped';
env.allowLocalModels = false;

let transcriberPromise = null;

function createTranscriber(options) {
    // Report one steadily increasing percentage for the whole download.
    const files = new Map();
    let sawTotal = false, shown = -1;
    const report = value => {
        const progress = Math.min(100, Math.round(value));
        if (progress > shown) {
            shown = progress;
            self.postMessage({ type: 'progress', progress });
        }
    };
    return pipeline('automatic-speech-recognition', MODEL_ID, {
        ...options,
        progress_callback: info => {
            if (info.status === 'progress_total') {
                sawTotal = true;
                report(info.progress);
            } else if (!sawTotal && info.status === 'progress' && info.total) {
                files.set(info.file, info);
                let loaded = 0, total = 0;
                for (const f of files.values()) { loaded += f.loaded; total += f.total; }
                report((loaded / total) * 100);
            }
        }
    });
}

// Which precision the GPU can run the encoder in, or null without WebGPU.
async function gpuEncoderType() {
    try {
        if (!navigator.gpu) return null;
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) return null;
        return adapter.features.has('shader-f16') ? 'fp16' : 'fp32';
    } catch {
        return null;
    }
}

async function loadFastestTranscriber() {
    // Fastest setup measured: the encoder (one big pass over the audio) on the
    // GPU, the decoder (many tiny steps, one per word piece) on the CPU with the
    // same 8-bit weights as before. About 2x faster than CPU-only, with no
    // slow first run. Falls back to CPU-only when WebGPU isn't available.
    const encoderType = await gpuEncoderType();
    if (encoderType) {
        let asr = null;
        try {
            asr = await createTranscriber({
                device: { encoder_model: 'webgpu', decoder_model_merged: 'wasm' },
                dtype: { encoder_model: encoderType, decoder_model_merged: 'q8' }
            });
            // Prove the GPU path works (and compile its shaders) on 1 s of silence.
            await asr(new Float32Array(16000), { language: 'english', task: 'transcribe' });
            return asr;
        } catch (error) {
            console.warn('WebGPU speech model unavailable; using the CPU instead.', error);
            if (asr) asr.dispose().catch(() => {});
        }
    }
    return createTranscriber({ device: 'wasm', dtype: 'q8' });
}

function loadTranscriber() {
    if (!transcriberPromise) {
        transcriberPromise = loadFastestTranscriber().catch(error => {
            transcriberPromise = null;
            throw error;
        });
    }
    return transcriberPromise;
}

// Equivalent of RealTimeTranscriber.transcribe_chunk: words with timings.
async function transcribe(audio, sampleRate) {
    const asr = await loadTranscriber();
    const duration = audio.length / sampleRate;
    const options = { language: 'english', task: 'transcribe' };
    if (duration > 30) Object.assign(options, { chunk_length_s: 30, stride_length_s: 5 });
    try {
        const output = await asr(audio, { ...options, return_timestamps: 'word' });
        return (output.chunks ?? [])
            .map(chunk => ({
                text: chunk.text.trim(),
                start: chunk.timestamp?.[0] ?? 0,
                end: chunk.timestamp?.[1] ?? duration,
                confidence: 1.0
            }))
            .filter(word => word.text);
    } catch (error) {
        // Word timing failed: fall back to plain text with evenly spread timings.
        console.warn('Word timestamps unavailable; using plain transcription.', error);
        const output = await asr(audio, options);
        const tokens = (output.text ?? '').trim().split(/\s+/).filter(Boolean);
        return tokens.map((text, i) => ({
            text,
            start: (i * duration) / tokens.length,
            end: ((i + 1) * duration) / tokens.length,
            confidence: 1.0
        }));
    }
}

self.onmessage = async ({ data }) => {
    if (data.type === 'load') {
        try {
            await loadTranscriber();
            self.postMessage({ type: 'ready' });
        } catch (error) {
            self.postMessage({ type: 'load_error', message: String(error?.message ?? error) });
        }
        return;
    }

    if (data.type === 'process') {
        const { id, audio, config } = data;
        let result;
        try {
            const pitch = analysePitch(audio, config);
            if (pitch.type === 'error') {
                result = pitch;
            } else {
                const words = await transcribe(audio, config.sample_rate);
                result = buildResponse(audio, pitch, words, config);
            }
        } catch (error) {
            result = { type: 'error', message: `Audio processing error: ${error?.message ?? error}` };
        }
        self.postMessage({ type: 'result', id, result });
    }
};
