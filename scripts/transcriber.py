import whisper
from faster_whisper import WhisperModel
import numpy as np
from typing import List, Dict, Optional
import json
import logging

class RealTimeTranscriber:
    def __init__(self, model_size: str = "base", use_faster_whisper: bool = True):
        """
        Initialize transcriber for real-time processing
        
        Args:
            model_size: "tiny", "base", "small", "medium", "large"
            use_faster_whisper: Use faster-whisper for better performance
        """
        self.use_faster_whisper = use_faster_whisper
        
        if use_faster_whisper:
            self.model = WhisperModel(model_size, device="cpu", compute_type="int8")
        else:
            self.model = whisper.load_model(model_size)
            
        logging.info(f"Loaded Whisper model: {model_size}")
    
    def transcribe_chunk(self, audio_data: np.ndarray, 
                        sample_rate: int = 16000) -> List[Dict]:
        """
        Transcribe audio chunk with word-level timestamps
        
        Args:
            audio_data: Raw audio samples (float32)
            sample_rate: Audio sample rate
            
        Returns:
            List of word dictionaries with text, start, end times
        """
        try:
            if self.use_faster_whisper:
                return self._transcribe_faster_whisper(audio_data, sample_rate)
            else:
                return self._transcribe_openai_whisper(audio_data, sample_rate)
        except Exception as e:
            logging.error(f"Transcription error: {e}")
            return []
    
    def _transcribe_faster_whisper(self, audio_data: np.ndarray, 
                                  sample_rate: int) -> List[Dict]:
        """Transcribe using faster-whisper"""
        segments, info = self.model.transcribe(
            audio_data,
            word_timestamps=True,
            language="en"  # Can be made configurable
        )
        
        words = []
        for segment in segments:
            if hasattr(segment, 'words') and segment.words:
                for word in segment.words:
                    words.append({
                        "text": word.word.strip(),
                        "start": word.start,
                        "end": word.end,
                        "confidence": getattr(word, 'probability', 1.0)
                    })
        
        return words
    
    def _transcribe_openai_whisper(self, audio_data: np.ndarray, 
                                  sample_rate: int) -> List[Dict]:
        """Transcribe using OpenAI Whisper"""
        result = self.model.transcribe(
            audio_data,
            word_timestamps=True,
            language="en"
        )
        
        words = []
        if 'segments' in result:
            for segment in result['segments']:
                if 'words' in segment:
                    for word in segment['words']:
                        words.append({
                            "text": word['word'].strip(),
                            "start": word['start'],
                            "end": word['end'],
                            "confidence": getattr(word, 'probability', 1.0)
                        })
        
        return words
    
    def filter_confident_words(self, words: List[Dict], 
                             confidence_threshold: float = 0.6) -> List[Dict]:
        """Filter words by confidence score"""
        return [w for w in words if w.get('confidence', 1.0) >= confidence_threshold]

class TextPitchMapper:
    """Maps transcribed text to pitch curve data"""
    
    @staticmethod
    def map_words_to_pitch(words: List[Dict], 
                          pitch_curve: List[tuple],
                          interpolation_points: int = 50) -> List[Dict]:
        """
        Map each word to its corresponding pitch curve segment
        
        Args:
            words: List of word dictionaries with timing
            pitch_curve: List of (time, pitch) tuples
            interpolation_points: Points per word for smooth curves
            
        Returns:
            Words with associated pitch curve segments
        """
        if not words or not pitch_curve:
            return []
            
        # Convert pitch curve to numpy arrays for easier indexing
        times = np.array([p[0] for p in pitch_curve])
        pitches = np.array([p[1] for p in pitch_curve])
        
        mapped_words = []
        
        for word in words:
            word_start = word['start']
            word_end = word['end']
            
            # Find pitch points within word timing
            mask = (times >= word_start) & (times <= word_end)
            
            if np.any(mask):
                word_times = times[mask]
                word_pitches = pitches[mask]
                
                # Create interpolated curve for this word
                if len(word_times) > 1:
                    from scipy.interpolate import interp1d
                    f = interp1d(word_times, word_pitches, 
                               kind='linear', fill_value='extrapolate')
                    
                    # Generate smooth points for visualization
                    t_smooth = np.linspace(word_start, word_end, interpolation_points)
                    p_smooth = f(t_smooth)
                    
                    word_curve = list(zip(t_smooth, p_smooth))
                else:
                    # Single point or no points - use linear interpolation
                    avg_pitch = np.mean(word_pitches) if len(word_pitches) > 0 else 0
                    word_curve = [(word_start, avg_pitch), (word_end, avg_pitch)]
                
                mapped_word = word.copy()
                mapped_word['pitch_curve'] = word_curve
                mapped_words.append(mapped_word)
        
        return mapped_words
