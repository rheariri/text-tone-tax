// In-browser replacement for the Python WebSocket backend.
// Decodes a MediaRecorder recording to 16 kHz mono (what the server did
// with ffmpeg) and hands it to voice-worker.js, which returns the same
// message format the server sent.
(function () {
    const TARGET_RATE = 16000;

    async function decodeToMono16k(blob) {
        const data = await blob.arrayBuffer();
        if (!data.byteLength) return new Float32Array(0);
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const ctx = new AudioCtx();
        let decoded;
        try {
            decoded = await new Promise((resolve, reject) => {
                const promise = ctx.decodeAudioData(data, resolve, reject);
                if (promise && promise.then) promise.then(resolve, reject);
            });
        } finally {
            if (ctx.close) ctx.close();
        }
        // Resample and down-mix (stereo -> 0.5 * (L + R)) like `ffmpeg -ar 16000 -ac 1`.
        const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        const length = Math.max(1, Math.round(decoded.duration * TARGET_RATE));
        const offline = new OfflineCtx(1, length, TARGET_RATE);
        const source = offline.createBufferSource();
        source.buffer = decoded;
        source.connect(offline.destination);
        source.start();
        const rendered = await offline.startRendering();
        return rendered.getChannelData(0).slice();
    }

    class BrowserVoiceEngine {
        constructor({ onProgress } = {}) {
            this.onProgress = onProgress;
            this.worker = null;
            this.ready = null;
            this.pending = new Map();
            this.nextId = 1;
        }

        load() {
            if (this.ready) return this.ready;
            this.worker = new Worker(new URL('voice-worker.js', document.baseURI), { type: 'module' });
            this.ready = new Promise((resolve, reject) => {
                this.worker.onmessage = ({ data }) => {
                    if (data.type === 'progress') {
                        if (this.onProgress) this.onProgress(data.progress);
                    } else if (data.type === 'ready') {
                        resolve();
                    } else if (data.type === 'load_error') {
                        reject(new Error(data.message));
                    } else if (data.type === 'result') {
                        const request = this.pending.get(data.id);
                        if (request) {
                            this.pending.delete(data.id);
                            request.resolve(data.result);
                        }
                    }
                };
                this.worker.onerror = event => {
                    const error = new Error(event.message || 'The speech worker could not start.');
                    reject(error);
                    for (const request of this.pending.values()) request.reject(error);
                    this.pending.clear();
                };
            });
            this.worker.postMessage({ type: 'load' });
            return this.ready;
        }

        async process(blob, config) {
            await this.load();
            let audio;
            try {
                audio = await decodeToMono16k(blob);
            } catch (error) {
                return { type: 'error', message: `Audio processing error: could not decode the recording (${error.message || error})` };
            }
            const id = this.nextId++;
            return new Promise((resolve, reject) => {
                this.pending.set(id, { resolve, reject });
                this.worker.postMessage({ type: 'process', id, audio, config }, [audio.buffer]);
            });
        }

        dispose() {
            if (this.worker) this.worker.terminate();
            this.worker = null;
            this.ready = null;
            this.pending.clear();
        }
    }

    window.BrowserVoiceEngine = BrowserVoiceEngine;
})();
