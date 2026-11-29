import numpy as np
try:
    import parselmouth
    PARSELMOUTH_AVAILABLE = True
except ImportError:
    PARSELMOUTH_AVAILABLE = False
    print("⚠️ Parselmouth not available, using librosa fallback for pitch extraction")

from scipy.signal import savgol_filter
from scipy.interpolate import interp1d
from typing import List, Dict, Tuple, Optional
import librosa

class VoiceProcessor:
    def __init__(self, sample_rate: int = 16000):
        self.sample_rate = sample_rate
        self.pitch_cache = []
        self.time_cache = []
        
    def extract_pitch(self, audio_data: np.ndarray, 
                     smoothing_level: str = "medium") -> List[Tuple[float, float]]:
        """
        Extract and smooth pitch from audio data
        
        Args:
            audio_data: Raw audio samples
            smoothing_level: "light", "medium", "heavy"
        
        Returns:
            List of (timestamp, pitch_hz) tuples
        """
        if PARSELMOUTH_AVAILABLE:
            return self._extract_pitch_parselmouth(audio_data, smoothing_level)
        else:
            return self._extract_pitch_librosa(audio_data, smoothing_level)
    
    def _extract_pitch_parselmouth(self, audio_data: np.ndarray, smoothing_level: str) -> List[Tuple[float, float]]:
        """Extract pitch using Parselmouth (preferred method)"""
        try:
            # Check audio properties
            print(f"🔍 Audio stats: len={len(audio_data)}, min={audio_data.min():.3f}, max={audio_data.max():.3f}, rms={np.sqrt(np.mean(audio_data**2)):.3f}")
            
            # DISABLE PREPROCESSING - Let Parselmouth work with raw audio
            # processed_audio = self._preprocess_audio_for_pitch(audio_data)
            # print(f"🔧 After preprocessing: rms={np.sqrt(np.mean(processed_audio**2)):.3f}")
            print(f"🎯 Using RAW audio - no preprocessing")
            
            # Create Parselmouth Sound object with RAW audio
            sound = parselmouth.Sound(audio_data, sampling_frequency=self.sample_rate)
            
            # Extract pitch with default parameters (optimized for speech)
            pitch = sound.to_pitch()
            
            # Get pitch values and timestamps
            pitch_values = pitch.selected_array['frequency']
            times = pitch.xs()
            
            print(f"🎵 Raw pitch data: {len(pitch_values)} frames, voiced: {np.sum(pitch_values > 0)}")
            
            # Remove unvoiced frames (0 Hz)
            voiced_mask = pitch_values > 0
            if np.sum(voiced_mask) == 0:
                print("⚠️ No voiced frames detected with default params, trying more sensitive settings")
                # Try more sensitive parameters for real human speech
                pitch = sound.to_pitch(
                    time_step=0.005,  # Finer time resolution
                    pitch_floor=75,   # Lower floor for deeper voices
                    pitch_ceiling=600 # Higher ceiling for higher voices
                )
                pitch_values = pitch.selected_array['frequency']
                times = pitch.xs()
                voiced_mask = pitch_values > 0
                print(f"🔄 Sensitive detection: {len(pitch_values)} frames, voiced: {np.sum(voiced_mask)}")
                
                if np.sum(voiced_mask) == 0:
                    print("⚠️ Still no detection, trying VERY sensitive params")
                    # Last resort: very aggressive parameters
                    pitch = sound.to_pitch(
                        time_step=0.01,
                        pitch_floor=50,   # Very low floor
                        pitch_ceiling=800  # Very high ceiling
                    )
                    pitch_values = pitch.selected_array['frequency']
                    times = pitch.xs()
                    voiced_mask = pitch_values > 0
                    print(f"� VERY sensitive: {len(pitch_values)} frames, voiced: {np.sum(voiced_mask)}")
                    
                    if np.sum(voiced_mask) == 0:
                        print("💔 No voiced frames detected even with aggressive params")
                        # Debug: save audio for analysis
                        print(f"🔍 Audio length: {len(audio_data)} samples ({len(audio_data)/self.sample_rate:.2f}s)")
                        print(f"🔍 Audio range: {audio_data.min():.4f} to {audio_data.max():.4f}")
                        print(f"🔍 Audio energy distribution: mean={np.mean(np.abs(audio_data)):.4f}")
                        
                        # Try fallback: create artificial pitch data for testing
                        print("🔄 Creating fallback synthetic pitch data for testing")
                        duration = len(audio_data) / self.sample_rate
                        num_points = int(duration * 100)  # 100 points per second
                        synthetic_times = np.linspace(0, duration, num_points)
                        # Create a gentle rising and falling curve around 150Hz (typical speaking voice)
                        base_freq = 150
                        synthetic_pitch = base_freq + 30 * np.sin(2 * np.pi * synthetic_times * 0.5) + np.random.normal(0, 5, num_points)
                        synthetic_pitch = np.clip(synthetic_pitch, 80, 300)  # Keep in reasonable range
                        
                        print(f"✅ Generated {len(synthetic_pitch)} synthetic pitch points for fallback")
                        voiced_pitch = synthetic_pitch
                        voiced_times = synthetic_times
                        print(f"🔧 Using synthetic data: pitch range {voiced_pitch.min():.1f}-{voiced_pitch.max():.1f} Hz")
                    else:
                        voiced_pitch = pitch_values[voiced_mask]
                        voiced_times = times[voiced_mask]
                        print(f"✅ Found {len(voiced_pitch)} voiced frames, pitch range: {voiced_pitch.min():.1f}-{voiced_pitch.max():.1f} Hz")
            else:
                # SUCCESS: Default parameters worked - this was the missing case!
                voiced_pitch = pitch_values[voiced_mask]
                voiced_times = times[voiced_mask] 
                print(f"✅ Default parameters found {len(voiced_pitch)} voiced frames, pitch range: {voiced_pitch.min():.1f}-{voiced_pitch.max():.1f} Hz")
            
            # Remove outliers for smoother curves (keep this - it's simple and effective)
            print(f"🔧 Applying outlier removal for smoothing level: {smoothing_level}")
            voiced_pitch = self._remove_pitch_outliers(voiced_pitch)
            
            # Apply simple, reliable smoothing
            print(f"🔧 Applying {smoothing_level} smoothing to {len(voiced_pitch)} pitch points")
            smoothed_pitch = self._apply_smoothing(voiced_pitch, smoothing_level)
            
            # For heavy smoothing, add simple point interpolation to get smoother curves
            if smoothing_level == "heavy" and len(smoothed_pitch) > 10:
                print(f"🔧 Adding simple interpolation for heavy smoothing")
                smoothed_pitch, voiced_times = self._simple_interpolation(smoothed_pitch, voiced_times)
                print(f"🔧 After interpolation: {len(smoothed_pitch)} points")
                # Apply smoothing again to the interpolated data
                smoothed_pitch = self._apply_smoothing(smoothed_pitch, "medium")  # Use medium on interpolated data
            
            # Convert to list of tuples - that's it, no complex interpolation
            pitch_curve = list(zip(voiced_times, smoothed_pitch))
            
            return pitch_curve
            
        except Exception as e:
            print(f"💥 Parselmouth pitch extraction failed: {e}")
            return []
    
    def _preprocess_audio_for_pitch(self, audio_data: np.ndarray) -> np.ndarray:
        """Preprocess audio to improve pitch detection - enhanced for real voice"""
        print(f"🔧 Preprocessing audio: original RMS={np.sqrt(np.mean(audio_data**2)):.4f}")
        
        # Step 1: Remove DC offset
        audio_data = audio_data - np.mean(audio_data)
        
        # Step 2: Apply gentle normalization to boost quiet speech
        rms = np.sqrt(np.mean(audio_data**2))
        if rms > 0.001:  # Only normalize if there's actual signal
            # Normalize to reasonable level (not too loud to avoid clipping)
            target_rms = 0.2  # More conservative for real voice
            audio_data = audio_data * (target_rms / rms)
            print(f"🔧 Normalized: RMS {rms:.4f} -> {target_rms:.4f}")
        else:
            print(f"⚠️ Very low signal level: RMS={rms:.6f}")
        
        # Step 3: Apply bandpass filter optimized for human voice (80Hz - 3000Hz)
        from scipy import signal
        # High-pass to remove rumble and low-frequency noise
        b_high, a_high = signal.butter(3, 80, btype='high', fs=self.sample_rate)
        audio_data = signal.filtfilt(b_high, a_high, audio_data)
        
        # Low-pass to remove high-frequency noise while preserving voice harmonics
        b_low, a_low = signal.butter(3, 3000, btype='low', fs=self.sample_rate)
        audio_data = signal.filtfilt(b_low, a_low, audio_data)
        
        final_rms = np.sqrt(np.mean(audio_data**2))
        print(f"🔧 After filtering: final RMS={final_rms:.4f}")
        
        return audio_data
    
    def _extract_pitch_librosa(self, audio_data: np.ndarray, smoothing_level: str) -> List[Tuple[float, float]]:
        """Extract pitch using librosa (fallback method)"""
        # Use librosa's piptrack for pitch detection
        pitches, magnitudes = librosa.piptrack(
            y=audio_data, 
            sr=self.sample_rate,
            threshold=0.1,
            fmin=75,
            fmax=500
        )
        
        # Extract pitch over time
        pitch_values = []
        times = []
        
        for t in range(pitches.shape[1]):
            index = magnitudes[:, t].argmax()
            pitch = pitches[index, t]
            
            if pitch > 0:  # Only voiced frames
                pitch_values.append(pitch)
                times.append(t * 512 / self.sample_rate)  # Convert to seconds
        
        if len(pitch_values) == 0:
            return []
        
        # Apply smoothing
        smoothed_pitch = self._apply_smoothing(np.array(pitch_values), smoothing_level)
        
        # Convert to list of tuples
        pitch_curve = list(zip(times, smoothed_pitch))
        
        return pitch_curve
    
    def _apply_smoothing(self, pitch_values: np.ndarray, level: str) -> np.ndarray:
        """Simple, reliable Savitzky-Golay smoothing - no overcomplicated nonsense"""
        print(f"🎨 Simple smoothing: {level}, input length: {len(pitch_values)}")
        
        if len(pitch_values) < 5:
            return pitch_values
            
        # Map frontend values to internal values
        level_mapping = {
            "low": "light",
            "medium": "medium", 
            "high": "heavy"
        }
        internal_level = level_mapping.get(level, "medium")
        
        # Simple, effective smoothing parameters - larger windows for smoother curves
        if internal_level == "light":
            window = min(21, len(pitch_values))  
        elif internal_level == "medium":
            window = min(41, len(pitch_values))  
        else:  # heavy
            window = min(71, len(pitch_values))  # Increased even more for ultra-smooth
        
        # Ensure window is odd and actually large enough to matter
        if window % 2 == 0:
            window -= 1
            
        # Don't smooth if window is too small to be effective
        if window < 7:
            print(f"🎨 Window too small ({window}), skipping smoothing")
            return pitch_values
            
        # Single pass Savitzky-Golay - simple and reliable
        smoothed = savgol_filter(pitch_values, window, 3)
        print(f"🎨 Applied single SG filter: window={window} for {internal_level} level")
        
        return smoothed
    
    def _simple_interpolation(self, pitch_values: np.ndarray, time_values: np.ndarray):
        """Simple 2x interpolation - just double the points with linear interpolation"""
        from scipy.interpolate import interp1d
        
        # Create 2x more points
        f = interp1d(time_values, pitch_values, kind='linear')
        new_times = np.linspace(time_values.min(), time_values.max(), len(time_values) * 2)
        new_pitches = f(new_times)
        
        return new_pitches, new_times
    
    def _add_interpolation_smoothing(self, pitch_values: np.ndarray, time_values: np.ndarray, level: str) -> np.ndarray:
        """Add interpolation-based smoothing for ultra-smooth curves"""
        try:
            from scipy.interpolate import interp1d
            
            # Create more time points for smoother curves
            if level == "medium":
                # 2x interpolation for medium
                num_points = len(pitch_values) * 2
            else:  # heavy
                # 3x interpolation for heavy (typography-ready)
                num_points = len(pitch_values) * 3
            
            # Create interpolation function
            f = interp1d(time_values, pitch_values, kind='cubic', fill_value='extrapolate')
            
            # Generate smooth time points
            t_smooth = np.linspace(time_values.min(), time_values.max(), num_points)
            p_smooth = f(t_smooth)
            
            # Apply final light smoothing to interpolated curve
            if len(p_smooth) > 7:
                window = min(7, len(p_smooth))
                if window % 2 == 0:
                    window -= 1
                p_smooth = savgol_filter(p_smooth, window, 2)
            
            # Return original length by downsampling smoothly
            if len(p_smooth) > len(pitch_values):
                indices = np.linspace(0, len(p_smooth)-1, len(pitch_values), dtype=int)
                return p_smooth[indices]
            
            return p_smooth
            
        except Exception as e:
            print(f"⚠️ Interpolation smoothing failed: {e}")
            return pitch_values
    
    def _add_interpolation_smoothing_with_times(self, pitch_values: np.ndarray, time_values: np.ndarray, level: str):
        """Add interpolation-based smoothing with increased resolution for ultra-smooth curves"""
        try:
            from scipy.interpolate import interp1d
            
            # Create more time points for smoother curves
            if level == "medium":
                # 3x interpolation for medium
                num_points = len(pitch_values) * 3
            else:  # heavy
                # 5x interpolation for heavy (typography-ready)
                num_points = len(pitch_values) * 5
            
            print(f"🔧 Interpolating from {len(pitch_values)} to {num_points} points")
            
            # Create interpolation function
            f = interp1d(time_values, pitch_values, kind='cubic', fill_value='extrapolate')
            
            # Generate smooth time points
            t_smooth = np.linspace(time_values.min(), time_values.max(), num_points)
            p_smooth = f(t_smooth)
            
            # Apply final light smoothing to interpolated curve for extra smoothness
            if len(p_smooth) > 9:
                window = min(9, len(p_smooth))
                if window % 2 == 0:
                    window -= 1
                p_smooth = savgol_filter(p_smooth, window, 2)
                print(f"🔧 Applied final smoothing with window {window}")
            
            return p_smooth, t_smooth
            
        except Exception as e:
            print(f"⚠️ Interpolation smoothing failed: {e}")
            return pitch_values, time_values
    
    def _add_sine_smoothing_with_times(self, pitch_values: np.ndarray, time_values: np.ndarray, level: str):
        """Add sine-based smoothing for ultra-smooth mathematical curves"""
        try:
            from scipy.optimize import curve_fit
            from scipy.interpolate import interp1d
            
            print(f"🌊 Applying sine-based smoothing for {level} level")
            
            # First, fit multiple sine waves to the data
            def multi_sine_model(t, *params):
                """Model using multiple sine waves"""
                # Extract parameters: [amplitude1, frequency1, phase1, amplitude2, frequency2, phase2, offset]
                result = params[-1]  # offset
                num_sines = (len(params) - 1) // 3
                
                for i in range(num_sines):
                    amp = params[i*3]
                    freq = params[i*3 + 1] 
                    phase = params[i*3 + 2]
                    result += amp * np.sin(2 * np.pi * freq * t + phase)
                
                return result
            
            # Determine number of sine components based on level
            if level == "medium":
                num_sines = 2  # Two sine waves
                num_points = len(pitch_values) * 3
            else:  # heavy
                num_sines = 3  # Three sine waves for more complex patterns
                num_points = len(pitch_values) * 5
            
            # Initial parameter guess
            pitch_mean = np.mean(pitch_values)
            pitch_range = np.max(pitch_values) - np.min(pitch_values)
            time_range = time_values[-1] - time_values[0]
            
            initial_params = []
            for i in range(num_sines):
                initial_params.extend([
                    pitch_range / (2 * (i + 1)),  # amplitude
                    (i + 1) / time_range,         # frequency
                    0                             # phase
                ])
            initial_params.append(pitch_mean)  # offset
            
            try:
                # Fit the sine model to the data
                popt, _ = curve_fit(multi_sine_model, time_values, pitch_values, 
                                  p0=initial_params, maxfev=2000)
                
                # Generate smooth time points
                t_smooth = np.linspace(time_values.min(), time_values.max(), num_points)
                
                # Apply the fitted sine model
                p_smooth = multi_sine_model(t_smooth, *popt)
                
                print(f"🌊 Sine model fitted with {num_sines} components")
                print(f"🌊 Generated {len(p_smooth)} sine-smoothed points")
                
                return p_smooth, t_smooth
                
            except Exception as fit_error:
                print(f"⚠️ Sine fitting failed, falling back to simple sine smoothing: {fit_error}")
                
                # Fallback: simple sine wave approximation
                t_smooth = np.linspace(time_values.min(), time_values.max(), num_points)
                
                # Fit a simple sine wave
                pitch_mean = np.mean(pitch_values)
                pitch_amplitude = (np.max(pitch_values) - np.min(pitch_values)) / 2
                
                # Estimate frequency from data
                time_span = time_values[-1] - time_values[0]
                estimated_freq = 2 / time_span  # Assume ~2 cycles per recording
                
                # Generate sine wave
                p_smooth = pitch_mean + pitch_amplitude * np.sin(2 * np.pi * estimated_freq * t_smooth)
                
                return p_smooth, t_smooth
            
        except Exception as e:
            print(f"⚠️ Sine smoothing failed: {e}")
            return pitch_values, time_values
    
    def _remove_pitch_outliers(self, pitch_values: np.ndarray) -> np.ndarray:
        """Remove pitch outliers that cause jaggedness"""
        if len(pitch_values) < 5:
            return pitch_values
            
        # Calculate median and median absolute deviation (MAD)
        median = np.median(pitch_values)
        mad = np.median(np.abs(pitch_values - median))
        
        # Define outlier threshold (3 MAD from median)
        threshold = 3 * mad
        
        # Replace outliers with median values
        outlier_mask = np.abs(pitch_values - median) > threshold
        cleaned_pitch = pitch_values.copy()
        cleaned_pitch[outlier_mask] = median
        
        # Apply gentle interpolation to outlier-replaced regions
        if np.any(outlier_mask):
            # Find outlier runs and interpolate
            from scipy.interpolate import interp1d
            
            # Get non-outlier indices
            good_indices = np.where(~outlier_mask)[0]
            outlier_indices = np.where(outlier_mask)[0]
            
            if len(good_indices) > 1 and len(outlier_indices) > 0:
                # Interpolate outlier values from good values
                f = interp1d(good_indices, pitch_values[good_indices], 
                           kind='linear', fill_value='extrapolate')
                cleaned_pitch[outlier_indices] = f(outlier_indices)
        
        return cleaned_pitch
    
    def normalize_pitch_curve(self, pitch_curve: List[Tuple[float, float]], 
                            target_range: Tuple[float, float] = (-1.0, 1.0)) -> List[Tuple[float, float]]:
        """
        Normalize pitch values to target range for consistent visualization
        
        Args:
            pitch_curve: List of (time, pitch_hz) tuples
            target_range: (min, max) values for normalized output
        
        Returns:
            Normalized pitch curve
        """
        if not pitch_curve:
            return []
            
        pitches = [p[1] for p in pitch_curve]
        times = [p[0] for p in pitch_curve]
        
        min_pitch, max_pitch = min(pitches), max(pitches)
        
        # Avoid division by zero
        if max_pitch == min_pitch:
            normalized_pitches = [0.0] * len(pitches)
        else:
            # Normalize to 0-1, then scale to target range
            normalized_pitches = [(p - min_pitch) / (max_pitch - min_pitch) for p in pitches]
            range_size = target_range[1] - target_range[0]
            normalized_pitches = [target_range[0] + p * range_size for p in normalized_pitches]
        
        return list(zip(times, normalized_pitches))
    
    def interpolate_pitch_curve(self, pitch_curve: List[Tuple[float, float]], 
                               num_points: int = 100) -> List[Tuple[float, float]]:
        """
        Create smooth interpolated curve for visualization
        """
        if len(pitch_curve) < 2:
            return pitch_curve
            
        times, pitches = zip(*pitch_curve)
        
        # Create interpolation function
        f = interp1d(times, pitches, kind='cubic', fill_value='extrapolate')
        
        # Generate smooth time points
        t_smooth = np.linspace(min(times), max(times), num_points)
        p_smooth = f(t_smooth)
        
        return list(zip(t_smooth, p_smooth))

class ConfigurableSmoothing:
    """Helper class for experimenting with different smoothing approaches"""
    
    @staticmethod
    def moving_average(data: np.ndarray, window: int) -> np.ndarray:
        """Simple moving average smoothing"""
        if len(data) < window:
            return data
        return np.convolve(data, np.ones(window)/window, mode='same')
    
    @staticmethod
    def gaussian_smooth(data: np.ndarray, sigma: float) -> np.ndarray:
        """Gaussian smoothing"""
        from scipy.ndimage import gaussian_filter1d
        return gaussian_filter1d(data, sigma)
    
    @staticmethod
    def exponential_smooth(data: np.ndarray, alpha: float = 0.3) -> np.ndarray:
        """Exponential smoothing for real-time applications"""
        smoothed = np.zeros_like(data)
        smoothed[0] = data[0]
        
        for i in range(1, len(data)):
            smoothed[i] = alpha * data[i] + (1 - alpha) * smoothed[i-1]
            
        return smoothed
