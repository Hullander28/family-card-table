type Sfx = "deal" | "play" | "draw" | "wild" | "skip" | "reverse" | "plus" | "uno" | "turn" | "win" | "lose" | "slam" | "alert" | "tick" | "dump";

const MUSIC_KEY = "card-table-music";
const SFX_KEY = "card-table-sfx";
const MUSIC_VOL = "card-table-music-vol";
const SFX_VOL = "card-table-sfx-vol";

let ctx: AudioContext | null = null;
let musicGain: GainNode | null = null;
let sfxGain: GainNode | null = null;
let musicOn = localStorage.getItem(MUSIC_KEY) !== "0";
let sfxOn = localStorage.getItem(SFX_KEY) !== "0" && localStorage.getItem("card-table-muted") !== "1";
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
  sfxGain.gain.setTargetAtTime(sfxOn ? sfxVol * 0.35 : 0, ctx.currentTime, 0.02);
}

function tone(freq: number, start: number, dur: number, type: OscillatorType, gain: number, dest: GainNode) {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(gain, start + 0.02);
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
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  noiseBuffers.set(key, buffer);
  return buffer;
}

function predecode() {
  noiseBuffer(0.05);
  noiseBuffer(0.06);
  noiseBuffer(0.07);
}

function warmGraph() {
  if (!ctx || !sfxGain) return;
  const buffer = noiseBuffer(0.05);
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

function noise(start: number, dur: number, gain: number) {
  if (!ctx || !sfxGain) return;
  const buffer = noiseBuffer(dur);
  if (!buffer) return;
  const src = ctx.createBufferSource();
  const amp = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = 900;
  src.buffer = buffer;
  amp.gain.value = gain;
  src.connect(filter);
  filter.connect(amp);
  amp.connect(sfxGain);
  src.start(start);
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
  if (kind === "deal") { noise(t, 0.06, 0.25); tone(520, t, 0.08, "triangle", 0.2, sfxGain); }
  else if (kind === "play") { noise(t, 0.05, 0.3); tone(340, t, 0.09, "square", 0.12, sfxGain); }
  else if (kind === "draw") { tone(220, t, 0.1, "triangle", 0.22, sfxGain); tone(280, t + 0.06, 0.08, "triangle", 0.16, sfxGain); }
  else if (kind === "wild") { tone(392, t, 0.12, "sine", 0.22, sfxGain); tone(523, t + 0.08, 0.14, "sine", 0.2, sfxGain); tone(659, t + 0.16, 0.16, "sine", 0.16, sfxGain); }
  else if (kind === "skip") { tone(480, t, 0.08, "square", 0.12, sfxGain); tone(320, t + 0.08, 0.12, "square", 0.1, sfxGain); }
  else if (kind === "reverse") { tone(300, t, 0.1, "sawtooth", 0.08, sfxGain); tone(450, t + 0.09, 0.12, "sawtooth", 0.08, sfxGain); }
  else if (kind === "plus") { tone(180, t, 0.12, "square", 0.14, sfxGain); tone(140, t + 0.1, 0.16, "square", 0.12, sfxGain); }
  else if (kind === "uno") { tone(660, t, 0.1, "sine", 0.22, sfxGain); tone(880, t + 0.09, 0.16, "sine", 0.2, sfxGain); }
  else if (kind === "turn") { tone(587, t, 0.09, "sine", 0.18, sfxGain); tone(784, t + 0.08, 0.12, "sine", 0.16, sfxGain); }
  else if (kind === "win") { [523, 659, 784, 1046].forEach((f, i) => tone(f, t + i * 0.1, 0.16, "sine", 0.2, sfxGain!)); }
  else if (kind === "lose") { [392, 330, 262].forEach((f, i) => tone(f, t + i * 0.12, 0.18, "triangle", 0.18, sfxGain!)); }
  else if (kind === "slam") { noise(t, 0.07, 0.42); tone(180, t, 0.08, "square", 0.16, sfxGain); tone(520, t + 0.02, 0.06, "triangle", 0.1, sfxGain); }
  else if (kind === "dump") { noise(t, 0.05, 0.28); tone(300, t, 0.07, "triangle", 0.14, sfxGain); }
  else if (kind === "alert") { tone(740, t, 0.12, "square", 0.16, sfxGain); tone(740, t + 0.16, 0.12, "square", 0.16, sfxGain); tone(980, t + 0.32, 0.18, "square", 0.14, sfxGain); }
  else if (kind === "tick") { tone(880, t, 0.045, "square", 0.12, sfxGain); }
}

export function audioSettings() {
  return { musicOn, sfxOn, musicVol, sfxVol };
}

export function setMusicOn(on: boolean) {
  musicOn = on;
  localStorage.setItem(MUSIC_KEY, on ? "1" : "0");
  applyGains();
  if (on && unlocked && !timer) timer = requestAnimationFrame(pump);
}

export function setSfxOn(on: boolean) {
  sfxOn = on;
  localStorage.setItem(SFX_KEY, on ? "1" : "0");
  localStorage.setItem("card-table-muted", on ? "0" : "1");
  applyGains();
}

export function setMusicVol(value: number) {
  musicVol = Math.max(0, Math.min(1, value));
  localStorage.setItem(MUSIC_VOL, String(musicVol));
  applyGains();
}

export function setSfxVol(value: number) {
  sfxVol = Math.max(0, Math.min(1, value));
  localStorage.setItem(SFX_VOL, String(sfxVol));
  applyGains();
}

export function syncAudioVisibility() {
  if (!ctx) return;
  if (document.hidden) {
    applyGains();
    ctx.suspend().catch(() => undefined);
  } else if (unlocked) {
    ctx.resume().catch(() => undefined);
    applyGains();
    if (!timer && musicOn) timer = requestAnimationFrame(pump);
  }
}
