import asyncio
import websockets
import json
import numpy as np
import logging
from typing import Dict, Any
import io
import wave
import traceback
import tempfile
import os
from pydub import AudioSegment

from audio_processor import VoiceProcessor
from transcriber import RealTimeTranscriber, TextPitchMapper

# Set up logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

class Step2VoiceServer:
    """
    Properly implemented Step 2 server with fixed async/await patterns
    """
    def __init__(self, host: str = "localhost", port: int = 5000):
        self.host = host
        self.port = port
        
        # Initialize processors with proper error handling
        logger.info("🔧 Initializing voice processor...")
        self.voice_processor = VoiceProcessor()
        
        logger.info("🔧 Initializing transcriber...")
        self.transcriber = RealTimeTranscriber(model_size="base", use_faster_whisper=True)
        
        logger.info("🔧 Initializing text mapper...")
        self.text_mapper = TextPitchMapper()
        
        # Configuration
        self.config = {
            "smoothing_level": "medium",
            "sample_rate": 16000,
            "confidence_threshold": 0.6
        }
        
        logger.info("✅ Step 2 Voice Server fully initialized!")
    
    async def handle_client(self, websocket):
        """Handle WebSocket client connections with proper error handling"""
        client_address = websocket.remote_address
        logger.info(f"🔌 Client connected: {client_address}")
        
        try:
            async for message in websocket:
                await self.process_message(websocket, message)
                
        except websockets.exceptions.ConnectionClosedOK:
            logger.info(f"👋 Client disconnected cleanly: {client_address}")
        except websockets.exceptions.ConnectionClosedError as e:
            logger.warning(f"⚠️ Client connection error: {client_address} - {e}")
        except Exception as e:
            logger.error(f"💥 Error handling client {client_address}: {e}")
            logger.error(traceback.format_exc())
    
    async def process_message(self, websocket, message):
        """Process incoming WebSocket messages with proper async handling"""
        try:
            if isinstance(message, bytes):
                # Audio data received - process it
                logger.info(f"🎵 Received audio data: {len(message)} bytes")
                await self.process_voice_audio(websocket, message)
            else:
                # JSON command received
                try:
                    data = json.loads(message)
                    await self.process_command(websocket, data)
                except json.JSONDecodeError as e:
                    logger.error(f"❌ Invalid JSON received: {e}")
                    await self.send_error(websocket, f"Invalid JSON: {str(e)}")
                    
        except Exception as e:
            logger.error(f"💥 Error processing message: {e}")
            logger.error(traceback.format_exc())
            await self.send_error(websocket, f"Message processing error: {str(e)}")
    
    async def process_voice_audio(self, websocket, audio_bytes):
        """
        Main voice processing pipeline with enhanced debugging
        """
        try:
            logger.info(f"🎤 Processing audio chunk: {len(audio_bytes)} bytes")
            
            # Convert bytes to numpy array
            audio_data = self.bytes_to_audio(audio_bytes)
            
            if len(audio_data) == 0:
                logger.warning("⚠️ Empty audio data received")
                await self.send_error(websocket, "Empty audio data")
                return
            
            # Enhanced audio debugging
            duration = len(audio_data) / 16000  # Assuming 16kHz sample rate
            rms = np.sqrt(np.mean(audio_data**2))
            max_val = np.max(np.abs(audio_data))
            logger.info(f"📊 Audio: {len(audio_data)} samples ({duration:.2f}s), RMS={rms:.4f}, Max={max_val:.4f}")
            
            # Check if audio has sufficient energy
            if rms < 0.001:
                logger.warning(f"⚠️ Very low audio level: RMS={rms:.6f}")
                await self.send_error(websocket, "Audio level too low - try speaking louder")
                return
            
            # Step 1: Extract pitch curve with smoothing
            logger.info("🎵 Extracting pitch curve...")
            pitch_curve = self.voice_processor.extract_pitch(
                audio_data, 
                smoothing_level=self.config["smoothing_level"]
            )
            
            if len(pitch_curve) == 0:
                logger.warning("⚠️ No pitch data extracted from audio")
                await self.send_error(websocket, "No pitch data could be extracted - try speaking louder or closer to microphone")
                return
            
            logger.info(f"✅ Extracted {len(pitch_curve)} pitch points")
            
            # Convert tuples to just pitch values for visualization
            if pitch_curve and isinstance(pitch_curve[0], tuple):
                pitch_values = [pitch for time, pitch in pitch_curve]
                # For normalization, we still need the original tuples
                normalized_pitch_tuples = self.voice_processor.normalize_pitch_curve(
                    pitch_curve, 
                    target_range=(-1.0, 1.0)
                )
                # Extract just the normalized pitch values for frontend
                normalized_pitch = [pitch for time, pitch in normalized_pitch_tuples]
            else:
                # If it's already just pitch values, handle differently
                pitch_values = pitch_curve
                # Create fake time values and normalize
                fake_times = list(range(len(pitch_values)))
                fake_tuples = list(zip(fake_times, pitch_values))
                normalized_pitch_tuples = self.voice_processor.normalize_pitch_curve(
                    fake_tuples, 
                    target_range=(-1.0, 1.0)
                )
                normalized_pitch = [pitch for time, pitch in normalized_pitch_tuples]
            
            logger.info(f"📈 Extracted {len(pitch_curve)} pitch points, range: {min(pitch_values):.1f}-{max(pitch_values):.1f} Hz")
            
            # Step 2: Transcribe audio to words
            logger.info("🗣️ Transcribing audio...")
            words = self.transcriber.transcribe_chunk(
                audio_data, 
                sample_rate=self.config["sample_rate"]
            )
            
            # Filter by confidence
            confident_words = self.transcriber.filter_confident_words(
                words, 
                confidence_threshold=self.config["confidence_threshold"]
            )
            
            logger.info(f"📝 Transcribed {len(confident_words)} confident words from {len(words)} total")
            
            # Step 3: Map words to pitch
            mapped_words = self.text_mapper.map_words_to_pitch(
                confident_words, 
                normalized_pitch_tuples  # Use the tuples, not just pitch values
            )
            
            # Prepare response
            duration = len(audio_data) / self.config["sample_rate"]  # Audio duration in seconds
            
            response = {
                "type": "audio_processed",
                "pitch_curve": normalized_pitch.tolist() if hasattr(normalized_pitch, 'tolist') else list(normalized_pitch),
                "pitch_times": [i * 0.01 for i in range(len(normalized_pitch))],  # Time stamps for pitch points
                "duration": duration,
                "words": mapped_words,
                "raw_pitch_points": len(pitch_curve),
                "transcription": " ".join([w.get('text', '') for w in confident_words]),
                "config": self.config.copy(),
                "debug": {
                    "audio_length": len(audio_data),
                    "pitch_points": len(pitch_curve),
                    "normalized_points": len(normalized_pitch),
                    "total_words": len(words),
                    "confident_words": len(confident_words)
                }
            }
            
            # Send results to frontend
            await websocket.send(json.dumps(response))
            logger.info("✅ Sent response to frontend successfully")
            
        except Exception as e:
            logger.error(f"💥 Error processing audio: {e}")
            logger.error(traceback.format_exc())
            await self.send_error(websocket, f"Audio processing error: {str(e)}")
    
    async def process_command(self, websocket, data):
        """Process configuration commands from client"""
        try:
            command = data.get("type")
            
            if command == "update_config":
                new_config = data.get("config", {})
                self.config.update(new_config)
                
                await websocket.send(json.dumps({
                    "type": "config_updated",
                    "config": self.config
                }))
                logger.info(f"⚙️ Config updated: {new_config}")
                
            elif command == "get_config":
                await websocket.send(json.dumps({
                    "type": "current_config",
                    "config": self.config
                }))
                
            elif command == "ping":
                await websocket.send(json.dumps({
                    "type": "pong",
                    "timestamp": data.get("timestamp")
                }))
                
            else:
                logger.warning(f"⚠️ Unknown command: {command}")
                await self.send_error(websocket, f"Unknown command: {command}")
                
        except Exception as e:
            logger.error(f"💥 Error processing command: {e}")
            await self.send_error(websocket, f"Command processing error: {str(e)}")
    
    async def send_error(self, websocket, message):
        """Send error message to client"""
        try:
            await websocket.send(json.dumps({
                "type": "error",
                "message": message
            }))
        except Exception as e:
            logger.error(f"💥 Failed to send error message: {e}")
    
    def bytes_to_audio(self, audio_bytes: bytes) -> np.ndarray:
        """Convert audio bytes to numpy array with WebM/Opus support"""
        try:
            logger.info(f"🎵 Converting {len(audio_bytes)} bytes to audio")
            
            # First try: Direct WAV parsing
            try:
                with io.BytesIO(audio_bytes) as wav_io:
                    with wave.open(wav_io, 'rb') as wav_file:
                        frames = wav_file.readframes(-1)
                        sample_width = wav_file.getsampwidth()
                        sample_rate = wav_file.getframerate()
                        
                        # Handle different sample widths
                        if sample_width == 1:
                            audio_data = np.frombuffer(frames, dtype=np.uint8).astype(np.float32)
                            audio_data = (audio_data - 128) / 128.0  # Convert to [-1, 1]
                        elif sample_width == 2:
                            audio_data = np.frombuffer(frames, dtype=np.int16).astype(np.float32)
                            audio_data = audio_data / 32768.0  # Convert to [-1, 1]
                        elif sample_width == 4:
                            audio_data = np.frombuffer(frames, dtype=np.int32).astype(np.float32)
                            audio_data = audio_data / 2147483648.0  # Convert to [-1, 1]
                        else:
                            raise ValueError(f"Unsupported sample width: {sample_width}")
                        
                        logger.info(f"✅ Parsed WAV: {len(audio_data)} samples, {sample_rate}Hz, {sample_width} bytes/sample")
                        return audio_data
                        
            except Exception as wav_error:
                logger.info(f"📝 WAV parsing failed: {wav_error}")
            
            # Second try: Use pydub for WebM/Opus/other formats
            try:
                # BYPASS PYDUB - Try direct ffmpeg conversion
                import subprocess
                
                # Write bytes to temporary input file
                with tempfile.NamedTemporaryFile(delete=False, suffix='.webm') as temp_input:
                    temp_input.write(audio_bytes)
                    input_path = temp_input.name
                
                # Create temporary output file
                with tempfile.NamedTemporaryFile(delete=False, suffix='.wav') as temp_output:
                    output_path = temp_output.name
                
                # Use ffmpeg directly for better audio quality
                try:
                    result = subprocess.run([
                        'ffmpeg', '-y', '-i', input_path,
                        '-acodec', 'pcm_s16le',  # 16-bit PCM
                        '-ar', '16000',          # 16kHz sample rate
                        '-ac', '1',              # Mono
                        '-f', 'wav',             # WAV format
                        output_path
                    ], capture_output=True, text=True, timeout=30)
                    
                    if result.returncode == 0:
                        # Read the converted WAV file
                        with wave.open(output_path, 'rb') as wav_file:
                            frames = wav_file.readframes(-1)
                            audio_data = np.frombuffer(frames, dtype=np.int16).astype(np.float32)
                            audio_data = audio_data / 32768.0  # Convert to [-1, 1]
                        
                        logger.info(f"✅ Converted with ffmpeg: {len(audio_data)} samples, 16000Hz")
                        
                        # Clean up temp files
                        os.unlink(input_path)
                        os.unlink(output_path)
                        
                        return audio_data
                    else:
                        logger.warning(f"⚠️ FFmpeg failed: {result.stderr}")
                        raise Exception("FFmpeg conversion failed")
                        
                except (subprocess.TimeoutExpired, subprocess.CalledProcessError, FileNotFoundError) as e:
                    logger.warning(f"⚠️ FFmpeg not available or failed: {e}")
                    # Fall back to pydub
                    pass
                
                # FALLBACK: Use pydub (original method)
                audio_segment = AudioSegment.from_file(input_path)
                
                # Convert to mono if stereo
                if audio_segment.channels > 1:
                    audio_segment = audio_segment.set_channels(1)
                
                # Convert to 16kHz for Whisper
                audio_segment = audio_segment.set_frame_rate(16000)
                
                # Get raw audio data
                raw_data = audio_segment.raw_data
                audio_data = np.frombuffer(raw_data, dtype=np.int16).astype(np.float32)
                audio_data = audio_data / 32768.0  # Convert to [-1, 1]
                
                # Clean up temp file
                os.unlink(input_path)
                
                logger.info(f"✅ Converted with pydub: {len(audio_data)} samples, {audio_segment.frame_rate}Hz")
                
                # DEBUG: Save raw audio for analysis
                debug_path = f"/tmp/debug_audio_{len(audio_data)}.wav"
                try:
                    import scipy.io.wavfile
                    scipy.io.wavfile.write(debug_path, 16000, (audio_data * 32767).astype(np.int16))
                    logger.info(f"🔍 DEBUG: Saved audio to {debug_path}")
                except Exception as debug_e:
                    logger.info(f"🔍 DEBUG save failed: {debug_e}")
                
                return audio_data
                
            except Exception as pydub_error:
                logger.info(f"📝 Pydub conversion failed: {pydub_error}")
                # Clean up temp file if it exists
                try:
                    if 'input_path' in locals():
                        os.unlink(input_path)
                except:
                    pass
            
            # Third try: Raw float32
            try:
                audio_data = np.frombuffer(audio_bytes, dtype=np.float32)
                logger.info(f"✅ Parsed as raw float32: {len(audio_data)} samples")
                return audio_data
            except Exception as float_error:
                logger.info(f"📝 Float32 parsing failed: {float_error}")
            
            # Fourth try: Raw int16
            try:
                audio_data = np.frombuffer(audio_bytes, dtype=np.int16).astype(np.float32)
                audio_data = audio_data / 32768.0  # Convert to [-1, 1]
                logger.info(f"✅ Parsed as raw int16: {len(audio_data)} samples")
                return audio_data
            except Exception as int_error:
                logger.error(f"💥 All audio parsing methods failed: {int_error}")
            
            # If all else fails, return empty
            logger.error("💥 Could not parse audio data with any method")
            return np.array([])
            
        except Exception as e:
            logger.error(f"💥 Unexpected error in audio conversion: {e}")
            return np.array([])
    
    async def start_server(self):
        """Start the WebSocket server with proper async patterns"""
        logger.info(f"🚀 Starting Step 2 Voice Server on {self.host}:{self.port}")
        
        try:
            # Start server with proper configuration
            server = await websockets.serve(
                self.handle_client,
                self.host,
                self.port,
                max_size=50 * 1024 * 1024,  # 50MB for large audio files
                ping_interval=30,  # Keep connection alive
                ping_timeout=60,
                close_timeout=10
            )
            
            logger.info(f"✅ Server running on ws://{self.host}:{self.port}")
            logger.info("🎙️ Ready for voice input!")
            
            return server
            
        except Exception as e:
            logger.error(f"💥 Failed to start server: {e}")
            raise

async def main():
    """Main entry point with proper async/await"""
    try:
        host = os.getenv("VOICE_SERVER_HOST", "localhost")
        port = int(os.getenv("VOICE_SERVER_PORT", "5000"))
        server = Step2VoiceServer(host=host, port=port)
        
        # Start the server
        websocket_server = await server.start_server()
        
        # Keep running forever
        logger.info("🔄 Server is running... Press Ctrl+C to stop")
        await asyncio.Future()  # Run forever
        
    except KeyboardInterrupt:
        logger.info("🛑 Server stopped by user")
    except Exception as e:
        logger.error(f"💥 Server error: {e}")
        logger.error(traceback.format_exc())

if __name__ == "__main__":
    asyncio.run(main())
