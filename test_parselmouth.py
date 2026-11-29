#!/usr/bin/env python3

import numpy as np
import parselmouth
import wave
import io

def test_parselmouth():
    """Simple test to see if Parselmouth pitch detection works"""
    
    # Generate a simple sine wave (like a voice)
    sample_rate = 16000
    duration = 2.0  # 2 seconds
    frequency = 150  # 150 Hz (typical voice)
    
    t = np.linspace(0, duration, int(sample_rate * duration))
    audio_data = 0.5 * np.sin(2 * np.pi * frequency * t)
    
    print(f"🧪 Testing with synthetic voice: {len(audio_data)} samples, {frequency}Hz")
    print(f"📊 Audio stats: min={audio_data.min():.3f}, max={audio_data.max():.3f}, rms={np.sqrt(np.mean(audio_data**2)):.3f}")
    
    try:
        # Create Parselmouth Sound object
        sound = parselmouth.Sound(audio_data, sampling_frequency=sample_rate)
        
        # Extract pitch
        pitch = sound.to_pitch(
            time_step=0.01,
            pitch_floor=50,
            pitch_ceiling=800
        )
        
        # Get pitch values
        pitch_values = pitch.selected_array['frequency']
        times = pitch.xs()
        
        voiced_frames = np.sum(pitch_values > 0)
        
        print(f"🎵 Parselmouth results:")
        print(f"   Total frames: {len(pitch_values)}")
        print(f"   Voiced frames: {voiced_frames}")
        print(f"   Success rate: {voiced_frames/len(pitch_values)*100:.1f}%")
        
        if voiced_frames > 0:
            voiced_pitch = pitch_values[pitch_values > 0]
            print(f"   Detected pitch range: {voiced_pitch.min():.1f} - {voiced_pitch.max():.1f} Hz")
            print(f"   Expected: ~{frequency} Hz")
            print("✅ Parselmouth is working!")
            return True
        else:
            print("❌ No voiced frames detected - Parselmouth issue!")
            return False
            
    except Exception as e:
        print(f"💥 Parselmouth error: {e}")
        return False

if __name__ == "__main__":
    test_parselmouth()
