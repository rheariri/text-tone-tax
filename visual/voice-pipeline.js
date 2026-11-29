// Voice pipeline — a JavaScript port of the Python backend's analysis
// (scripts/audio_processor.py + scripts/transcriber.py + scripts/main_server.py),
// so the page can run entirely in the browser and be hosted as static files.
//
// Pitch: Praat's autocorrelation pitch tracker (Boersma 1993), the algorithm that
// Parselmouth's `Sound.to_pitch()` calls, with Praat's default settings.
// Then the same outlier removal, Savitzky-Golay smoothing, normalisation and
// word-to-pitch mapping as the Python code, producing the same `audio_processed`
// message the WebSocket server used to send.

// ---------------------------------------------------------------- numerics

function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
            let t = re[i]; re[i] = re[j]; re[j] = t;
            t = im[i]; im[i] = im[j]; im[j] = t;
        }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = -2 * Math.PI / len;
        const wr = Math.cos(ang), wi = Math.sin(ang);
        for (let i = 0; i < n; i += len) {
            let cr = 1, ci = 0;
            for (let k = 0; k < len / 2; k++) {
                const a = i + k, b = a + len / 2;
                const xr = re[b] * cr - im[b] * ci;
                const xi = re[b] * ci + im[b] * cr;
                re[b] = re[a] - xr; im[b] = im[a] - xi;
                re[a] += xr; im[a] += xi;
                const ncr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = ncr;
            }
        }
    }
}

// Autocorrelation via |FFT|^2 (unnormalised; callers only use ratios).
function autocorrelation(frame) {
    const n = frame.length;
    const re = Float64Array.from(frame), im = new Float64Array(n);
    fft(re, im);
    for (let i = 0; i < n; i++) { re[i] = re[i] * re[i] + im[i] * im[i]; im[i] = 0; }
    fft(re, im); // spectrum is real and symmetric, so forward == n * inverse
    return re;
}

// Praat NUM_interpolate_sinc. `y` is stored 0-based but addressed 1-based.
function interpolateSinc(y, x, maxDepth) {
    const nx = y.length;
    const Y = i => y[i - 1];
    const midleft = Math.floor(x), midright = midleft + 1;
    if (nx < 1) return NaN;
    if (x > nx) return Y(nx);
    if (x < 1) return Y(1);
    if (x === midleft) return Y(midleft);
    if (maxDepth > midright - 1) maxDepth = midright - 1;
    if (maxDepth > nx - midleft) maxDepth = nx - midleft;
    if (maxDepth <= 0) return Y(Math.floor(x + 0.5));
    if (maxDepth === 1) return Y(midleft) + (x - midleft) * (Y(midright) - Y(midleft));
    if (maxDepth === 2) {
        const yl = Y(midleft), yr = Y(midright);
        const dyl = 0.5 * (yr - Y(midleft - 1)), dyr = 0.5 * (Y(midright + 1) - yl);
        const fil = x - midleft, fir = midright - x;
        return yl * fir + yr * fil - fil * fir * (0.5 * (dyr - dyl) + (fil - 0.5) * (dyl + dyr - (yr - yl)));
    }
    const left = midright - maxDepth, right = midleft + maxDepth;
    let result = 0;
    let a = Math.PI * (x - midleft);
    let halfsina = 0.5 * Math.sin(a);
    let aa = a / (x - left + 1);
    let daa = Math.PI / (x - left + 1);
    for (let ix = midleft; ix >= left; ix--) {
        result += Y(ix) * (halfsina / a * (1 + Math.cos(aa)));
        a += Math.PI; aa += daa; halfsina = -halfsina;
    }
    a = Math.PI * (midright - x);
    halfsina = 0.5 * Math.sin(a);
    aa = a / (right - x + 1);
    daa = Math.PI / (right - x + 1);
    for (let ix = midright; ix <= right; ix++) {
        result += Y(ix) * (halfsina / a * (1 + Math.cos(aa)));
        a += Math.PI; aa += daa; halfsina = -halfsina;
    }
    return result;
}

// Praat NUMminimize_brent: returns [xmin, fmin].
function minimizeBrent(f, a, b, tol) {
    const golden = 0.3819660112501051;
    const sqrtEps = Math.sqrt(2.220446049250313e-16);
    let v = a + golden * (b - a);
    let fv = f(v);
    let x = v, w = v, fx = fv, fw = fv;
    for (let iter = 1; iter <= 60; iter++) {
        const middle = (a + b) / 2;
        const tolAct = sqrtEps * Math.abs(x) + tol / 3;
        if (Math.abs(x - middle) + (b - a) / 2 <= 2 * tolAct) return [x, fx];
        let step = golden * (x < middle ? b - x : a - x);
        if (Math.abs(x - w) >= tolAct) {
            const t = (x - w) * (fx - fv);
            let q = (x - v) * (fx - fw);
            let p = (x - v) * q - (x - w) * t;
            q = 2 * (q - t);
            if (q > 0) p = -p; else q = -q;
            if (Math.abs(p) < Math.abs(step * q) && p > q * (a - x + 2 * tolAct) && p < q * (b - x - 2 * tolAct))
                step = p / q;
        }
        if (Math.abs(step) < tolAct) step = step > 0 ? tolAct : -tolAct;
        const t = x + step;
        const ft = f(t);
        if (ft <= fx) {
            if (t < x) b = x; else a = x;
            v = w; w = x; x = t;
            fv = fw; fw = fx; fx = ft;
        } else {
            if (t < x) a = t; else b = t;
            if (ft <= fw || w === x) { v = w; w = t; fv = fw; fw = ft; }
            else if (ft <= fv || v === x || v === w) { v = t; fv = ft; }
        }
    }
    return [x, fx];
}

// Praat NUMimproveMaximum with sinc interpolation; ixmid is 1-based. Returns [x, y].
function improveMaximum(y, ixmid, depth) {
    const nx = y.length;
    if (ixmid <= 1) return [1, y[0]];
    if (ixmid >= nx) return [nx, y[nx - 1]];
    const [xmax, fneg] = minimizeBrent(x => -interpolateSinc(y, x, depth), ixmid - 1, ixmid + 1, 1e-10);
    return [xmax, -fneg];
}

// ------------------------------------------------- Praat To Pitch (ac)

const log2 = Math.log2;

/**
 * Port of Praat's Sound_to_Pitch (= Sound_to_Pitch_ac with defaults):
 * periodsPerWindow 3, maxnCandidates 15, silenceThreshold 0.03,
 * voicingThreshold 0.45, octaveCost 0.01, octaveJumpCost 0.35,
 * voicedUnvoicedCost 0.14, Hanning window.
 * Returns { times, frequencies } with 0 for unvoiced frames, like
 * Parselmouth's pitch.xs() and pitch.selected_array['frequency'].
 */
export function praatPitch(samples, fs, { timeStep = 0, pitchFloor = 75, pitchCeiling = 600 } = {}) {
    const periodsPerWindow = 3, silenceThreshold = 0.03, voicingThreshold = 0.45;
    const octaveCost = 0.01;
    let octaveJumpCost = 0.35, voicedUnvoicedCost = 0.14;
    let maxnCandidates = 15;
    const minimumPitch = pitchFloor;
    let ceiling = pitchCeiling;
    const dx = 1 / fs, nx = samples.length;
    const x1 = 0.5 * dx;

    if (maxnCandidates < ceiling / minimumPitch) maxnCandidates = Math.floor(ceiling / minimumPitch);
    let dt = timeStep > 0 ? timeStep : periodsPerWindow / minimumPitch / 4;
    const duration = dx * nx;
    if (minimumPitch < periodsPerWindow / duration)
        throw new Error(`To analyse this Sound, minimum pitch must not be less than ${periodsPerWindow / duration} Hz.`);

    const nsampPeriod = Math.floor(1 / dx / minimumPitch);
    const halfnsampPeriod = Math.floor(nsampPeriod / 2) + 1;
    if (ceiling > 0.5 / dx) ceiling = 0.5 / dx;

    const dtWindow = periodsPerWindow / minimumPitch;
    let nsampWindow = Math.floor(dtWindow / dx);
    const halfnsampWindow = Math.floor(nsampWindow / 2) - 1;
    if (halfnsampWindow < 2) throw new Error('Analysis window too short.');
    nsampWindow = halfnsampWindow * 2;

    let maximumLag = Math.floor(nsampWindow / periodsPerWindow) + 2;
    if (maximumLag > nsampWindow) maximumLag = nsampWindow;

    // Sampled_shortTermAnalysis
    const numberOfFrames = Math.floor((duration - dtWindow) / dt) + 1;
    if (numberOfFrames < 1) throw new Error('Sound too short for pitch analysis.');
    const ourMidTime = x1 - 0.5 * dx + 0.5 * duration;
    const t1 = ourMidTime - 0.5 * numberOfFrames * dt + 0.5 * dt;
    const times = new Float64Array(numberOfFrames);
    for (let i = 0; i < numberOfFrames; i++) times[i] = t1 + i * dt;

    // Global peak (relative to the global mean)
    let mean = 0;
    for (let i = 0; i < nx; i++) mean += samples[i];
    mean /= nx;
    let globalPeak = 0;
    for (let i = 0; i < nx; i++) { const v = Math.abs(samples[i] - mean); if (v > globalPeak) globalPeak = v; }
    const frequencies = new Float64Array(numberOfFrames);
    if (globalPeak === 0) return { times: Array.from(times), frequencies: Array.from(frequencies) };

    const interpolationDepth = 0.5;
    let nsampFFT = 1;
    while (nsampFFT < nsampWindow * (1 + interpolationDepth)) nsampFFT *= 2;

    // Hanning window (1-based in Praat) and its normalised autocorrelation
    const win = new Float64Array(nsampWindow);
    for (let i = 1; i <= nsampWindow; i++) win[i - 1] = 0.5 - 0.5 * Math.cos(i * 2 * Math.PI / (nsampWindow + 1));
    const wpad = new Float64Array(nsampFFT);
    wpad.set(win);
    const windowR = autocorrelation(wpad);
    const w0 = windowR[0];
    for (let i = 0; i < nsampFFT; i++) windowR[i] /= w0;
    const brentIxmax = Math.floor(nsampWindow * interpolationDepth);

    const frames = [];
    const frame = new Float64Array(nsampFFT);
    const rLen = 2 * brentIxmax + 1; // r[-B..B] stored at index lag + B
    const offset = -brentIxmax - 1;  // Praat's array offset

    for (let iframe = 0; iframe < numberOfFrames; iframe++) {
        const t = times[iframe];
        const leftSample = Math.floor((t - x1) / dx) + 1; // 1-based
        const rightSample = leftSample + 1;

        // Local mean over one longest period on both sides
        let s = leftSample + nsampPeriod, startS = rightSample - nsampPeriod;
        const lo = Math.max(1, startS), hi = Math.min(nx, s);
        let localMean = 0;
        for (let i = lo; i <= hi; i++) localMean += samples[i - 1];
        localMean /= (hi - lo + 1);

        // Windowed frame with the local mean removed
        const start = leftSample - halfnsampWindow;
        frame.fill(0);
        for (let j = 1, i = start; j <= nsampWindow; j++, i++) {
            const v = (i >= 1 && i <= nx) ? samples[i - 1] : 0;
            frame[j - 1] = (v - localMean) * win[j - 1];
        }

        // Local peak within half a longest period of the centre
        let localPeak = 0;
        const ps = Math.max(1, halfnsampWindow + 1 - halfnsampPeriod);
        const pe = Math.min(nsampWindow, halfnsampWindow + halfnsampPeriod);
        for (let j = ps; j <= pe; j++) { const v = Math.abs(frame[j - 1]); if (v > localPeak) localPeak = v; }
        const intensity = localPeak > globalPeak ? 1 : localPeak / globalPeak;

        const candidates = [{ frequency: 0, strength: 0 }];
        frames.push({ intensity, candidates });
        if (localPeak === 0) continue;

        const ac = autocorrelation(frame);
        const r = new Float64Array(rLen);
        r[brentIxmax] = 1;
        for (let i = 1; i <= brentIxmax; i++) {
            const v = ac[i] / (ac[0] * windowR[i]);
            r[brentIxmax + i] = v;
            r[brentIxmax - i] = v;
        }
        const R = lag => r[lag + brentIxmax];
        const imax = [0];

        for (let i = 2; i < maximumLag && i < brentIxmax; i++) {
            if (R(i) > 0.5 * voicingThreshold && R(i) > R(i - 1) && R(i) >= R(i + 1)) {
                let place = 0;
                const dr = 0.5 * (R(i + 1) - R(i - 1)), d2r = 2 * R(i) - R(i - 1) - R(i + 1);
                const frequencyOfMaximum = 1 / dx / (i + dr / d2r);
                let strengthOfMaximum = interpolateSinc(r, 1 / dx / frequencyOfMaximum - offset, 30);
                if (strengthOfMaximum > 1) strengthOfMaximum = 1 / strengthOfMaximum;
                if (candidates.length < maxnCandidates) {
                    candidates.push(null);
                    place = candidates.length;
                } else {
                    let weakest = 2;
                    for (let iweak = 2; iweak <= maxnCandidates; iweak++) {
                        const c = candidates[iweak - 1];
                        const localStrength = c.strength - octaveCost * log2(minimumPitch / c.frequency);
                        if (localStrength < weakest) { weakest = localStrength; place = iweak; }
                    }
                    if (strengthOfMaximum - octaveCost * log2(minimumPitch / frequencyOfMaximum) <= weakest) place = 0;
                }
                if (place) {
                    candidates[place - 1] = { frequency: frequencyOfMaximum, strength: strengthOfMaximum };
                    imax[place - 1] = i;
                }
            }
        }

        // Second pass: refine with sinc interpolation
        for (let i = 2; i <= candidates.length; i++) {
            const c = candidates[i - 1];
            if (c.frequency > 0) {
                const depth = c.frequency > 0.3 / dx ? 700 : 70;
                let [xmid, ymid] = improveMaximum(r, imax[i - 1] - offset, depth);
                xmid += offset;
                c.frequency = 1 / dx / xmid;
                if (ymid > 1) ymid = 1 / ymid;
                c.strength = ymid;
            }
        }
    }

    // Pitch_pathFinder (Viterbi)
    const timeStepCorrection = 0.01 / dt;
    octaveJumpCost *= timeStepCorrection;
    voicedUnvoicedCost *= timeStepCorrection;
    const isVoiced = f => f > 0 && f < ceiling;
    const delta = [], psi = [];
    for (const fr of frames) {
        let unvoicedStrength = silenceThreshold <= 0 ? 0 : 2 - fr.intensity / (silenceThreshold / (1 + voicingThreshold));
        unvoicedStrength = voicingThreshold + (unvoicedStrength > 0 ? unvoicedStrength : 0);
        delta.push(fr.candidates.map(c => !isVoiced(c.frequency)
            ? unvoicedStrength
            : c.strength - octaveCost * log2(ceiling / c.frequency)));
        psi.push(new Array(fr.candidates.length).fill(0));
    }
    for (let iframe = 1; iframe < frames.length; iframe++) {
        const prev = frames[iframe - 1].candidates, cur = frames[iframe].candidates;
        const prevDelta = delta[iframe - 1], curDelta = delta[iframe];
        for (let icand = 0; icand < cur.length; icand++) {
            const f2 = cur[icand].frequency;
            const currentVoiceless = !isVoiced(f2);
            let maximum = -1e30, place = 0;
            for (let jcand = 0; jcand < prev.length; jcand++) {
                const f1 = prev[jcand].frequency;
                const previousVoiceless = !isVoiced(f1);
                let transitionCost;
                if (currentVoiceless) transitionCost = previousVoiceless ? 0 : voicedUnvoicedCost;
                else if (previousVoiceless) transitionCost = voicedUnvoicedCost;
                else transitionCost = octaveJumpCost * Math.abs(log2(f1 / f2));
                const value = prevDelta[jcand] - transitionCost + curDelta[icand];
                if (value > maximum) { maximum = value; place = jcand; }
            }
            curDelta[icand] = maximum;
            psi[iframe][icand] = place;
        }
    }
    const last = delta[frames.length - 1];
    let place = 0;
    for (let i = 1; i < last.length; i++) if (last[i] > last[place]) place = i;
    for (let iframe = frames.length - 1; iframe >= 0; iframe--) {
        const f = frames[iframe].candidates[place].frequency;
        frequencies[iframe] = isVoiced(f) ? f : 0;
        place = psi[iframe][place];
    }
    return { times: Array.from(times), frequencies: Array.from(frequencies) };
}

// --------------------------------------------- audio_processor.py port

function median(values) {
    const s = Float64Array.from(values).sort();
    const n = s.length, m = n >> 1;
    return n % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

// scipy.interpolate.interp1d(kind='linear', fill_value='extrapolate')
function linearInterpolator(xs, ys) {
    const n = xs.length;
    return x => {
        let i;
        if (x <= xs[0]) i = 0;
        else if (x >= xs[n - 1]) i = n - 2;
        else { let lo = 0, hi = n - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; } i = lo; }
        const xa = xs[i], xb = xs[i + 1];
        return ys[i] + (x - xa) * (ys[i + 1] - ys[i]) / (xb - xa);
    };
}

function linspace(a, b, n) {
    if (n === 1) return [a];
    const step = (b - a) / (n - 1);
    return Array.from({ length: n }, (_, i) => (i === n - 1 ? b : a + i * step));
}

function removePitchOutliers(pitch) {
    if (pitch.length < 5) return pitch.slice();
    const med = median(pitch);
    const mad = median(pitch.map(p => Math.abs(p - med)));
    const threshold = 3 * mad;
    const outlier = pitch.map(p => Math.abs(p - med) > threshold);
    const cleaned = pitch.map((p, i) => (outlier[i] ? med : p));
    if (outlier.some(Boolean)) {
        const good = [], bad = [];
        outlier.forEach((o, i) => (o ? bad : good).push(i));
        if (good.length > 1 && bad.length > 0) {
            const f = linearInterpolator(good, good.map(i => pitch[i]));
            for (const i of bad) cleaned[i] = f(i);
        }
    }
    return cleaned;
}

// Least-squares polynomial fit of order `order` to (t, y) evaluated at `at`.
function polyFitEval(t, y, order, at) {
    const m = order + 1;
    const tc = t.reduce((a, b) => a + b, 0) / t.length; // centre for conditioning
    const A = Array.from({ length: m }, () => new Float64Array(m + 1));
    for (let k = 0; k < t.length; k++) {
        const p = [1];
        for (let j = 1; j < m; j++) p[j] = p[j - 1] * (t[k] - tc);
        for (let r = 0; r < m; r++) {
            for (let c = 0; c < m; c++) A[r][c] += p[r] * p[c];
            A[r][m] += p[r] * y[k];
        }
    }
    for (let col = 0; col < m; col++) { // Gauss-Jordan with partial pivoting
        let piv = col;
        for (let r = col + 1; r < m; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
        [A[col], A[piv]] = [A[piv], A[col]];
        for (let r = 0; r < m; r++) {
            if (r === col) continue;
            const f = A[r][col] / A[col][col];
            for (let c = col; c <= m; c++) A[r][c] -= f * A[col][c];
        }
    }
    const coef = A.map((row, i) => row[m] / row[i]);
    return at.map(x => { let v = 0, p = 1; for (const c of coef) { v += c * p; p *= (x - tc); } return v; });
}

// scipy.signal.savgol_filter(x, window, polyorder) with the default mode='interp'
export function savgolFilter(x, window, order) {
    const n = x.length, half = (window - 1) >> 1;
    const idx = Array.from({ length: window }, (_, i) => i - half);
    // Smoothing coefficients for the centre point: fit to unit impulses.
    const coeffs = idx.map((_, j) => polyFitEval(idx, idx.map((__, k) => (k === j ? 1 : 0)), order, [0])[0]);
    const out = new Array(n);
    for (let i = half; i < n - half; i++) {
        let v = 0;
        for (let j = 0; j < window; j++) v += coeffs[j] * x[i - half + j];
        out[i] = v;
    }
    const head = Array.from({ length: window }, (_, i) => i);
    polyFitEval(head, x.slice(0, window), order, head.slice(0, half)).forEach((v, i) => { out[i] = v; });
    const tailT = Array.from({ length: window }, (_, i) => n - window + i);
    polyFitEval(tailT, x.slice(n - window), order, tailT.slice(window - half)).forEach((v, i) => { out[n - half + i] = v; });
    return out;
}

function applySmoothing(pitch, level) {
    if (pitch.length < 5) return pitch;
    const internal = { low: 'light', medium: 'medium', high: 'heavy' }[level] ?? 'medium';
    let window = internal === 'light' ? Math.min(21, pitch.length)
        : internal === 'medium' ? Math.min(41, pitch.length)
            : Math.min(71, pitch.length);
    if (window % 2 === 0) window -= 1;
    if (window < 7) return pitch;
    return savgolFilter(pitch, window, 3);
}

function simpleInterpolation(pitch, times) {
    const f = linearInterpolator(times, pitch);
    const newTimes = linspace(Math.min(...times), Math.max(...times), times.length * 2);
    return [newTimes.map(f), newTimes];
}

function randomNormal(mean, sd) {
    const u = 1 - Math.random(), v = Math.random();
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** VoiceProcessor.extract_pitch (Parselmouth path). Returns [[time, hz], ...]. */
export function extractPitch(audio, sampleRate = 16000, smoothingLevel = 'medium') {
    try {
        const voicedOf = p => {
            const t = [], f = [];
            p.frequencies.forEach((hz, i) => { if (hz > 0) { t.push(p.times[i]); f.push(hz); } });
            return [t, f];
        };
        let [voicedTimes, voicedPitch] = voicedOf(praatPitch(audio, sampleRate));
        if (voicedPitch.length === 0) {
            [voicedTimes, voicedPitch] = voicedOf(praatPitch(audio, sampleRate, { timeStep: 0.005, pitchFloor: 75, pitchCeiling: 600 }));
            if (voicedPitch.length === 0) {
                [voicedTimes, voicedPitch] = voicedOf(praatPitch(audio, sampleRate, { timeStep: 0.01, pitchFloor: 50, pitchCeiling: 800 }));
                if (voicedPitch.length === 0) {
                    // Same synthetic fallback as the Python backend
                    const duration = audio.length / sampleRate;
                    const numPoints = Math.floor(duration * 100);
                    voicedTimes = linspace(0, duration, numPoints);
                    voicedPitch = voicedTimes.map(t =>
                        Math.min(300, Math.max(80, 150 + 30 * Math.sin(2 * Math.PI * t * 0.5) + randomNormal(0, 5))));
                }
            }
        }
        voicedPitch = removePitchOutliers(voicedPitch);
        let smoothed = applySmoothing(voicedPitch, smoothingLevel);
        if (smoothingLevel === 'heavy' && smoothed.length > 10) {
            [smoothed, voicedTimes] = simpleInterpolation(smoothed, voicedTimes);
            smoothed = applySmoothing(smoothed, 'medium');
        }
        return voicedTimes.map((t, i) => [t, smoothed[i]]);
    } catch (error) {
        console.warn('Pitch extraction failed:', error);
        return [];
    }
}

export function normalizePitchCurve(curve, [lo, hi] = [-1, 1]) {
    if (!curve.length) return [];
    const pitches = curve.map(p => p[1]);
    const min = Math.min(...pitches), max = Math.max(...pitches);
    if (max === min) return curve.map(([t]) => [t, 0]);
    return curve.map(([t, p]) => [t, lo + ((p - min) / (max - min)) * (hi - lo)]);
}

// ------------------------------------------------ transcriber.py port

export function filterConfidentWords(words, threshold = 0.6) {
    return words.filter(w => (w.confidence ?? 1) >= threshold);
}

export function mapWordsToPitch(words, pitchCurve, interpolationPoints = 50) {
    if (!words.length || !pitchCurve.length) return [];
    const times = pitchCurve.map(p => p[0]), pitches = pitchCurve.map(p => p[1]);
    const mapped = [];
    for (const word of words) {
        const wt = [], wp = [];
        times.forEach((t, i) => { if (t >= word.start && t <= word.end) { wt.push(t); wp.push(pitches[i]); } });
        if (!wt.length) continue;
        let curve;
        if (wt.length > 1) {
            const f = linearInterpolator(wt, wp);
            curve = linspace(word.start, word.end, interpolationPoints).map(t => [t, f(t)]);
        } else {
            curve = [[word.start, wp[0]], [word.end, wp[0]]];
        }
        mapped.push({ ...word, pitch_curve: curve });
    }
    return mapped;
}

// ------------------------------------------------- main_server.py port

/**
 * Pitch half of Step2VoiceServer.process_voice_audio. Returns either an
 * `error` message or the pitch data needed to finish the response once
 * the words are known (see buildResponse).
 */
export function analysePitch(audio, config) {
    if (!audio.length) return { type: 'error', message: 'Empty audio data' };
    let sq = 0;
    for (let i = 0; i < audio.length; i++) sq += audio[i] * audio[i];
    if (Math.sqrt(sq / audio.length) < 0.001)
        return { type: 'error', message: 'Audio level too low - try speaking louder' };
    const pitchCurve = extractPitch(audio, config.sample_rate, config.smoothing_level);
    if (!pitchCurve.length)
        return { type: 'error', message: 'No pitch data could be extracted - try speaking louder or closer to microphone' };
    return { type: 'pitch', pitchCurve, normalized: normalizePitchCurve(pitchCurve, [-1, 1]) };
}

export function buildResponse(audio, pitch, words, config) {
    const confident = filterConfidentWords(words, config.confidence_threshold);
    const normalizedPitch = pitch.normalized.map(p => p[1]);
    return {
        type: 'audio_processed',
        pitch_curve: normalizedPitch,
        pitch_times: normalizedPitch.map((_, i) => i * 0.01),
        duration: audio.length / config.sample_rate,
        words: mapWordsToPitch(confident, pitch.normalized),
        raw_pitch_points: pitch.pitchCurve.length,
        transcription: confident.map(w => w.text ?? '').join(' '),
        config: { ...config },
        debug: {
            audio_length: audio.length,
            pitch_points: pitch.pitchCurve.length,
            normalized_points: normalizedPitch.length,
            total_words: words.length,
            confident_words: confident.length
        }
    };
}
