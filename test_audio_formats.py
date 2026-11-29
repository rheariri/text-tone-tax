#!/usr/bin/env python3

import numpy as np
import parselmouth
import tempfile
import os
from pydub import AudioSegment

def test_browser_audio_format():
    """Test different audio format conversions to find what works"""
    
    # Create test audio that we know should work
    sample_rate = 16000
    duration = 2.0
    frequency = 200  # Clear voice frequency
    
    t = np.linspace(0, duration, int(sample_rate * duration))
    test_audio = 0.3 * np.sin(2 * np.pi * frequency * t)  # Quieter like real speech
    
    print(f"🎯 Testing with {frequency}Hz sine wave, RMS: {np.sqrt(np.mean(test_audio**2)):.3f}")
    
    # Test 1: Direct numpy array (this should work)
    print("\n1️⃣ Testing direct numpy array:")
    test_parselmouth_pitch(test_audio, sample_rate)
    
    # Test 2: Convert to int16 format (like browser might send)
    print("\n2️⃣ Testing int16 format:")
    int16_audio = (test_audio * 32767).astype(np.int16)
    float_audio = int16_audio.astype(np.float32) / 32768.0
    test_parselmouth_pitch(float_audio, sample_rate)
    
    # Test 3: Convert via pydub (like our current method)
    print("\n3️⃣ Testing pydub conversion:")
    try:
        # Convert to AudioSegment
        int16_audio = (test_audio * 32767).astype(np.int16)
        audio_segment = AudioSegment(
            int16_audio.tobytes(),
            frame_rate=sample_rate,
            sample_width=2,
            channels=1
        )
        
        # Convert back to float
        raw_data = audio_segment.raw_data
        converted_audio = np.frombuffer(raw_data, dtype=np.int16).astype(np.float32) / 32768.0
        
        print(f"   Original RMS: {np.sqrt(np.mean(test_audio**2)):.3f}")
        print(f"   Converted RMS: {np.sqrt(np.mean(converted_audio**2)):.3f}")
        
        test_parselmouth_pitch(converted_audio, sample_rate)
        
    except Exception as e:
        print(f"   ❌ Pydub conversion failed: {e}")

def test_parselmouth_pitch(audio_data, sample_rate):
    """Test pitch extraction with given audio"""
    try:
        sound = parselmouth.Sound(audio_data, sampling_frequency=sample_rate)
        
        pitch = sound.to_pitch(
            time_step=0.01,
            pitch_floor=50,
            pitch_ceiling=800
        )
        
        pitch_values = pitch.selected_array['frequency']
        voiced_frames = np.sum(pitch_values > 0)
        
        print(f"   Frames: {len(pitch_values)}, Voiced: {voiced_frames} ({voiced_frames/len(pitch_values)*100:.1f}%)")
        
        if voiced_frames > 0:
            voiced_pitch = pitch_values[pitch_values > 0]
            print(f"   ✅ Detected pitch: {voiced_pitch.min():.1f} - {voiced_pitch.max():.1f} Hz")
        else:
            print(f"   ❌ No pitch detected!")
            
    except Exception as e:
        print(f"   💥 Error: {e}")

if __name__ == "__main__":
    test_browser_audio_format()
