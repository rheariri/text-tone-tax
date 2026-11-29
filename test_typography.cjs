const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, 'visual/real_voice_typography.html'), 'utf8');
for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
    if (script[1].trim()) new vm.Script(script[1]);
}
const classStart = html.indexOf('class IntegratedVoiceTypography');
const classEnd = html.indexOf('// p5.js setup and draw', classStart);
const runtime = {
    width: 1280, height: 720, frameCount: 0,
    lerp: (start, end, amount) => start + (end - start) * amount,
    console: { log() {} }
};
const Typography = vm.runInNewContext(
    `${html.slice(classStart, classEnd)}; IntegratedVoiceTypography`,
    runtime
);

test('Try it opens the app once, pauses the landing video, and starts the connection and canvas', () => {
    const events = [];
    const elements = {
        landingVideo: { pause: () => events.push('pause') },
        landingPage: { hidden: false },
        typographyApp: { hidden: true },
        appTitle: { focus: () => events.push('focus') }
    };
    const context = {
        appStarted: false, voiceTypography: {},
        document: { getElementById: id => elements[id] },
        loop: () => events.push('loop'), connect: () => events.push('connect')
    };
    const source = html.slice(html.indexOf('function enterApp()'), html.indexOf('function playLandingVideo()'));
    const enter = vm.runInNewContext(`${source}; enterApp`, context);
    enter();
    enter();
    assert.equal(context.appStarted, true);
    assert.equal(elements.landingPage.hidden, true);
    assert.equal(elements.typographyApp.hidden, false);
    assert.deepEqual(events, ['pause', 'loop', 'connect', 'focus']);
});

test('blocked landing autoplay provides an explicit error and a manual play action', async () => {
    const errors = [];
    const elements = {
        landingVideo: { play: () => Promise.reject(new Error('Autoplay blocked')) },
        landingVideoToggle: {
            disabled: true, attributes: {},
            setAttribute(key, value) { this.attributes[key] = value; }
        },
        landingVideoStatus: { hidden: true, textContent: '' }
    };
    const context = {
        appStarted: false,
        document: { getElementById: id => elements[id] },
        console: { error: (...args) => errors.push(args) }
    };
    const source = html.slice(html.indexOf('function playLandingVideo()'), html.indexOf('function toggleLandingVideo()'));
    const play = vm.runInNewContext(`${source}; playLandingVideo`, context);
    await play();
    assert.equal(errors.length, 1);
    assert.equal(elements.landingVideoToggle.disabled, false);
    assert.equal(elements.landingVideoToggle.attributes['aria-label'], 'Play concept video');
    assert.equal(elements.landingVideoStatus.hidden, false);
    assert.match(elements.landingVideoStatus.textContent, /Select Play/);
});

test('the default visualization uses the requested spacing, amplitude and upright letters', () => {
    const typography = new Typography();
    typography.generateTypography('Hello', [1, -1]);
    assert.equal(typography.letters.length, 5);
    assert.equal(typography.letters[0].targetX, 420);
    assert.equal(typography.letters[0].baselineY, 180);
    assert.equal(typography.letters[4].targetX, 488);
    assert.equal(typography.letters[0].targetY, 129);
    assert.ok(typography.letters.every(letter => letter.targetRotation === 0));
});

test('a compact card wraps words and long tokens without changing the settings', () => {
    const typography = new Typography();
    Object.assign(typography, {
        fontSize: 28, letterSpacing: 20, wordSpacing: 40, amplitude: 80, maxRotation: 7.5
    });
    const text = 'Small words extraordinarilylongword';
    typography.generateTypography(text, [0.5, -0.5, 0.8, -0.8], {
        startX: 40, maxX: 220, startY: 140
    });
    assert.equal(typography.letters.map(letter => letter.char).join(''), text.replaceAll(' ', ''));
    assert.ok(typography.letters.some(letter => letter.line > 0));
    for (const letter of typography.letters) {
        assert.ok(letter.targetX >= 40 && letter.targetX <= 220);
        assert.equal(letter.baselineY, 140 + letter.line * 204);
        assert.ok(Math.abs(letter.targetRotation) <= 7.5 * Math.PI / 180);
    }
    assert.equal(typography.letters[0].targetY, 100);
    assert.equal(typography.fontSize, 28);
    assert.equal(typography.letterSpacing, 20);
    assert.equal(typography.wordSpacing, 40);
    assert.equal(typography.amplitude, 80);
    assert.equal(typography.maxRotation, 7.5);
});

test('a single-character card uses the supplied pitch without NaN coordinates', () => {
    const typography = new Typography();
    typography.generateTypography('A', [0.5], { startX: 40, maxX: 220, startY: 140 });
    assert.equal(typography.letters[0].targetY, 114.5);
    assert.equal(typography.letters[0].targetRotation, 0);
});

test('the image CTA follows artwork bounds with the requested extra 40px gap', () => {
    const controls = { hidden: true, offsetHeight: 40, style: {} };
    const context = {
        document: { getElementById: () => controls },
        canSendText: () => true,
        innerHeight: 720, typographyFontFamily: 'sans-serif',
        voiceTypography: {
            fontSize: 24,
            letters: [{ char: 'W', targetY: 210, targetRotation: 0, baselineY: 180 }]
        },
        drawingContext: {
            save() {}, restore() {},
            measureText: () => ({
                actualBoundingBoxLeft: 10, actualBoundingBoxRight: 12,
                actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 4
            })
        }
    };
    const source = html.slice(html.indexOf('function getRotatedBounds('),
        html.indexOf('function renderSentTextCard(')) +
        html.slice(html.indexOf('function updateSendAvailability()'), html.indexOf('function resetSentText()'));
    const update = vm.runInNewContext(`${source}; updateSendAvailability`, context);
    update();
    assert.equal(controls.hidden, false);
    assert.equal(controls.style.top, '278px');
    context.voiceTypography.letters.push({
        char: "n'", targetY: 350, targetRotation: Math.PI / 2, baselineY: 322
    });
    update();
    assert.equal(controls.style.top, '426px');
    context.innerHeight = 400;
    update();
    assert.equal(controls.style.top, '336px');
    context.canSendText = () => false;
    context.drawingContext.measureText = () => assert.fail('Hidden CTA should not measure artwork');
    update();
    assert.equal(controls.hidden, true);
});

function renderCardForTest(text, settings = {}) {
    const nodes = [];
    const createNode = name => {
        const node = {
            name, attributes: {}, children: [], textContent: '',
            setAttribute(key, value) { this.attributes[key] = String(value); },
            appendChild(child) { this.children.push(child); },
            append(child) { this.appendChild(child); },
            replaceChildren() { this.children = []; },
            getBBox() {
                const size = Number(this.attributes['font-size']);
                const width = Array.from(this.textContent).length * size * 0.55;
                return { x: -width / 2, y: -size / 2, width, height: size };
            }
        };
        nodes.push(node);
        return node;
    };
    const artwork = createNode('artwork');
    const snapshot = {
        text, pitchCurve: [1, -1], fontFamily: 'sans-serif',
        settings: { fontSize: 24, letterSpacing: 17, wordSpacing: 32, amplitude: 51, maxRotation: 0, ...settings }
    };
    const originalSettings = { ...snapshot.settings };
    const context = {
        ...runtime, innerWidth: 1280, IntegratedVoiceTypography: Typography,
        sentTextSnapshot: snapshot,
        document: {
            getElementById: id => id === 'sentTextArtwork' ? artwork : { clientWidth: 438 },
            createElementNS: (_namespace, name) => createNode(name)
        }
    };
    const source = html.slice(html.indexOf('function appendSvgElement('), html.indexOf('async function createCardImage(')) +
        html.slice(html.indexOf('function getRotatedBounds('), html.indexOf('function updateSliderDisplays('));
    vm.runInNewContext(`${source}; renderSentTextCard();`, context);
    assert.deepEqual(snapshot.settings, originalSettings);
    const expected = new Typography();
    Object.assign(expected, snapshot.settings);
    expected.generateTypography(text, snapshot.pitchCurve, {
        startX: 24 + expected.fontSize, maxX: 438 - 24 - expected.fontSize,
        startY: 40 + expected.amplitude + expected.fontSize, avoidSingleWordLines: true
    });
    assert.equal(nodes.filter(node => node.name === 'line').length,
        new Set(expected.letters.map(letter => letter.line)).size);
    return nodes.filter(node => node.name === 'text').map((node, index) => {
        const [x, y, rotation] = node.attributes.transform.match(/-?\d+(?:\.\d+)?/g).map(Number);
        const box = node.getBBox();
        const { line, baselineY, targetY } = expected.letters[index];
        assert.equal(y, targetY);
        return { text: node.textContent, size: Number(node.attributes['font-size']), x, y, rotation,
            left: x + box.x, right: x + box.x + box.width, line, baselineY };
    });
}

test('balanced share-card rows fill more width with larger undistorted glyphs and remain centred', () => {
    const glyphs = renderCardForTest('What a wild accusation.');
    const grouped = new Map();
    for (const glyph of glyphs) {
        if (!grouped.has(glyph.line)) grouped.set(glyph.line, []);
        grouped.get(glyph.line).push(glyph);
    }
    const lines = [...grouped.values()];
    const widths = lines.map(line => Math.max(...line.map(glyph => glyph.right)) -
        Math.min(...line.map(glyph => glyph.left)));
    assert.equal(lines.length, 2);
    assert.deepEqual(lines.map(line => line.map(glyph => glyph.text).join('')), ['Whata', 'wildaccusation.']);
    assert.ok(Math.max(...widths) >= 438 * 0.80);
    assert.ok(glyphs.every(glyph => glyph.left >= 40 && glyph.right <= 398));
    for (const line of lines) {
        const left = Math.min(...line.map(glyph => glyph.left));
        const right = Math.max(...line.map(glyph => glyph.right));
        assert.ok(Math.abs((left + right) / 2 - 219) < 1e-6);
    }
    assert.ok(glyphs.every(glyph => glyph.size > 24 && glyph.size <= 40));
    assert.equal(lines[1][0].baselineY - lines[0][0].baselineY, 142);
});

test('single-letter and punctuation-heavy share cards remain finite and inside their horizontal padding', () => {
    for (const text of ['A', "Don't, don't. " + '.'.repeat(50),
        'extraordinarilylongword disproportionatelylongword']) {
        const glyphs = renderCardForTest(text);
        assert.ok(glyphs.every(glyph => Number.isFinite(glyph.x) && Number.isFinite(glyph.size)));
        assert.ok(glyphs.every(glyph => glyph.left >= 40 - 1e-8 && glyph.right <= 398 + 1e-8));
    }
});

test('share-card wrapping keeps at least two whole words per row and rebalances a lone final word', () => {
    for (const text of ['How dare you say that', 'One two three',
        'extraordinarilylongword disproportionatelylongword',
        'One two three four five six seven', "Don't leave me hanging.", 'Hello']) {
        const typography = new Typography();
        typography.generateTypography(text, [1, -1], {
            startX: 48, maxX: 390, startY: 115, avoidSingleWordLines: true
        });
        const words = typography.groupArtworkWords(text);
        const rows = new Map();
        let index = 0;
        for (const word of words) {
            const anchors = typography.letters.slice(index, index + word.length);
            assert.equal(new Set(anchors.map(letter => letter.line)).size, 1);
            const line = anchors[0].line;
            if (!rows.has(line)) rows.set(line, []);
            rows.get(line).push(word.join(''));
            index += word.length;
        }
        assert.equal(index, typography.letters.length);
        assert.ok([...rows.values()].every(row => row.length >= Math.min(2, words.length)), text);
        if (text === 'How dare you say that') {
            assert.deepEqual([...rows.values()].map(row => row.join(' ')), ['How dare you', 'say that']);
        }
    }
});

test('card wrapping does not reserve trailing word spacing at the line edge', () => {
    const typography = new Typography();
    typography.letterSpacing = 20;
    typography.wordSpacing = 40;
    typography.generateTypography('Two words', [0], { startX: 40, maxX: 220, startY: 140 });
    assert.ok(typography.letters.every(letter => letter.line === 0));
    assert.equal(typography.letters.at(-1).targetX, 220);
});

test('tighter line spacing preserves pitch clearance and matches slider regeneration', () => {
    for (const [amplitude, fontSize] of [[51, 24], [20, 48], [120, 48]]) {
        const typography = new Typography();
        Object.assign(typography, { amplitude, fontSize });
        const text = Array(30).fill('Words').join(' ');
        typography.generateTypography(text, [1, -1]);
        const positions = typography.letters.map(letter => [letter.targetX, letter.targetY]);
        const baselines = [...new Set(typography.letters.map(letter => letter.baselineY))];
        assert.ok(baselines.length > 1);
        const gap = baselines[1] - baselines[0];
        assert.equal(gap - amplitude * 2 - fontSize, 16);
        assert.ok(gap < amplitude * 2.5 + 60);
        typography.hasAnimated = true;
        typography.regenerateTypography(text, [1, -1]);
        assert.deepEqual(typography.letters.map(letter => [letter.targetX, letter.targetY]), positions);
    }
});

test('artwork keeps letters, numbers, periods, commas and straight or curly apostrophes', () => {
    const text = '"Don\'t, isn’t it? Café 42! e\u0301lan (yes). #$%';
    const expected = "Don't,isn’titCafé42e\u0301lanyes.";
    const typography = new Typography();
    for (const layout of [null, { startX: 40, maxX: 220, startY: 140 }]) {
        typography.generateTypography(text, [1, -1], layout);
        assert.equal(typography.letters.map(letter => letter.char).join(''), expected);
        assert.ok(typography.letters.every(letter => Number.isFinite(letter.targetY)));
    }
    typography.hasAnimated = true;
    typography.regenerateTypography(text, [1, -1]);
    assert.equal(typography.letters.map(letter => letter.char).join(''), expected);
    typography.generateTypography("Don't, isn’t it Café 42 e\u0301lan yes.", [1, -1]);
    const positions = typography.letters.map(letter => [letter.targetX, letter.targetY]);
    typography.generateTypography(text, [1, -1]);
    assert.deepEqual(typography.letters.map(letter => [letter.targetX, letter.targetY]), positions);
});

test('special-character-only results plot no glyphs on generation or slider updates', () => {
    const typography = new Typography();
    typography.generateTypography('"?!--🙂', [1, -1]);
    assert.equal(typography.letters.length, 0);
    typography.hasAnimated = true;
    typography.regenerateTypography('"?!--🙂', [1, -1]);
    assert.equal(typography.letters.length, 0);
});

test('punctuation shares a letter anchor, reserves space, and cannot wrap independently', () => {
    const typography = new Typography();
    const text = "Don't, isn’t it.";
    const expected = ['D', 'o', "n'", 't,', 'i', 's', 'n’', 't', 'i', 't.'];
    for (const layout of [null, { startX: 40, maxX: 108, startY: 140 }]) {
        typography.generateTypography(text, [1, -1, 0.5], layout);
        assert.deepEqual(Array.from(typography.letters, letter => letter.char), expected);
        assert.ok(typography.letters.every(letter => /[\p{L}\p{N}]/u.test(letter.char)));
        const n = typography.letters[2], t = typography.letters[3];
        if (n.line === t.line) {
            assert.ok(t.targetX - n.targetX > typography.letterSpacing);
        }
        assert.equal(typography.letters.at(-1).char, 't.');
    }
    typography.hasAnimated = true;
    typography.regenerateTypography(text, [1, -1, 0.5]);
    assert.deepEqual(Array.from(typography.letters, letter => letter.char), expected);
    typography.generateTypography('abc.', [1, -1], { startX: 40, maxX: 74, startY: 140 });
    assert.deepEqual(Array.from(typography.letters, letter => letter.char), ['a', 'b', 'c.']);
    assert.equal(typography.letters.length, 3);
    typography.generateTypography("'Hi .", [0.5]);
    assert.deepEqual(Array.from(typography.letters, letter => letter.char), ["'H", 'i.']);
});

test('curve drawing and letter motion use 2.5x accelerated frame timings', () => {
    function duration(text, originalPace) {
        runtime.frameCount = 0;
        const typography = new Typography();
        typography.generateTypography(text, [0.5, -0.5]);
        if (originalPace) {
            typography.animationSpeed = 0.02;
            typography.curveDrawSpeed = 0.015;
            typography.textAnimationDelay = 60;
            typography.letters.forEach((letter, index) => { letter.delay = index * 0.1; });
        }
        let curveFrames;
        for (runtime.frameCount = 1; runtime.frameCount < 1000; runtime.frameCount++) {
            typography.update();
            if (!typography.isDrawingCurve && !curveFrames) curveFrames = runtime.frameCount;
            if (typography.letters.every(letter => letter.animationProgress === 1) &&
                !typography.isDrawingCurve) {
                return { curveFrames, textFrames: runtime.frameCount, typography };
            }
        }
        assert.fail('Animation did not finish');
    }
    for (const text of ['A', 'Make animation feel faster']) {
        const original = duration(text, true);
        const faster = duration(text, false);
        assert.ok(faster.curveFrames <= Math.ceil(original.curveFrames / 2.5));
        // Completion is sampled at whole frames, with one final completion-detection frame.
        assert.ok(faster.textFrames <= Math.ceil(original.textFrames / 2.5) + 1);
        assert.ok(faster.typography.letters.every(letter =>
            letter.animationProgress === 1 && letter.currentY === letter.targetY &&
            letter.currentRotation === letter.targetRotation && letter.opacity === 1));
    }
});

test('dots and connectors fade during motion and are invisible on arrival', () => {
    for (const pitch of [1, -1, 0]) {
        runtime.frameCount = 0;
        const typography = new Typography();
        typography.generateTypography('A', [pitch]);
        const letter = typography.letters[0];
        let movingFrames = 0;
        while (letter.animationProgress < 1 && runtime.frameCount < 200) {
            const previousOpacity = letter.dotOpacity;
            runtime.frameCount++;
            typography.update();
            if (letter.animationProgress === 0) {
                assert.equal(letter.dotOpacity, 153);
            } else {
                movingFrames++;
                assert.ok(letter.dotOpacity < previousOpacity);
                assert.ok(Math.abs(letter.dotOpacity / 153 + letter.opacity - 1) < 1e-12);
            }
            assert.equal(letter.connectorOpacity, letter.dotOpacity);
        }
        assert.ok(movingFrames > 1);
        assert.equal(letter.currentY, letter.targetY);
        assert.equal(letter.dotOpacity, 0);
        assert.equal(letter.connectorOpacity, 0);
        runtime.frameCount++;
        typography.update();
        assert.equal(typography.hasAnimated, true);
        typography.regenerateTypography('AB', [1, -1]);
        assert.ok(typography.letters.every(letter =>
            letter.dotOpacity === 0 && letter.connectorOpacity === 0));
    }
});

test('early dots fade independently while later letters are still moving', () => {
    runtime.frameCount = 0;
    const typography = new Typography();
    typography.generateTypography('abcdefghijklmnopqrstuvwxyz', [1, -1]);
    while (typography.letters[0].dotOpacity > 0 && runtime.frameCount < 200) {
        runtime.frameCount++;
        typography.update();
    }
    assert.equal(typography.letters[0].dotOpacity, 0);
    assert.ok(typography.letters.at(-1).animationProgress < 1);
    assert.equal(typography.letters.at(-1).dotOpacity, 153);
    assert.equal(typography.hasAnimated, false);
});

function createCopyHarness(write) {
    const elements = {
        copyImageBtn: { disabled: false },
        copyImageLabel: { textContent: 'Copy image' },
        copyStatus: { textContent: '' }
    };
    const errors = [];
    const context = {
        sentTextSnapshot: { text: 'Words with a wiggle.\nKeep original spacing.' },
        currentText: 'A different, newer transcript.',
        navigator: { clipboard: { write } },
        ClipboardItem: class { constructor(data) { this.data = data; } },
        createCardImage: () => Promise.resolve(new Blob(['PNG fixture'], { type: 'image/png' })),
        document: { getElementById: id => elements[id] },
        console: { error: (...args) => errors.push(args) }
    };
    const source = html.slice(html.indexOf('async function copyImage()'),
        html.indexOf('function renderSentTextCard()'));
    return { copy: vm.runInNewContext(`${source}; copyImage`, context), context, elements, errors };
}

test('Say something clears old artwork before microphone access without resetting settings or the stop action', async () => {
    const typography = new Typography();
    typography.amplitude = 75;
    typography.generateTypography('Previous result', [0.5]);
    const elements = Object.fromEntries([
        'sentStage', 'sentTextArtwork', 'copyStatus', 'copyImageBtn', 'copyImageLabel',
        'sendControls', 'transcription', 'pitchInfo', 'wordCount', 'durationInfo'
    ].map(id => [id, { hidden: false, textContent: 'Previous result', replaceChildren() { this.empty = true; } }]));
    let grantMicrophone;
    const microphone = new Promise(resolve => { grantMicrophone = resolve; });
    const socket = { readyState: 1 };
    const events = [];
    const context = {
        sentTextSnapshot: { text: 'Previous result' },
        currentText: 'Previous result', currentPitchCurve: [0.5], hasRealVoiceData: true,
        isRecording: false, isProcessing: false, isConnected: true, ws: socket,
        voiceTypography: typography,
        navigator: { mediaDevices: { getUserMedia: () => microphone } },
        MediaRecorder: class {
            static isTypeSupported() { return true; }
            start() { events.push('recording'); }
        },
        document: {
            getElementById: id => elements[id],
            body: { classList: { remove: name => events.push(name) } }
        },
        background: color => events.push(['background', color]),
        clearPitchCurve: () => events.push('pitch-cleared'),
        updateStatus() {},
        stopRecording: () => events.push('stop'),
        console: { log() {}, error() {} },
        alert: message => assert.fail(message)
    };
    const source = [
        html.slice(html.indexOf('function resetSentText()'), html.indexOf('function sendText()')),
        html.slice(html.indexOf('async function toggleRecording()'), html.indexOf('function stopRecording()')),
        html.slice(html.indexOf('function clearResults()'),
            html.indexOf('// Initialize', html.indexOf('function clearResults()')))
    ].join('\n');
    const toggle = vm.runInNewContext(`${source}; toggleRecording`, context);
    const pending = toggle();
    assert.equal(context.currentText, '');
    assert.equal(context.currentPitchCurve.length, 0);
    assert.equal(context.hasRealVoiceData, false);
    assert.equal(context.sentTextSnapshot, null);
    assert.equal(typography.letters.length, 0);
    assert.equal(elements.sentStage.hidden, true);
    assert.equal(elements.sentTextArtwork.empty, true);
    assert.ok(events.includes('pitch-cleared'));
    assert.ok(events.some(event => Array.isArray(event) && event[0] === 'background' && event[1] === 0));
    assert.equal(typography.amplitude, 75);
    assert.equal(context.ws, socket);
    grantMicrophone({});
    await pending;
    assert.equal(context.isRecording, true);
    assert.ok(events.includes('recording'));
    context.currentText = 'Keep while stopping';
    await toggle();
    assert.equal(context.currentText, 'Keep while stopping');
    assert.equal(events.at(-1), 'stop');
});

test('copy writes only a PNG clipboard item and confirms after clipboard success', async () => {
    let finish, copied;
    const harness = createCopyHarness(items => {
        copied = items;
        return new Promise(resolve => { finish = resolve; });
    });
    const pending = harness.copy();
    assert.equal(copied.length, 1);
    assert.deepEqual(Object.keys(copied[0].data), ['image/png']);
    assert.equal((await copied[0].data['image/png']).type, 'image/png');
    assert.equal(harness.elements.copyImageBtn.disabled, true);
    assert.equal(harness.elements.copyStatus.textContent, '');
    finish();
    await pending;
    assert.equal(harness.elements.copyStatus.textContent, 'Image copied to clipboard.');
    assert.equal(harness.elements.copyImageBtn.disabled, false);
    assert.equal(harness.errors.length, 0);
});

test('blocked or unavailable clipboard access shows an error and permits retry', async () => {
    for (const write of [undefined, async () => { throw new Error('Permission denied'); }]) {
        const harness = createCopyHarness(write);
        await harness.copy();
        assert.match(harness.elements.copyStatus.textContent, /supported browser|Couldn't copy image/);
        assert.equal(harness.elements.copyImageBtn.disabled, false);
        assert.equal(harness.elements.copyImageLabel.textContent, 'Copy image');
        assert.equal(harness.errors.length, 1);
    }
});

test('PNG rendering failures do not report clipboard success', async () => {
    const harness = createCopyHarness(async items => { await items[0].data['image/png']; });
    harness.context.createCardImage = () => Promise.reject(new Error('PNG encoding failed'));
    await harness.copy();
    assert.match(harness.elements.copyStatus.textContent, /Couldn't copy image/);
    assert.equal(harness.elements.copyImageBtn.disabled, false);
    assert.equal(harness.elements.copyImageLabel.textContent, 'Copy image');
    assert.equal(harness.errors.length, 1);
});

test('a pending copy does not change feedback on a replacement card', async () => {
    let finish;
    const harness = createCopyHarness(() => new Promise(resolve => { finish = resolve; }));
    const pending = harness.copy();
    harness.context.sentTextSnapshot = { text: 'A new card.' };
    harness.elements.copyStatus.textContent = '';
    harness.elements.copyImageBtn.disabled = false;
    harness.elements.copyImageLabel.textContent = 'Copy image';
    finish();
    await pending;
    assert.equal(harness.elements.copyStatus.textContent, '');
    assert.equal(harness.elements.copyImageLabel.textContent, 'Copy image');
    assert.equal(harness.elements.copyImageBtn.disabled, false);
});
