# Text tone tax

A real-time visualization system that transforms your speech into flowing typographic art, where words follow the melodic contour of your voice.

## 🎯 Project Overview

This project creates a generative visual representation of speech, where each word you speak is transcribed and arranged along a smooth, expressive curve that reflects the pitch modulation of your voice over time. The visual output embodies the character and rhythm of natural speech — like your voice is literally drawing the sentence.

## 🏗️ Project Structure

```
modulation-portfolio/
├── visual/                        # The website (everything GitHub Pages serves)
│   ├── real_voice_typography.html # Web interface and p5.js visualization
│   ├── voice-engine.js            # Decodes the recording, talks to the worker
│   ├── voice-worker.js            # Background thread: Whisper + pitch analysis
│   ├── voice-pipeline.js          # JS port of the Python pitch/smoothing/mapping code
│   └── landing-demo.mp4/.png      # Landing page concept video
├── scripts/                       # Original Python backend (optional, local only)
│   ├── audio_processor.py         # Pitch extraction & smoothing (Parselmouth)
│   ├── transcriber.py             # Whisper transcription
│   └── main_server.py             # WebSocket server
├── .github/workflows/pages.yml    # Auto-deploys visual/ to GitHub Pages
├── index.html                     # Redirect for "deploy from branch" Pages setups
├── test_typography.cjs            # Frontend regression tests (node --test)
├── requirements.txt               # Python deps for the optional backend
└── README.md
```

## 🌐 How it runs (static, no server)

The site is plain static files, so it can be hosted free on GitHub Pages, Netlify,
Vercel, Cloudflare Pages, etc. Everything the Python server did now happens in the
visitor's browser:

- **Whisper "base"** (`onnx-community/whisper-base_timestamped`) runs locally via
  [Transformers.js](https://github.com/huggingface/transformers.js) in a Web Worker,
  with word-level timestamps. Where WebGPU is available (Chrome, Edge, recent Safari),
  the encoder runs on the GPU and the 8-bit decoder on the CPU, about 2.5x faster than
  CPU-only; other browsers use the CPU automatically. The model (~95 MB with WebGPU,
  ~77 MB without) is downloaded from Hugging Face on the first visit and cached by the
  browser; later visits start almost instantly. The page starts fetching it while the
  landing video plays.
- **Pitch** uses a JavaScript port of Praat's autocorrelation pitch tracker (the
  algorithm behind Parselmouth's `to_pitch()`), followed by the same outlier removal,
  Savitzky-Golay smoothing (window 41, order 3) and normalisation as
  `audio_processor.py`. Against Parselmouth/SciPy it matches to within ~0.1 Hz.
- The worker returns exactly the `audio_processed` / `error` messages the WebSocket
  server sent, so the UI code is unchanged. Audio never leaves the visitor's device.

While the model loads, the status line shows **Loading speech model… N%**; once ready
it behaves exactly as the old "Connected" state did.

### Deploy to GitHub Pages

**No terminal needed:** see [DEPLOY.md](DEPLOY.md) for click-by-click steps using VS Code
and the GitHub website.

In short: publish this folder to a public GitHub repo, then set
**Settings → Pages → Source: GitHub Actions**. The included workflow runs the tests and
publishes `visual/` at `https://<user>.github.io/<repo>/`.

Microphone access and clipboard image copy require HTTPS, which GitHub Pages provides.

### Try it locally

In VS Code, install the **Live Server** extension, open
`visual/real_voice_typography.html`, and choose **Open with Live Server**. Any other
static file server works too.

## 🐍 Optional: original Python backend

The original WebSocket server still works for local use. Add `?backend=python`
(or `?wsPort=<port>`) to the page URL to use it instead of the in-browser engine.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt   # also needs ffmpeg on PATH
bash start_server.sh                                   # ws://127.0.0.1:5002
# In another terminal:
.venv/bin/python -m http.server 8001 --bind 127.0.0.1 --directory visual
```

Open http://127.0.0.1:8001/real_voice_typography.html?backend=python.
To use another port: `VOICE_SERVER_PORT=5003 bash start_server.sh` and open
`...real_voice_typography.html?wsPort=5003` (must be between 1 and 65535).

You should see the visualization interface with controls for:

- **Recording controls**: Start/Stop recording, Clear canvas
- **Pitch smoothing**: Light, Medium, Heavy options
- **Visual parameters**: Font size, Curve amplitude, Text speed

The typography sliders use compact uppercase labels, right-aligned live
values, thin muted tracks, and slim handles. Focus a slider and use the arrow keys to adjust it;
its current value remains available to screen readers.
The visualized words use the panel's font family, including its platform-specific fallbacks.
Artwork keeps letters, numbers, periods, commas, and straight or curly apostrophes,
but omits other special characters. This applies to animation, slider updates,
the finished card, and its copied image; the original transcript is unchanged.
Apostrophes, periods, and commas are grouped with the preceding letter: they
share its pitch position, rotation, and animation, never get their own dots or
connectors, and cannot wrap onto a separate line. Extra spacing accommodates
the attached punctuation. Leading punctuation without a preceding letter is
grouped with the next letter instead.
Default settings are **Curve Amplitude 51**, **Letter Spacing 17**,
**Word Spacing 32**, **Font Size 24**, and **Max Rotation 0°**.
Line spacing accounts for amplitude and font size with a 16px gap, giving
142px between baselines at the defaults instead of the previous 187.5px.
Set **Max Rotation** to **0** to keep every letter upright.
The page opens with a three-column introduction: the misunderstanding prompt,
a muted, autoplaying phone video, and **Try it**. The video loops, with a **Concept video** caption below it and a pause/play icon
at the phone's upper-right without a surrounding border or circle. **Try it**
uses blue sampled from the video bubbles, with a dark label for contrast.
It pauses the video and opens the existing typography
UI; only then does the WebSocket connect and the canvas start drawing. Microphone
access still requires selecting **Say something**.

Once the visualization finishes animating, **Send as image** appears one text-line
height plus 40px below the artwork (64px at the default font size), staying
within the viewport when space is limited. Selecting it opens the “Ready to share
with friends?” card with the **Copy image** action.
Animation targets **30 FPS**, slowing the previous 45 FPS preview by one third.
The existing frame-based motion, easing, and staggering settings are preserved.
The artwork currently trials neutral grey dots, with vertical guides
that fade from grey at the baseline to transparent near each letter. The
continuous curve behind the letters is temporarily hidden for comparison. The
technical pitch preview in **For geeks** is unchanged.
As each letter moves from the baseline to its final position, its dot and vertical
connector fade together using the same eased motion progress. Both are fully
invisible on arrival, with no fade afterward. Vertical connectors are always
enabled during animation; there is no visibility toggle.
**Send as image** waits for all fades to finish; the finished card and copied image
contain neither dots nor vertical connectors. Subtle horizontal baselines remain
in share cards and copied images.
It replaces the large visualization with a compact, line-wrapped card using a
frozen copy of your current font, spacing, amplitude, and rotation settings.
This is a local preview, not a network send. Later slider changes affect the
next recording, not the card. A new recording removes the card.
The **Copy image** action below the card copies a crisp 2× PNG to your clipboard,
including the visible frozen artwork and a solid rectangular black background,
but not the preview's border, rounded corners, or copy button. The rounded
border remains on the website only. Copying confirms success and shows errors
so you can retry.
The desktop share tile is scaled to about a quarter of the viewport width,
positioned slightly right of centre with its top around one fifth of the page.
The “Ready to share with friends?” caption sits above it. Preview scaling keeps
the native 440px artwork layout and clipboard PNG resolution unchanged.
Share cards keep words intact and place at least two words on each row when the
text contains two or more words. A lone final word is rebalanced with the preceding
row; oversized word pairs scale to fit rather than splitting across lines.
Short lines automatically use more of the card's horizontal space, with larger,
undistorted glyphs. Fitting preserves the balanced line breaks, pitch heights and tile dimensions,
apart from added vertical padding. Each row is centred using its actual glyph
bounds, with 40px of black outer padding and clearance between lines.
The same fitted artwork is copied to the clipboard.
Image copying requires a browser supporting image clipboard writes on localhost
or HTTPS.
The **Say something** outline-pill button controls recording. Starting a new
recording immediately clears the previous transcript, canvas, share card and
voice-data preview without resetting sliders or disconnecting. There is no
separate Clear button. Transcript and the
**For geeks** section label use matching heading sizes.
Use the plus toggle beside **For geeks** to expand the wiring explanation,
voice data, and the pitch-curve preview, or the minus toggle to collapse them.
**For geeks** starts collapsed. Its wiring notes explain the Web Worker,
in-browser Whisper transcription, Praat-style pitch extraction, Savitzky-Golay smoothing,
and p5.js rendering.
Compact control text and spacing keep the main panel within a laptop viewport;
long transcripts scroll within their own area.
Recording becomes available once the speech model is ready (or, in Python mode,
after the page connects); the idle ready status is hidden but keeps its space
reserved, so recording and processing do not shift the controls. If the model
can't load, or the Python server is unavailable, the page retries every three seconds.
Microphone access is requested only when you select **Say something**.

### 4. Test the System

Run the frontend layout regression tests with `node --test test_typography.cjs`.

1. Wait for **Say something** to become available, then click it.
2. Speak clearly into your microphone
3. Watch as your words appear along curves shaped by your voice's pitch
4. Experiment with different smoothing levels to find the "sweet spot"

## 🎛️ Configuration Options

### Pitch Smoothing Levels

- **Light**: Preserves more detail of speech variations
- **Medium**: Balanced smoothing for clear visual flow  
- **Heavy**: Creates flowing, abstract curves

### Visual Parameters

- **Font Size**: 12-48px text rendering
- **Curve Amplitude**: 20-200px pitch curve height
- **Text Speed**: 0.5-3.0x animation speed multiplier

## 🔧 Technical Details

### Backend Components

- **VoiceProcessor**: Extracts and smooths pitch using Parselmouth (Praat)
- **RealTimeTranscriber**: Uses Whisper for word-level speech recognition
- **TextPitchMapper**: Maps transcribed words to pitch curve segments
- **WebSocket Server**: Handles real-time audio streaming

### Frontend Components

- **Web Audio API**: Captures microphone input
- **WebSocket Client**: Streams audio to backend
- **p5.js Visualization**: Renders text along pitch curves
- **Real-time Controls**: Adjustable parameters during recording

### Data Flow

```
MIC 🎙️ → MediaRecorder → Web Audio (16 kHz mono) → Web Worker
                                                      ↓
                              [Praat pitch + smoothing | Whisper (Transformers.js)]
                                                      ↓
p5.js Visualization ← [Mapped Words + Pitch Curves (same format as the old server)]
```

With `?backend=python`, the Web Worker is replaced by the original WebSocket → Python path.

## 🐛 Troubleshooting

### Common Issues

1. **Import errors**: Make sure all packages are installed: `pip install -r requirements.txt`
2. **Microphone access**: Check browser permissions for microphone
3. **Stuck on "Loading speech model"**: the first visit downloads ~95 MB from huggingface.co and cdn.jsdelivr.net; check that neither is blocked (some school/corporate networks do).
4. **Python mode connection** (`?backend=python`): ensure the backend is running on port 5002.
5. **Slow transcription**: Whisper runs on the visitor's CPU; a few seconds for a short sentence is normal.

### Performance Tips

- Use "base" Whisper model for balance of speed/accuracy
- Reduce chunk size if experiencing latency
- Try different smoothing levels for your speaking style

## 🚀 Next Steps & Enhancements

- [ ] Add volume-based text sizing
- [ ] Implement rhythm-aware spacing
- [ ] Add color variation based on emotion detection
- [ ] Export visualizations as SVG/video
- [ ] Real-time parameter automation
- [ ] Multiple voice support

## 📝 License

This project is open source. Feel free to experiment and build upon it!

---

*"Let's build this like voice made the shape of its own story."*
