let audioCtx = null;

function getAudioContext() {
  if (!audioCtx) {
    audioCtx = new AudioContext();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(ctx, freq, startOffset, duration, gainPeak, type = "sine") {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const t0 = ctx.currentTime + startOffset;

  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0005, gainPeak), t0 + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

const PRESET_NOTES = {
  crystal: [[1046.5, 0.0, 0.22, "triangle"], [1318.5, 0.12, 0.32, "triangle"]],
  double: [[880, 0.0, 0.14, "sine"], [880, 0.19, 0.18, "sine"]],
  beep: [[784, 0.0, 0.22, "sine"]],
  chime: [[659.25, 0.0, 0.22, "sine"], [987.77, 0.11, 0.34, "sine"]],
  // Дзвін: основний тон + обертони, довге загасання
  bell: [[523.25, 0.0, 0.9, "sine"], [1046.5, 0.0, 0.6, "sine"], [1568, 0.0, 0.4, "sine"], [2093, 0.0, 0.25, "sine"]],
  marimba: [[523.25, 0.0, 0.16, "triangle"], [659.25, 0.13, 0.16, "triangle"], [783.99, 0.26, 0.24, "triangle"]],
  harp: [
    [392, 0.0, 0.35, "sine"], [493.88, 0.08, 0.35, "sine"], [587.33, 0.16, 0.35, "sine"],
    [783.99, 0.24, 0.35, "sine"], [987.77, 0.32, 0.5, "sine"],
  ],
  descend: [[1174.7, 0.0, 0.18, "sine"], [987.77, 0.15, 0.18, "sine"], [783.99, 0.3, 0.18, "sine"], [587.33, 0.45, 0.35, "sine"]],
  sonar: [[1200, 0.0, 0.5, "sine"], [1200, 0.38, 0.3, "sine"]],
  pulse: [[440, 0.0, 0.08, "square"], [440, 0.14, 0.08, "square"], [440, 0.28, 0.08, "square"]],
  retro: [[523.25, 0.0, 0.08, "square"], [659.25, 0.08, 0.08, "square"], [783.99, 0.16, 0.08, "square"], [1046.5, 0.24, 0.2, "square"]],
  fanfare: [[523.25, 0.0, 0.14, "sawtooth"], [523.25, 0.16, 0.14, "sawtooth"], [659.25, 0.32, 0.14, "sawtooth"], [783.99, 0.48, 0.4, "sawtooth"]],
  alarm: [[880, 0.0, 0.12, "square"], [660, 0.14, 0.12, "square"], [880, 0.28, 0.12, "square"], [660, 0.42, 0.12, "square"]],
  siren: [[600, 0.0, 0.25, "sawtooth"], [900, 0.25, 0.25, "sawtooth"], [600, 0.5, 0.25, "sawtooth"], [900, 0.75, 0.25, "sawtooth"]],
};

// opts: { repeats, pitch, gap } — для попереджень: чим менше хвилин, тим більше повторів і вища нота.
function playPreset(preset, volume, opts = {}) {
  const vol = Math.max(0, Math.min(100, Number(volume) || 0)) / 100;
  if (vol <= 0) return;

  const ctx = getAudioContext();
  const peak = 0.35 * vol;
  const notes = PRESET_NOTES[preset] || PRESET_NOTES.chime;
  const repeats = Math.max(1, Math.min(8, Number(opts.repeats) || 1));
  const pitch = Number(opts.pitch) || 1;
  // Довгі мелодії не накладаємо повністю: мінімальний крок — 70% тривалості мелодії.
  const patternEnd = Math.max(...notes.map(([, off, dur]) => off + dur));
  const gap = Math.max(Number(opts.gap) || 0.7, patternEnd * 0.7);
  // Різкі хвилі (square/sawtooth) гучніші за sine — вирівнюємо; обертони дзвону тихіші.
  const typeGain = { square: 0.4, sawtooth: 0.4, triangle: 0.9, sine: 1 };

  for (let i = 0; i < repeats; i++) {
    // Кожне наступне повторення трохи вище — звук «наростає».
    const step = pitch * (1 + i * 0.03);
    for (const [freq, off, dur, type] of notes) {
      const g = (typeGain[type] ?? 1) * (preset === "bell" ? 0.5 : 1);
      playTone(ctx, freq * step, i * gap + off, dur, peak * g, type);
    }
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.target === "offscreen" && message.type === "playSound") {
    playPreset(message.preset, message.volume, message.opts);
  }
});
