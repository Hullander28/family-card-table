export type Sfx =
  | "deal"
  | "play"
  | "draw"
  | "wild"
  | "skip"
  | "reverse"
  | "plus"
  | "uno"
  | "turn"
  | "win"
  | "lose"
  | "slam"
  | "flip"
  | "cascade"
  | "shuffle"
  | "alert"
  | "tick"
  | "dump"
  | "emote";

const MUSIC_KEY = "card-table-music";
const SFX_KEY = "card-table-sfx";
const MUSIC_VOL = "card-table-music-vol";
const SFX_VOL = "card-table-sfx-vol";
const VIBE_KEY = "card-table-vibe";

let ctx: AudioContext | null = null;
let musicGain: GainNode | null = null;
let sfxGain: GainNode | null = null;
let musicOn = localStorage.getItem(MUSIC_KEY) !== "0";
let sfxOn = localStorage.getItem(SFX_KEY) !== "0" && localStorage.getItem("card-table-muted") !== "1";
let vibeOn = localStorage.getItem(VIBE_KEY) !== "0";
let musicVol = Number(localStorage.getItem(MUSIC_VOL) ?? "0.45");
let sfxVol = Number(localStorage.getItem(SFX_VOL) ?? "0.7");
let step = 0;
let nextNote = 0;
let timer = 0;
let unlocked = false;
let lastPump = 0;
const noiseBuffers = new Map<number, AudioBuffer>();

if (localStorage.getItem("card-table-muted") === "1" && localStorage.getItem(MUSIC_KEY) == null) musicOn = false;

function context() {
  if (!ctx) {
    ctx = new AudioContext();
    musicGain = ctx.createGain();
    sfxGain = ctx.createGain();
    musicGain.connect(ctx.destination);
    sfxGain.connect(ctx.destination);
    applyGains();
  }
  return ctx;
}

function applyGains() {
  if (!musicGain || !sfxGain || !ctx) return;
  musicGain.gain.setTargetAtTime(musicOn && !document.hidden ? musicVol * 0.22 : 0, ctx.currentTime, 0.03);
  sfxGain.gain.setTargetAtTime(sfxOn ? sfxVol * 0.38 : 0, ctx.currentTime, 0.02);
}

function tone(freq: number, start: number, dur: number, type: OscillatorType, gain: number, dest: GainNode, endFreq?: number) {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (endFreq !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + dur);
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(gain, start + Math.min(0.018, dur * 0.25));
  amp.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(amp);
  amp.connect(dest);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

function noiseBuffer(dur: number) {
  if (!ctx) return null;
  const key = Math.round(dur * 1000);
  const cached = noiseBuffers.get(key);
  if (cached) return cached;
  const buffer = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * dur)), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  noiseBuffers.set(key, buffer);
  return buffer;
}

function filteredNoise(start: number, dur: number, gain: number, fType: BiquadFilterType, fStart: number, fEnd?: number, q = 1.2) {
  if (!ctx || !sfxGain) return;
  const buffer = noiseBuffer(dur);
  if (!buffer) return;
  const src = ctx.createBufferSource();
  const amp = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = fType;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(fStart, start);
  if (fEnd !== undefined) filter.frequency.exponentialRampToValueAtTime(Math.max(40, fEnd), start + dur);
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(gain, start + Math.min(0.015, dur * 0.2));
  amp.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  src.buffer = buffer;
  src.connect(filter);
  filter.connect(amp);
  amp.connect(sfxGain);
  src.start(start);
  src.stop(start + dur + 0.02);
}

function predecode() {
  noiseBuffer(0.04);
  noiseBuffer(0.06);
  noiseBuffer(0.09);
  noiseBuffer(0.14);
  noiseBuffer(0.26);
}

function warmGraph() {
  if (!ctx || !sfxGain) return;
  const buffer = noiseBuffer(0.04);
  if (!buffer) return;
  const src = ctx.createBufferSource();
  const amp = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = 900;
  amp.gain.value = 0;
  src.buffer = buffer;
  src.connect(filter);
  filter.connect(amp);
  amp.connect(sfxGain);
  src.start();
  src.stop(ctx.currentTime + 0.01);
  tone(440, ctx.currentTime, 0.01, "sine", 0.0001, sfxGain);
}

export function warmAudio() {
  const run = () => {
    context();
    predecode();
    warmGraph();
  };
  const idle = window.requestIdleCallback;
  if (idle) idle(run, { timeout: 600 });
  else window.setTimeout(run, 0);
}

// Original casual loop: a bouncy bass under a short pentatonic figure written for this table.
const BASS = [146.83, 146.83, 196.0, 174.61, 146.83, 130.81, 146.83, 196.0];
const LEAD = [293.66, 349.23, 392.0, 349.23, 440.0, 392.0, 349.23, 293.66, 329.63, 392.0, 440.0, 523.25, 440.0, 392.0, 349.23, 329.63];

function schedule() {
  if (!ctx || !musicGain || !musicOn || document.hidden) return;
  const tempo = 0.22;
  while (nextNote < ctx.currentTime + 0.4) {
    const t = nextNote;
    const i = step % 16;
    tone(BASS[i % BASS.length], t, 0.18, "triangle", 0.55, musicGain);
    if (i % 2 === 0) tone(LEAD[i], t, 0.16, "sine", 0.28, musicGain);
    if (i % 4 === 2) tone(LEAD[(i + 3) % LEAD.length] * 0.5, t, 0.2, "sine", 0.12, musicGain);
    if (i % 2 === 1) tone(880, t, 0.04, "square", 0.03, musicGain);
    step += 1;
    nextNote += tempo;
  }
}

function pump(now: number) {
  if (!unlocked || !musicOn || document.hidden) {
    timer = 0;
    lastPump = 0;
    return;
  }
  if (!lastPump || now - lastPump >= 90) {
    lastPump = now;
    schedule();
  }
  timer = requestAnimationFrame(pump);
}

export function unlockAudio() {
  const audio = context();
  if (!noiseBuffers.size) predecode();
  if (audio.state === "suspended") audio.resume().catch(() => undefined);
  unlocked = true;
  if (!nextNote) nextNote = audio.currentTime + 0.05;
  if (!timer) timer = requestAnimationFrame(pump);
  applyGains();
}

export function playSfx(kind: Sfx) {
  if (!unlocked || !sfxOn) return;
  const audio = context();
  if (audio.state === "suspended") audio.resume().catch(() => undefined);
  if (!sfxGain) return;
  const t = audio.currentTime;
  if (kind === "deal") {
    // Crisp card flick off the deck.
    filteredNoise(t, 0.05, 0.24, "bandpass", 1800, 950, 1.5);
    tone(480, t, 0.045, "triangle", 0.12, sfxGain, 320);
  } else if (kind === "play") {
    // Card swish through the air.
    filteredNoise(t, 0.12, 0.34, "bandpass", 650, 2100, 1.6);
    filteredNoise(t + 0.06, 0.08, 0.18, "bandpass", 1900, 900, 1.2);
  } else if (kind === "slam") {
    // Soft table landing thud + subtle paper slap.
    tone(148, t, 0.11, "sine", 0.38, sfxGain, 56);
    filteredNoise(t, 0.06, 0.32, "lowpass", 1300, 420, 0.9);
  } else if (kind === "flip") {
    // Crisp mid-air card flip snap.
    filteredNoise(t, 0.045, 0.32, "highpass", 1600, 2600, 1.2);
    tone(1420, t, 0.035, "triangle", 0.12, sfxGain, 760);
  } else if (kind === "draw") {
    // Card sliding off the deck and fanning into hand.
    filteredNoise(t, 0.11, 0.28, "bandpass", 1450, 700, 1.4);
    tone(250, t + 0.03, 0.09, "triangle", 0.18, sfxGain, 340);
  } else if (kind === "cascade") {
    // Crisp cascade tick for each matching card in Discard All.
    filteredNoise(t, 0.04, 0.26, "bandpass", 2000, 1200, 1.8);
    tone(580, t, 0.055, "triangle", 0.16, sfxGain, 740);
  } else if (kind === "dump") {
    // Flourish landing for Discard All lead card.
    filteredNoise(t, 0.14, 0.36, "bandpass", 800, 2400, 1.3);
    tone(175, t + 0.02, 0.14, "sine", 0.42, sfxGain, 62);
    tone(523.25, t + 0.03, 0.12, "triangle", 0.16, sfxGain, 659.25);
  } else if (kind === "wild") {
    // Magical color-burst shimmer across the table.
    const notes = [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98];
    notes.forEach((f, i) => tone(f, t + i * 0.055, 0.22, i % 2 ? "triangle" : "sine", 0.16, sfxGain!));
    filteredNoise(t + 0.04, 0.26, 0.14, "highpass", 2600, 4200, 1.0);
  } else if (kind === "reverse") {
    // Spinning reverse whoosh.
    filteredNoise(t, 0.26, 0.34, "bandpass", 340, 1750, 2.2);
    tone(290, t, 0.13, "sine", 0.16, sfxGain, 540);
    tone(540, t + 0.12, 0.14, "sine", 0.14, sfxGain, 330);
  } else if (kind === "skip") {
    // Rubber stamp thud + crisp double tap.
    tone(160, t, 0.09, "sine", 0.34, sfxGain, 64);
    filteredNoise(t, 0.05, 0.3, "lowpass", 1100, 400, 1.0);
    tone(420, t + 0.07, 0.08, "triangle", 0.16, sfxGain, 260);
  } else if (kind === "plus") {
    // Heavy +2/+4 stack hit.
    tone(185, t, 0.12, "sawtooth", 0.14, sfxGain, 120);
    tone(145, t + 0.09, 0.15, "triangle", 0.2, sfxGain, 95);
  } else if (kind === "uno") {
    // Bouncy UNO bubble pop + bright chime.
    tone(420, t, 0.06, "sine", 0.24, sfxGain, 880);
    tone(784, t + 0.05, 0.1, "sine", 0.22, sfxGain);
    tone(1046.5, t + 0.11, 0.18, "triangle", 0.22, sfxGain);
  } else if (kind === "shuffle") {
    // Dealer riffle shuffle + clean cut thump.
    for (let i = 0; i < 10; i++) {
      const at = t + i * 0.042;
      filteredNoise(at, 0.032, 0.22, "bandpass", 1400 + i * 95, 900, 2.0);
      tone(280 + i * 22, at, 0.025, "triangle", 0.06, sfxGain);
    }
    tone(130, t + 0.48, 0.09, "sine", 0.28, sfxGain, 62);
    filteredNoise(t + 0.48, 0.05, 0.24, "lowpass", 1000, 400, 1.0);
  } else if (kind === "turn") {
    tone(587.33, t, 0.09, "sine", 0.16, sfxGain);
    tone(783.99, t + 0.08, 0.12, "sine", 0.15, sfxGain);
  } else if (kind === "win") {
    // Celebratory win fanfare + soft cheer shimmer.
    const fanfare = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
    fanfare.forEach((f, i) => tone(f, t + i * 0.085, i >= 3 ? 0.32 : 0.18, i % 2 ? "triangle" : "sine", 0.2, sfxGain!));
    filteredNoise(t + 0.16, 0.35, 0.16, "bandpass", 1200, 2200, 0.8);
  } else if (kind === "lose") {
    [392, 330, 262].forEach((f, i) => tone(f, t + i * 0.12, 0.18, "triangle", 0.18, sfxGain!));
  } else if (kind === "alert") {
    tone(740, t, 0.12, "square", 0.15, sfxGain);
    tone(740, t + 0.16, 0.12, "square", 0.15, sfxGain);
    tone(980, t + 0.32, 0.18, "square", 0.13, sfxGain);
  } else if (kind === "tick") {
    tone(880, t, 0.045, "square", 0.12, sfxGain);
  } else if (kind === "emote") {
    tone(520, t, 0.06, "sine", 0.16, sfxGain, 760);
  }
}

export function vibrate(kind: "land" | "uno" | "win") {
  if (!vibeOn) return;
  try {
    if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
    if (kind === "land") navigator.vibrate(14);
    else if (kind === "uno") navigator.vibrate([25, 45, 35]);
    else if (kind === "win") navigator.vibrate([30, 50, 30, 50, 70]);
  } catch {
    /* fail silently on iPhone / unsupported browsers */
  }
}

export function audioSettings() {
  return { musicOn, sfxOn, musicVol, sfxVol, vibeOn };
}

export function setMusicOn(on: boolean) {
  musicOn = on;
  try { localStorage.setItem(MUSIC_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  applyGains();
  if (on && unlocked && !timer) timer = requestAnimationFrame(pump);
}

export function setMusicVol(value: number) {
  musicVol = value;
  try { localStorage.setItem(MUSIC_VOL, String(value)); } catch { /* ignore */ }
  applyGains();
}

export function setSfxOn(on: boolean) {
  sfxOn = on;
  try { localStorage.setItem(SFX_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  applyGains();
}

export function setSfxVol(value: number) {
  sfxVol = value;
  try { localStorage.setItem(SFX_VOL, String(value)); } catch { /* ignore */ }
  applyGains();
}

export function setVibeOn(on: boolean) {
  vibeOn = on;
  try { localStorage.setItem(VIBE_KEY, on ? "1" : "0"); } catch { /* ignore */ }
}

export function syncAudioVisibility() {
  applyGains();
  if (!document.hidden && musicOn && unlocked && !timer) {
    if (ctx) nextNote = ctx.currentTime + 0.05;
    timer = requestAnimationFrame(pump);
  }
}
