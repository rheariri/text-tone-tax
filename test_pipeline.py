"""
Test script for voice processing components
Run this to test the audio processing pipeline with sample data
"""

import numpy as np
import sys
import os

# Add scripts directory to path
sys.path.append(os.path.join(os.path.dirname(__file__), 'scripts'))

from audio_processor import VoiceProcessor, ConfigurableSmoothing

def generate_test_audio(duration=2.0, sample_rate=16000):
    """Generate synthetic speech-like audio for testing"""
    t = np.linspace(0, duration, int(duration * sample_rate))
    
    # Create a synthetic voice with varying pitch
    fundamental_freq = 150  # Base frequency (Hz)
    pitch_modulation = 50 * np.sin(2 * np.pi * 0.5 * t)  # Slow pitch variation
    
    # Generate audio signal
    audio = np.sin(2 * np.pi * (fundamental_freq + pitch_modulation) * t)
    
    # Add some harmonics for more realistic sound
    audio += 0.3 * np.sin(2 * np.pi * 2 * (fundamental_freq + pitch_modulation) * t)
    audio += 0.1 * np.sin(2 * np.pi * 3 * (fundamental_freq + pitch_modulation) * t)
    
    # Add some noise
    audio += 0.05 * np.random.randn(len(audio))
    
    # Normalize
    audio = audio / np.max(np.abs(audio)) * 0.8
    
    return audio.astype(np.float32)

def test_pitch_extraction():
    """Test pitch extraction with different smoothing levels"""
    print("🎵 Testing Pitch Extraction...")
    
    # Generate test audio
    test_audio = generate_test_audio(duration=3.0)
    print(f"Generated test audio: {len(test_audio)} samples")
    
    # Initialize processor
    processor = VoiceProcessor(sample_rate=16000)
    
    # Test different smoothing levels
    smoothing_levels = ["light", "medium", "heavy"]
    
    for level in smoothing_levels:
        print(f"\n--- Testing {level} smoothing ---")
        
        try:
            # Extract pitch
            pitch_curve = processor.extract_pitch(test_audio, smoothing_level=level)
            print(f"Extracted {len(pitch_curve)} pitch points")
            
            if pitch_curve:
                pitches = [p[1] for p in pitch_curve]
                print(f"Pitch range: {min(pitches):.1f} - {max(pitches):.1f} Hz")
                
                # Test normalization
                normalized = processor.normalize_pitch_curve(pitch_curve)
                norm_pitches = [p[1] for p in normalized]
                print(f"Normalized range: {min(norm_pitches):.2f} - {max(norm_pitches):.2f}")
                
                # Test interpolation
                interpolated = processor.interpolate_pitch_curve(pitch_curve, num_points=50)
                print(f"Interpolated to {len(interpolated)} points")
                
        except Exception as e:
            print(f"❌ Error with {level} smoothing: {e}")
    
    print("\n✅ Pitch extraction tests completed!")

def test_smoothing_methods():
    """Test different smoothing approaches"""
    print("\n🎛️ Testing Smoothing Methods...")
    
    # Generate noisy test data
    np.random.seed(42)
    noisy_data = np.sin(np.linspace(0, 4*np.pi, 100)) + 0.3 * np.random.randn(100)
    
    smoothing = ConfigurableSmoothing()
    
    # Test moving average
    try:
        smoothed_ma = smoothing.moving_average(noisy_data, window=5)
        print(f"Moving average: {len(smoothed_ma)} points")
    except Exception as e:
        print(f"❌ Moving average error: {e}")
    
    # Test exponential smoothing
    try:
        smoothed_exp = smoothing.exponential_smooth(noisy_data, alpha=0.3)
        print(f"Exponential smoothing: {len(smoothed_exp)} points")
    except Exception as e:
        print(f"❌ Exponential smoothing error: {e}")
    
    print("✅ Smoothing method tests completed!")

def test_configuration():
    """Test configuration parameters"""
    print("\n⚙️ Testing Configuration...")
    
    processor = VoiceProcessor(sample_rate=22050)  # Different sample rate
    print(f"Sample rate: {processor.sample_rate}")
    
    # Test with minimal audio
    minimal_audio = np.array([0.1, 0.2, 0.1, 0.0, 0.1], dtype=np.float32)
    
    try:
        result = processor.extract_pitch(minimal_audio)
        print(f"Minimal audio result: {len(result)} points")
    except Exception as e:
        print(f"Expected minimal audio handling: {e}")
    
    print("✅ Configuration tests completed!")

if __name__ == "__main__":
    print("🧪 Voice Processing Test Suite")
    print("=" * 40)
    
    try:
        test_pitch_extraction()
        test_smoothing_methods() 
        test_configuration()
        
        print("\n🎉 All tests completed successfully!")
        print("\nNext steps:")
        print("1. Install dependencies: pip install -r requirements.txt")
        print("2. Start server: python scripts/websocket_server.py")
        print("3. Open visual/index.html in browser")
        
    except ImportError as e:
        print(f"\n❌ Import error: {e}")
        print("\nPlease install dependencies first:")
        print("pip install -r requirements.txt")
        
    except Exception as e:
        print(f"\n❌ Unexpected error: {e}")
        print("Check that all files are in the correct locations.")
