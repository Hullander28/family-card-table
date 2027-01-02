import { forwardRef, memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { api, writeSession } from "./api";
import { backSvg, backUrl, cardBitmap, cardSvg, prepareCardBitmap, svgUrl, warmBackImage, warmCardBitmaps, warmCardImages } from "./cards";
import { asset, pageUrl } from "./config";
import { DEFAULT_RULES, TURN_CHOICES, cardPoints, sortHand, type Card, type Color, type PlayerView, type Rules } from "./engine";
import { CallButtonArt, ChatIcon, DeckStack, DirectionArrows, GearIcon, MenuIcon, TimerIcon } from "./tableArt";
import { audioSettings, loadAudio, playSfx, setMusicOn, setMusicVol, setSfxOn, setSfxVol, setVibeOn, syncAudioVisibility, unlockAudio, vibrate, warmAudio } from "./audioGate";
import { favoriteColor, loadStats, recordColorPlay, recordRoundEnd, type PlayerStats } from "./stats";
import { createFx, type FxHandle } from "./fx";
import { AVATAR_IDS, avatarSrc, decodeAvatar, isAvatarId, preloadAvatars } from "./avatars";

type Player = { id: string; username: string; email: string | null; display_name: string; is_owner: boolean; avatar_color: string; avatar: string | null };
type Seat = { id: string; name: string; color: string; avatar?: string | null; seat: number; connected: boolean };
type TableView = {
  code: string;
  hostId: string;
  mode: "duo" | "multi";
  maxPlayers: number;
  rules: Rules;
  theme: string;
  status: "waiting" | "playing" | "finished";
  version: number;
  rematchVotes: string[];
  seats: Seat[];
  game: PlayerView | null;
  events: { id: string; player_id: string; kind: string; payload: { text: string } }[];
};
type Lobby = {
  activeCode: string | null;
  activeStatus: string | null;
  wins: number;
  losses: number;
  recent: { id: string; players: number; won: boolean; winner: string | null }[];
  opponents: { id: string; name: string; color: string; avatar?: string | null; wins: number; losses: number }[];
};

const RULE_ROWS: { key: keyof Rules; icon: string; title: string; detail: string }[] = [
  { key: "matchLimit", icon: "3m", title: "3-minute match limit", detail: "When time runs out, fewest points left in hand wins" },
  { key: "stackDraw", icon: "+2", title: "Stack draw cards", detail: "Add another draw card to pass on the penalty" },
  { key: "identical", icon: "=", title: "Play identical cards together", detail: "Play cards with the same color and number at once" },
  { key: "challenge", icon: "?", title: "Challenge a wild draw-four", detail: "Challenge a wild +4 played by the previous player" },
  { key: "jumpIn", icon: "»", title: "Jump in with an identical card", detail: "Play an identical card even when it is not your turn" },
  { key: "zeroSeven", icon: "0/7", title: "0 and 7 swap hands", detail: "0 passes every hand along; 7 swaps two hands" },
  { key: "sameNumber", icon: "#", title: "Pair same numbers, different colors", detail: "Play the same number together in different colors" },
  { key: "mustPlayDrawn", icon: "1", title: "Must play a drawn card", detail: "A playable draw stays highlighted until it is played" },
  { key: "discardAll", icon: "↓", title: "Discard All cards", detail: "Dump every other card of that color; Discard All lands on top" },
];

type Flight = {
  key: string;
  html: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  rot: number;
  delay: number;
  duration: number;
  arcX?: number;
  arcY?: number;
  slam?: boolean;
  faceAtEnd?: boolean;
  lift?: boolean;
  order?: number;
  layer?: number;
  holdStart?: boolean;
  /** Face-down card that flips over mid-flight (opponent plays). */
  flipTo?: string;
  kind?: "deal" | "draw" | "play" | "opp" | "dump" | "lead";
};

export type AnimSpeed = "relaxed" | "normal" | "fast";
const SPEED_KEY = "cardtable-anim-speed";
const SPEED_FACTOR: Record<AnimSpeed, number> = { relaxed: 1, normal: 0.76, fast: 0.54 };
function readAnimSpeed(): AnimSpeed {
  try {
    const saved = localStorage.getItem(SPEED_KEY);
    if (saved === "relaxed" || saved === "normal" || saved === "fast") return saved;
  } catch { /* storage unavailable */ }
  return "relaxed";
}
let animSpeed: AnimSpeed = typeof window === "undefined" ? "relaxed" : readAnimSpeed();
function reducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function motionMs(base: number) {
  if (reducedMotion()) return Math.min(80, Math.round(base * 0.2));
  return Math.round(base * SPEED_FACTOR[animSpeed]);
}

/** Base (relaxed) durations in ms. */
const T = {
  deal: 480,
  dealStep: 80,
  play: 660,
  opp: 740,
  draw: 660,
  drawStep: 105,
  oppDraw: 640,
  dumpCard: 720,
  dumpStep: 200,
  lead: 660,
  leadSolo: 640,
};

/*
 * Continuous card motion.
 *
 * The old flights used 6-9 keyframes, each segment with its own ease-out curve, so the
 * card braked to a near stop at every keyframe and surged again (measured speed dropped
 * to ~0 px/frame three or four times per flight). Now every flight is one continuous
 * curve: a cubic Bezier path timed by a single monotonic easing, with rotation, tilt and
 * scale as continuous functions of time, plus a damped settle after landing. The curve is
 * sampled densely (one sample per ~7 ms) and played back with linear interpolation, and
 * the browser runs it on the compositor, so it stays smooth even if the main thread is busy.
 * Durations and landing points (where input unlocks) are unchanged.
 */
const SAMPLES_PER_SEC = 150;

function bez(a: number, b: number, c: number, d: number, s: number) {
  const m = 1 - s;
  return m * m * m * a + 3 * m * m * s * b + 3 * m * s * s * c + s * s * s * d;
}

/** Cubic bezier timing curve (CSS cubic-bezier semantics). */
function timing(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sx(t) - x;
      if (Math.abs(err) < 1e-6) return sy(t);
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0, hi = 1;
    t = x;
    for (let i = 0; i < 30; i++) {
      const v = sx(t);
      if (Math.abs(v - x) < 1e-6) break;
      if (v < x) lo = t; else hi = t;
      t = (lo + hi) / 2;
    }
    return sy(t);
  };
}
// Starts moving right away (a flick), cruises, and glides into the landing.
const glide = timing(0.3, 0.42, 0.3, 1);
// Deal: a touch softer at the start.
const dealGlide = timing(0.36, 0.3, 0.28, 1);
const smooth = (p: number) => { const q = Math.max(0, Math.min(1, p)); return q * q * (3 - 2 * q); };

type Pose = { x: number; y: number; rot: number; rx: number; ry: number; scale: number; opacity: number; back: number };

function flightPose(flight: Flight): { pose: (u: number) => Pose; flip: boolean } {
  const kind = flight.kind;
  const order = flight.order ?? 0;
  const dist = Math.hypot(flight.dx, flight.dy) || 1;
  const bend = Math.min(82, Math.max(30, dist * 0.25));
  let nx = -flight.dy / dist;
  let ny = flight.dx / dist;
  if (ny > 0) { nx = -nx; ny = -ny; }
  const spin = flight.rot + (flight.rot >= 0 ? 18 : -18);
  const flip = Boolean(flight.flipTo);

  // Defaults (the old fallback branch: opponent draws and similar).
  let land = 0.84;
  let ease = glide;
  const p0 = { x: 0, y: 0 };
  let p1 = { x: flight.dx * 0.3 + nx * bend * 0.8, y: flight.dy * 0.25 + ny * bend * 0.8 - 10 };
  let p2 = { x: flight.dx * 0.72 + nx * bend * 0.6, y: flight.dy * 0.68 + ny * bend * 0.6 - 6 };
  let rot0 = 0, rotPeak = spin * 0.5, tilt = 10, yaw = 0;
  let sc0 = 0.88, scPeak = 1.06, squash = 0.97;
  let op0 = flight.faceAtEnd ? 0.4 : 0.3;
  let bounce = 4, bounce2 = 1;

  if (flight.lift) {
    land = 0.83;
    const flyAt = Math.min(0.46, 0.2 + order * 0.045);
    // Lift straight up out of the hand, then sweep over to the pile in one motion.
    p1 = { x: 0, y: -34 - flyAt * 10 };
    p2 = { x: flight.dx * 0.62 + nx * bend * 0.55, y: flight.dy * 0.5 + ny * bend * 0.55 - 30 };
    rot0 = 0; rotPeak = spin * 0.55; tilt = 16;
    sc0 = 1; scPeak = 1.14; squash = 0.94;
    op0 = 1; bounce = 6; bounce2 = 1.5;
  } else if (kind === "lead") {
    land = 0.83;
    p1 = { x: flight.dx * 0.2 + nx * bend * 0.8, y: flight.dy * 0.12 + ny * bend * 0.8 - 40 };
    p2 = { x: flight.dx * 0.7 + nx * bend * 0.9, y: flight.dy * 0.55 + ny * bend * 0.9 - 40 };
    rot0 = 0; rotPeak = flight.rot * 0.4 - 22; tilt = 20; yaw = -10;
    sc0 = 1.02; scPeak = 1.24; squash = 0.89;
    op0 = 1; bounce = 10; bounce2 = 2;
  } else if (kind === "draw") {
    land = 0.83;
    p1 = { x: flight.dx * 0.2 + nx * bend * 0.5, y: flight.dy * 0.12 + ny * bend * 0.5 - 18 };
    p2 = { x: flight.dx * 0.66 + nx * bend * 0.6, y: flight.dy * 0.56 + ny * bend * 0.6 - 18 };
    rot0 = -9; rotPeak = -14; tilt = 10;
    sc0 = 0.88; scPeak = 1.12; squash = 0.985;
    op0 = 1; bounce = 9; bounce2 = 1;
  } else if (kind === "deal") {
    land = 0.88;
    ease = dealGlide;
    p1 = { x: flight.dx * 0.3 + nx * bend * 0.65, y: flight.dy * 0.26 + ny * bend * 0.65 - 10 };
    p2 = { x: flight.dx * 0.72 + nx * bend * 0.45, y: flight.dy * 0.68 + ny * bend * 0.45 - 5 };
    rot0 = -10; rotPeak = spin * 0.35; tilt = 12;
    sc0 = 0.85; scPeak = 1.04; squash = 0.995;
    op0 = 1; bounce = 4; bounce2 = 1;
  } else if (flight.slam || kind === "play" || kind === "opp") {
    land = 0.84;
    p1 = { x: flight.dx * 0.22 + nx * bend * 0.8, y: flight.dy * 0.14 + ny * bend * 0.8 - 18 };
    p2 = { x: flight.dx * 0.74 + nx * bend * 0.85, y: flight.dy * 0.62 + ny * bend * 0.85 - 18 };
    rot0 = flip ? 0 : -5; rotPeak = spin * 0.55; tilt = flip ? 14 : 19; yaw = flip ? 0 : 6;
    sc0 = 1.04; scPeak = 1.17; squash = 0.925;
    op0 = 1; bounce = 7; bounce2 = 1.5;
  }
  const p3 = { x: flight.dx, y: flight.dy };

  const pose = (u: number): Pose => {
    if (u <= land) {
      const p = u / land;
      const s = ease(p);
      const x = bez(p0.x, p1.x, p2.x, p3.x, s);
      const y = bez(p0.y, p1.y, p2.y, p3.y, s);
      const arc = Math.sin(Math.PI * s);
      const rot = rot0 + (flight.rot - rot0) * s + (rotPeak - (rot0 + (flight.rot - rot0) * 0.5)) * arc;
      // Squash builds only in the last stretch before touch-down.
      const sq = smooth((p - 0.8) / 0.2);
      const scale = sc0 + (scPeak - sc0) * arc * (1 - sq) + (squash - sc0) * sq;
      const rx = tilt * arc * (1 - sq);
      let ry = yaw * Math.sin(Math.PI * Math.min(1, s * 1.15)) * (1 - sq);
      let back = 1;
      if (flip) {
        // Turn edge-on at the midpoint, swap faces there, and turn back face-up.
        ry = 90 * Math.sin(Math.PI * smooth(p));
        back = p < 0.5 ? 1 : 0;
      } else if (kind === "draw") {
        ry = 80 * Math.sin(Math.PI * smooth(Math.min(1, p * 1.05))) * (1 - sq);
      }
      const opacity = op0 + (1 - op0) * smooth(p / 0.3);
      return { x, y, rot, rx, ry, scale, opacity, back };
    }
    // Settle: damped hop, then a smaller secondary settle, ending exactly at rest.
    const v = (u - land) / (1 - land);
    const hop = Math.sin(Math.PI * v) * Math.exp(-1.1 * v);
    const second = Math.sin(2 * Math.PI * v) * (1 - v) * (1 - v);
    const y = flight.dy - bounce * hop + bounce2 * second * 0.6;
    const scale = 1 + (squash - 1) * (1 - smooth(v / 0.45)) + 0.035 * hop - 0.008 * second;
    return { x: flight.dx, y, rot: flight.rot, rx: 0, ry: 0, scale, opacity: 1, back: 0 };
  };
  return { pose, flip };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function flightKeyframes(flight: Flight) {
  const { pose, flip } = flightPose(flight);
  const count = Math.max(48, Math.ceil((flight.duration / 1000) * SAMPLES_PER_SEC));
  const card: Keyframe[] = [];
  const back: Keyframe[] = [];
  const front: Keyframe[] = [];
  for (let i = 0; i <= count; i++) {
    const u = i / count;
    const q = pose(u);
    card.push({
      offset: u,
      transform: "translate3d(" + r2(flight.x + q.x) + "px, " + r2(flight.y + q.y) + "px, 0) rotate(" + r2(q.rot) + "deg) rotateX(" + r2(q.rx) + "deg) rotateY(" + r2(q.ry) + "deg) scale(" + r3(q.scale) + ")",
      opacity: r3(q.opacity),
    });
    if (flip) {
      back.push({ offset: u, opacity: q.back });
      front.push({ offset: u, opacity: 1 - q.back });
    }
  }
  return { card, back: flip ? back : null, front: flip ? front : null, samples: count + 1 };
}

type FlightHandle = {
  play: (flights: Flight[]) => void;
  clear: () => void;
  /** Build nodes, faces and keyframes for an upcoming flight (the deal) ahead of time. */
  prepare: (flights: Flight[]) => void;
  warmPool: (count: number) => void;
};

// Enough pooled flight nodes for a 4-player deal (4 x 7 cards) plus a discard-all.
const POOL = 32;
const flightSig = (flights: Flight[]) => flights.map((f) => [f.key, f.html, f.flipTo ?? "", f.x, f.y, f.dx, f.dy, f.rot, f.delay, f.duration, f.kind ?? "", f.lift ? 1 : 0, f.order ?? 0, f.slam ? 1 : 0, f.layer ?? "", f.holdStart ? 1 : 0, f.faceAtEnd ? 1 : 0].join(",")).join("|");

const FlightLayer = memo(forwardRef<FlightHandle>(function FlightLayer(_, handle) {
  const ref = useRef<HTMLDivElement>(null);
  const nodes = useRef<HTMLDivElement[]>([]);
  const anims = useRef<Animation[]>([]);
  const playing = useRef(false);
  const warmFrame = useRef(0);
  const flipTimers = useRef<number[]>([]);
  const prepared = useRef<{ sig: string; frames: (ReturnType<typeof flightKeyframes> | undefined)[]; anims: (Animation[] | undefined)[]; flights: Flight[] } | null>(null);
  const warmTimers = useRef<number[]>([]);
  const preparedAnims = useRef<Animation[][]>([]);

  const faceOf = (node: HTMLDivElement) => node.children[1] as HTMLDivElement;
  const backOf = (node: HTMLDivElement) => node.children[2] as HTMLDivElement;
  const imageFor = (html: string) => cardBitmap(html) ?? (html === backSvg() ? backUrl() : svgUrl(html));

  const ensure = (count: number) => {
    const root = ref.current;
    if (!root) return;
    const back = backSvg();
    while (nodes.current.length < Math.max(POOL, count)) {
      const node = document.createElement("div");
      node.className = "flight back";
      node.style.display = "block";
      node.style.visibility = "visible";
      node.style.opacity = "0";
      node.style.willChange = "transform, opacity";
      const shadow = document.createElement("i");
      shadow.className = "flightshadow";
      const face = document.createElement("div");
      face.className = "flightface";
      face.style.backgroundImage = `url("${imageFor(back)}")`;
      const backFace = document.createElement("div");
      backFace.className = "flightface flightback";
      backFace.style.backgroundImage = `url("${imageFor(back)}")`;
      backFace.style.opacity = "0";
      node.append(shadow, face, backFace);
      node.dataset.html = back;
      root.appendChild(node);
      nodes.current.push(node);
    }
  };

  const setFaceImage = (node: HTMLDivElement, html: string) => {
    if (node.dataset.html === html && node.dataset.bitmap === (cardBitmap(html) ? "1" : "0")) return;
    faceOf(node).style.backgroundImage = `url("${imageFor(html)}")`;
    node.dataset.html = html;
    node.dataset.bitmap = cardBitmap(html) ? "1" : "0";
    if (!cardBitmap(html)) prepareCardBitmap(html);
  };

  // Parked nodes stay visible-but-transparent so their compositor layers and card
  // bitmaps stay uploaded; showing them for a flight is then just a transform/opacity change.
  const park = (node: HTMLDivElement) => {
    node.style.display = "block";
    node.style.visibility = "visible";
    node.style.opacity = "0";
    node.style.willChange = "transform, opacity";
    node.style.transform = "translate3d(-240px, -240px, 0)";
  };

  const clear = () => {
    playing.current = false;
    for (const timer of flipTimers.current) window.clearTimeout(timer);
    flipTimers.current = [];
    for (const anim of anims.current) anim.cancel();
    anims.current = [];
    for (const node of nodes.current) park(node);
  };

  const play = (flights: Flight[]) => {
    ensure(flights.length);
    playing.current = true;
    if (warmFrame.current) {
      cancelAnimationFrame(warmFrame.current);
      warmFrame.current = 0;
    }
    for (const timer of warmTimers.current) window.clearTimeout(timer);
    warmTimers.current = [];
    for (const anim of anims.current) anim.cancel();
    anims.current = [];
    for (const timer of flipTimers.current) window.clearTimeout(timer);
    flipTimers.current = [];
    const ready = prepared.current && prepared.current.sig === flightSig(flights) ? prepared.current : null;
    prepared.current = null;
    // Paused animations built ahead of time are reused; drop any that belong to a stale plan.
    if (!ready) for (const list of preparedAnims.current) for (const anim of list) anim.cancel();
    preparedAnims.current = [];
    // Pass 1: prepare every node (image lookups, class/style writes) before any animation starts.
    const batch: { node: HTMLDivElement; flight: Flight; frames: ReturnType<typeof flightKeyframes> }[] = [];
    nodes.current.forEach((node, index) => {
      const flight = flights[index];
      if (!flight) {
        park(node);
        return;
      }
      node.style.display = "block";
      node.style.visibility = "visible";
      node.style.willChange = "transform, opacity";
      node.style.transform = `translate3d(${flight.x}px, ${flight.y}px, 0)`;
      node.style.opacity = "1";
      node.style.zIndex = flight.layer === undefined ? "" : String(flight.layer);
      node.classList.toggle("shadowed", flight.kind !== "deal");
      const backFace = backOf(node);
      if (flight.flipTo) {
        setFaceImage(node, flight.flipTo);
        if (backFace.dataset.bitmap !== "1" || !backFace.style.backgroundImage.includes("image/png")) {
          backFace.style.backgroundImage = `url("${imageFor(backSvg())}")`;
          backFace.dataset.bitmap = cardBitmap(backSvg()) ? "1" : "0";
        }
        backFace.style.opacity = "1";
        faceOf(node).style.opacity = "0";
        node.classList.add("flipping");
      } else {
        setFaceImage(node, flight.html);
        backFace.style.opacity = "0";
        faceOf(node).style.opacity = "1";
        node.classList.remove("flipping");
      }
      batch.push({ node, flight, frames: ready?.frames[index] ?? flightKeyframes(flight) });
    });
    // Pass 2: start the compositor animations.
    batch.forEach(({ node, flight, frames }, index) => {
      const pre = ready?.anims[index];
      if (pre) {
        for (const anim of pre) { anims.current.push(anim); anim.play(); }
      } else {
        const options: KeyframeAnimationOptions = { duration: flight.duration, delay: flight.delay, easing: "linear", fill: flight.holdStart ? "both" : "forwards" };
        anims.current.push(node.animate(frames.card, options));
        if (frames.back && frames.front) {
          anims.current.push(backOf(node).animate(frames.back, options));
          anims.current.push(faceOf(node).animate(frames.front, options));
        }
      }
      if (frames.back && frames.front) {
        const timer = window.setTimeout(() => { if (playing.current) playSfx("flip"); }, flight.delay + flight.duration * 0.42);
        flipTimers.current.push(timer);
      }
    });
  };

  // Pre-compute the dense keyframes for an upcoming flight, a few cards per idle slice,
  // so the frame that launches the deal only has to hand them to the compositor.
  const prepare = (flights: Flight[]) => {
    if (playing.current) return;
    const sig = flightSig(flights);
    if (prepared.current?.sig === sig) return;
    ensure(flights.length);
    for (const list of preparedAnims.current) for (const anim of list) anim.cancel();
    preparedAnims.current = [];
    const frames: (ReturnType<typeof flightKeyframes> | undefined)[] = [];
    const anims: (Animation[] | undefined)[] = [];
    prepared.current = { sig, frames, anims, flights };
    let index = 0;
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    const step = () => {
      if (prepared.current?.sig !== sig || playing.current) return;
      const end = Math.min(flights.length, index + 3);
      for (; index < end; index++) {
        const flight = flights[index];
        const node = nodes.current[index];
        const kf = flightKeyframes(flight);
        frames[index] = kf;
        if (!node) continue;
        // Build the compositor animations now and hold them paused; launching only calls play().
        const options: KeyframeAnimationOptions = { duration: flight.duration, delay: flight.delay, easing: "linear", fill: flight.holdStart ? "both" : "forwards" };
        const made = [node.animate(kf.card, options)];
        if (kf.back && kf.front) {
          made.push(backOf(node).animate(kf.back, options), faceOf(node).animate(kf.front, options));
        }
        for (const anim of made) anim.pause();
        anims[index] = made;
        preparedAnims.current.push(made);
      }
      if (index < flights.length) schedule();
    };
    const schedule = () => {
      if (idle) idle(step, { timeout: 120 });
      else window.setTimeout(step, 0);
    };
    schedule();
  };

  // Make sure every pooled node exists and has been painted once (layer + bitmap decoded)
  // before it is needed, spread over idle time.
  const warmPool = (count: number) => {
    ensure(count);
    const back = backSvg();
    nodes.current.forEach((node, index) => {
      if (node.dataset.warmed === "1") return;
      node.dataset.warmed = "1";
      const timer = window.setTimeout(() => {
        if (playing.current) { node.dataset.warmed = ""; return; }
        const face = faceOf(node);
        if (cardBitmap(back)) {
          face.style.backgroundImage = `url("${cardBitmap(back)}")`;
          node.dataset.html = back;
          node.dataset.bitmap = "1";
        }
        node.style.visibility = "visible";
        node.style.opacity = "0.01";
        const hide = window.setTimeout(() => {
          if (playing.current) return;
          node.style.opacity = "1";
          park(node);
        }, 90);
        warmTimers.current.push(hide);
      }, 40 + index * 30);
      warmTimers.current.push(timer);
    });
  };

  useImperativeHandle(handle, () => ({ play, clear, prepare, warmPool }), []);

  useLayoutEffect(() => {
    warmBackImage();
    prepareCardBitmap(backSvg());
    ensure(POOL);
    for (const node of nodes.current) {
      node.style.display = "block";
      node.style.visibility = "visible";
      node.style.willChange = "transform, opacity";
      node.style.transform = "translate3d(-240px, -240px, 0)";
    }
    let cancelled = false;
    const warmFace = cardSvg({ id: "warm-face", color: "red", rank: "5" });
    prepareCardBitmap(warmFace);
    if (nodes.current[0]) setFaceImage(nodes.current[0], warmFace);
    const refreshBitmaps = (tries: number) => {
      if (cancelled) return;
      const back = backSvg();
      const ready = Boolean(cardBitmap(back));
      if (ready && !playing.current) {
        for (const node of nodes.current) {
          const backFace = backOf(node);
          if (backFace.dataset.bitmap !== "1") {
            backFace.style.backgroundImage = `url("${cardBitmap(back)}")`;
            backFace.dataset.bitmap = "1";
          }
          if (node.dataset.html) setFaceImage(node, node.dataset.html);
        }
        return;
      }
      if (tries < 40) window.setTimeout(() => refreshBitmaps(tries + 1), 150);
    };
    window.setTimeout(() => refreshBitmaps(0), 150);
    warmFrame.current = requestAnimationFrame(() => {
      warmFrame.current = requestAnimationFrame(() => {
        warmFrame.current = 0;
        if (cancelled || playing.current) return;
        if (nodes.current[0]) setFaceImage(nodes.current[0], backSvg());
        for (const node of nodes.current) park(node);
      });
    });
    return () => {
      cancelled = true;
      if (warmFrame.current) cancelAnimationFrame(warmFrame.current);
      warmFrame.current = 0;
      clear();
    };
  }, []);

  return <div ref={ref} className="flightlayer" />;
}));

const THEMES = [
  { id: "wood", label: "Wood Table" },
  { id: "classic", label: "Classic Green" },
  { id: "midnight", label: "Midnight Casino" },
  { id: "sunset", label: "Sunset Beach" },
  { id: "holiday", label: "Cozy Holiday" },
  { id: "gamenight", label: "Game Night Felt" },
] as const;

const QUICK_REACTIONS = ["😀", "😂", "🔥", "😮", "👏", "🎉", "Nice!", "Uh oh!"];

const COLOR_HEX: Record<string, string> = { red: "#e10600", yellow: "#f5c400", green: "#1f9d32", blue: "#0057b8", wild: "#f5c400" };

function hashSpin(id: string, salt: number) {
  let n = salt;
  for (let i = 0; i < id.length; i++) n = (n * 33 + id.charCodeAt(i)) >>> 0;
  return n;
}

function CardFace({ card, back, className, style, hiddenTop }: { card?: Card; back?: boolean; className?: string; style?: CSSProperties; hiddenTop?: boolean }) {
  return <div className={`card ${className ?? ""}`} data-hidetop={hiddenTop ? "1" : undefined} style={style} dangerouslySetInnerHTML={{ __html: back || !card ? backSvg() : cardSvg(card) }} />;
}

function AvatarFace({ icon, name, color, size, eager }: { icon?: string | null; name: string; color: string; size: number; eager?: boolean }) {
  const src = isAvatarId(icon) ? avatarSrc(icon, size) : "";
  return (
    <div className={`avatar ${src ? "pic" : ""}`} style={{ width: size, height: size, background: src ? "#1a1a1a" : color, fontSize: Math.round(size * 0.48) }}>
      {src ? <img src={src} alt="" width={size} height={size} decoding="async" loading={eager ? "eager" : "lazy"} /> : name.slice(0, 1)}
    </div>
  );
}

function ModeArt({ kind }: { kind: "duo" | "multi" }) {
  const cards = kind === "duo"
    ? [
        { card: { id: "d1", color: "red" as const, rank: "5" as const }, left: 72, top: 13, rot: -16, w: 43 },
        { card: { id: "d2", color: "blue" as const, rank: "3" as const }, left: 116, top: 11, rot: 14, w: 43 },
      ]
    : [
        { card: { id: "m1", color: "yellow" as const, rank: "7" as const }, left: 48, top: 17, rot: -25, w: 40 },
        { card: { id: "m2", color: "green" as const, rank: "2" as const }, left: 87, top: 9, rot: -8, w: 42 },
        { card: { id: "m3", color: "red" as const, rank: "4" as const }, left: 124, top: 10, rot: 12, w: 42 },
        { card: { id: "m4", color: "blue" as const, rank: "9" as const }, left: 160, top: 19, rot: 27, w: 40 },
      ];
  return (
    <div className="modeart">
      {cards.map((item) => (
        <CardFace key={item.card.id} card={item.card} style={{ width: item.w, height: item.w * 1.45, left: item.left, top: item.top, transform: `rotate(${item.rot}deg)` }} />
      ))}
    </div>
  );
}

function boardMetrics(portrait: boolean) {
  if (portrait) {
    return { portrait: true, w: 390, h: 844, deckX: 28, deckY: 248, discardX: 163, discardY: 348, pileLeft: 128, pileTop: 332, pileCX: 195, pileCY: 398 };
  }
  return { portrait: false, w: 844, h: 390, deckX: 216, deckY: 157, discardX: 404, discardY: 140, pileLeft: 374, pileTop: 134, pileCX: 430, pileCY: 190 };
}

function handLayout(count: number, portrait = false) {
  const stageW = portrait ? 390 : 844;
  const stageH = portrait ? 844 : 390;
  const maxHand = portrait ? 366 : 796;
  const cardW = portrait
    ? (count > 16 ? 42 : count > 12 ? 48 : count > 9 ? 54 : count > 7 ? 60 : 70)
    : (count > 20 ? 48 : count > 16 ? 52 : count > 12 ? 58 : count > 9 ? 66 : count > 7 ? 74 : 80);
  const cardH = Math.round(cardW * 1.4);
  const room = count <= 1 ? 0 : (maxHand - cardW) / (count - 1);
  const want = cardW * (count <= 5 ? 0.84 : count <= 7 ? 0.76 : count <= 10 ? 0.58 : count <= 14 ? (portrait ? 0.44 : 0.62) : (portrait ? 0.34 : 0.62));
  const spread = count <= 1 ? 0 : Math.min(want, room);
  const handWidth = cardW + Math.max(0, count - 1) * spread;
  const handLeft = (stageW - handWidth) / 2;
  const naturalCurve = count > 14 ? 2.1 : count > 9 ? 1.6 : 1.15;
  const edge = Math.max(0, (count - 1) / 2);
  const curve = !portrait && edge > 0 ? Math.min(naturalCurve, 10 / (edge * edge * 0.16)) : naturalCurve;
  const drop = edge * edge * curve * 0.16;
  const baseTop = stageH - cardH - (portrait ? 128 : 12) - drop;
  return { cardW, cardH, spread, handLeft, handWidth, curve, baseTop, portrait };
}

function handSpot(layout: ReturnType<typeof handLayout>, index: number, count: number) {
  const offset = index - (count - 1) / 2;
  return {
    x: layout.handLeft + index * layout.spread,
    y: layout.baseTop + offset * offset * layout.curve * 0.16,
    rot: layout.portrait ? offset * (count > 10 ? 1.3 : 2.2) : Math.max(-7, Math.min(7, offset * (count > 10 ? 1.1 : 2.2))),
  };
}

function seatSpot(count: number, index: number, portrait = false) {
  if (portrait) {
    if (count === 1) return { left: 164, top: 44, fan: "top" as const };
    const span = Math.max(1, count - 1);
    return { left: 16 + index * ((390 - 32 - 62) / span), top: 44, fan: "top" as const };
  }
  if (count === 1) return { left: 326, top: 12, fan: "top" as const };
  const column = 828 / count;
  const center = 8 + column * (index + 0.5);
  const fanWidth = Math.min(132, column - 76);
  return { left: center - (46 + 12 + fanWidth) / 2, top: 12, fan: "top" as const };
}

function landscapeOpponentFan(count: number, index: number) {
  const spot = seatSpot(count, index, false);
  if (count === 1) return { left: 388, top: 15, width: 30, height: 43, step: 15 };
  const fanWidth = Math.min(132, 828 / count - 76);
  const width = count >= 4 ? 25 : 28;
  return { left: spot.left + 58, top: 15, width, height: Math.round(width * 1.43), step: (fanWidth - width) / 7 };
}
export function GameApp() {
  const [view, setView] = useState({ width: 844, height: 390, padX: 0, padY: 0 });
  const [player, setPlayer] = useState<Player | null>(null);
  const [authMode, setAuthMode] = useState<"signin" | "signup" | "forgot" | "email">("signin");
  const [showPassword, setShowPassword] = useState(false);
  const [screen, setScreen] = useState<"auth" | "lobby" | "rules" | "table">("auth");
  const [mode, setMode] = useState<"duo" | "multi">("multi");
  const [maxPlayers, setMaxPlayers] = useState(4);
  const [rules, setRules] = useState<Rules>(DEFAULT_RULES);
  const [theme, setTheme] = useState("wood");
  const [lobby, setLobby] = useState<Lobby | null>(null);
  const [table, setTable] = useState<TableView | null>(null);
  const [error, setError] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [shareNote, setShareNote] = useState("");
  const [audioOpen, setAudioOpen] = useState(false);
  const [audio, setAudio] = useState(audioSettings);
  const [menu, setMenu] = useState(false);
  const [emotes, setEmotes] = useState(false);
  const [lift, setLift] = useState<string | null>(null);
  const [chatBubbles, setChatBubbles] = useState<Record<string, { id: string; text: string }>>({});
  const [statsOpen, setStatsOpen] = useState(false);
  const [stats, setStats] = useState<PlayerStats>(() => loadStats(null));
  const lastEmoteAt = useRef(0);
  const shuffleSfxKey = useRef("");
  const [rival, setRival] = useState(0);
  const [chatText, setChatText] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [iconOpen, setIconOpen] = useState(false);
  const flightRef = useRef<FlightHandle>(null);
  const dealKick = useRef<(() => void) | null>(null);
  const [colorFlourish, setColorFlourish] = useState(false);
  const [dealing, setDealing] = useState(false);
  const [incoming, setIncoming] = useState<string[]>([]);
  const [hideDiscard, setHideDiscard] = useState(false);
  const [popup, setPopup] = useState("");
  const [unoBubble, setUnoBubble] = useState("");
  const [arrowSpin, setArrowSpin] = useState(false);
  const [skipStamp, setSkipStamp] = useState("");
  const [reshuffleFx, setReshuffleFx] = useState(false);
  const [speed, setSpeed] = useState<AnimSpeed>(animSpeed);
  const [flipStarter, setFlipStarter] = useState(false);
  const [pileGlow, setPileGlow] = useState(false);
  const [pileFlash, setPileFlash] = useState(false);
  const [pileBump, setPileBump] = useState(false);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [matchAlert, setMatchAlert] = useState(false);
  const alertedMatch = useRef("");
  const tickedSecond = useRef(-1);
  const idleAt = useRef(Date.now());
  const [introTick, setIntroTick] = useState(0);
  const seenEvents = useRef(0);
  const endedSfx = useRef("");
  const drag = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const dragFrame = useRef(0);
  const prevGame = useRef<PlayerView | null>(null);
  const dealtKey = useRef("");
  const dealRounds = useRef(1);
  const flightGen = useRef(0);
  // Landed flight clones stay parked on their targets until React has committed the
  // matching state, so the real cards are painted underneath before the clones go away.
  const heldClones = useRef(false);
  const resumeTried = useRef(false);
  const lastTurn = useRef("");
  const tablePoll = useRef({ stop: false, inflight: Promise.resolve() });
  const shellRef = useRef<HTMLDivElement>(null);
  const queuedTable = useRef<TableView | null>(null);
  const busyRef = useRef(false);
  const skipAnim = useRef(false);
  const optimistic = useRef<{ kind: "play" | "draw"; ids: string[]; seq: number } | null>(null);
  const fxRef = useRef<FxHandle | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hiddenRef = useRef<string[]>([]);
  const flyingRef = useRef(false);
  const handHandlers = useRef({
    onDown: (_card: Card, _event: ReactPointerEvent<HTMLDivElement>) => {},
    onMove: (_card: Card, _event: ReactPointerEvent<HTMLDivElement>) => {},
    onUp: (_card: Card, _event: ReactPointerEvent<HTMLDivElement>) => {},
    onCancel: (_card: Card, _clientX: number, _clientY: number) => {},
  });

  useEffect(() => {
    const fit = () => {
      const vv = window.visualViewport;
      const width = vv?.width ?? window.innerWidth;
      const height = vv?.height ?? window.innerHeight;
      const shell = shellRef.current;
      if (shell) {
        shell.style.top = `${vv?.offsetTop ?? 0}px`;
        shell.style.left = `${vv?.offsetLeft ?? 0}px`;
        shell.style.width = `${width}px`;
        shell.style.height = `${height}px`;
        shell.style.right = "auto";
        shell.style.bottom = "auto";
      }
      const style = shell ? getComputedStyle(shell) : null;
      const padX = style ? (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) : 0;
      const padY = style ? (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0) : 0;
      setView({ width, height, padX, padY });
      document.documentElement.style.setProperty("--app-height", `${height}px`);
    };
    fit();
    let frame = 0;
    const scheduleFit = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        fit();
      });
    };
    window.addEventListener("resize", scheduleFit);
    window.visualViewport?.addEventListener("resize", scheduleFit);
    window.visualViewport?.addEventListener("scroll", scheduleFit);
    setAudio(audioSettings());
    warmAudio();
    const unlock = () => { void loadAudio().then(() => { unlockAudio(); setAudio(audioSettings()); }); };
    window.addEventListener("pointerdown", unlock, { once: true });
    const onVis = () => syncAudioVisibility();
    document.addEventListener("visibilitychange", onVis);
    if ("serviceWorker" in navigator) navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
    const params = new URLSearchParams(window.location.search);
    if (params.get("table")) {
      setJoinCode(params.get("table")!.toUpperCase());
      setAuthMode("signup");
    }
    api("auth.status").then(async (data) => {
      if (!data.player) return;
      setPlayer(data.player);
      if (!data.player.email) {
        setAuthMode("email");
        setScreen("auth");
        return;
      }
      await enterAfterAuth(params.get("table")?.toUpperCase() || "");
    }).catch(() => undefined);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("resize", scheduleFit);
      window.visualViewport?.removeEventListener("resize", scheduleFit);
      window.visualViewport?.removeEventListener("scroll", scheduleFit);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    if (screen !== "lobby" || !player) return;
    let stop = false;
    const load = () => api("lobby").then((data) => { if (!stop) setLobby(data); }).catch(() => undefined);
    load();
    const id = window.setInterval(load, 2000);
    return () => { stop = true; window.clearInterval(id); };
  }, [screen, player]);

  useEffect(() => {
    if (!table?.code || screen !== "table") return;
    const gate = { stop: false, inflight: Promise.resolve() };
    tablePoll.current = gate;
    const code = table.code;
    const load = () => {
      gate.inflight = gate.inflight.catch(() => undefined).then(async () => {
        if (gate.stop) return;
        try {
          const data: TableView = await api("table.get", { code });
          if (gate.stop) return;
          setTable((cur) => {
            if (cur && sameTable(cur, data)) return cur;
            if (busyRef.current) {
              queuedTable.current = data;
              queueMicrotask(() => flushQueued());
              return cur;
            }
            return data;
          });
          const fresh = data.events.filter((event) => Number(event.id) > seenEvents.current);
          if (fresh.length) {
            seenEvents.current = Math.max(seenEvents.current, ...data.events.map((event) => Number(event.id)));
            for (const event of fresh) {
              if (event.kind === "emote" || event.kind === "chat") {
                const id = `${event.id}`;
                const sender = event.player_id;
                setChatBubbles((cur) => ({ ...cur, [sender]: { id, text: event.payload.text } }));
                playSfx("emote");
                window.setTimeout(() => {
                  setChatBubbles((cur) => {
                    if (cur[sender]?.id !== id) return cur;
                    const copy = { ...cur };
                    delete copy[sender];
                    return copy;
                  });
                }, 2200);
              }
            }
          }
        } catch (err) {
          if (gate.stop) return;
          if (err instanceof Error && /not at this table/i.test(err.message)) {
            setTable(null);
            setScreen("lobby");
          } else if (err instanceof Error && /sign in required/i.test(err.message)) {
            setTable(null);
            setPlayer(null);
            setScreen("auth");
          }
        }
      });
    };
    load();
    const id = window.setInterval(load, 1000);
    const onVis = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", load);
    return () => {
      gate.stop = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", load);
    };
  }, [table?.code, screen]);

  useEffect(() => {
    setStats(loadStats(player?.id));
  }, [player?.id]);

  const game = table?.game ?? null;
  const myTurn = !!game && game.turnPlayerId === player?.id;
  const shownTheme = screen === "table" ? theme : "classic";
  const wide = view.width >= 700;
  const background = shownTheme === "midnight"
    ? asset(`themes/midnight-casino-${wide ? 844 : 430}.webp`)
    : shownTheme === "sunset"
      ? asset(`themes/sunset-beach-${wide ? 844 : 430}.webp`)
      : shownTheme === "holiday"
        ? asset("themes/cozy-holiday.svg")
        : shownTheme === "gamenight"
          ? asset("themes/game-night-felt.svg")
          : shownTheme === "wood" ? asset("themes/wood-table.svg") : asset("themes/classic-green.svg");

  useEffect(() => {
    if (table?.theme) setTheme(table.theme);
  }, [table?.theme]);

  useEffect(() => {
    if (!game || !player) return;
    if (game.turnPlayerId === player.id && lastTurn.current !== `${game.seq}`) {
      lastTurn.current = `${game.seq}`;
      playSfx("turn");
    }
    if (game.phase === "ended" && endedSfx.current !== `${table?.code}:${game.seq}`) {
      endedSfx.current = `${table?.code}:${game.seq}`;
      const won = game.winnerIds.includes(player.id);
      playSfx(won ? "win" : "lose");
      if (won) vibrate("win");
      setStats(recordRoundEnd(player.id, `${table?.code ?? "local"}:${game.seq}`, won));
    }
  }, [game?.seq, game?.turnPlayerId, game?.phase, player, table?.code]);

  const opponents = useMemo(() => {
    if (!table || !player) return [];
    const mine = table.seats.find((s) => s.id === player.id)?.seat ?? 0;
    return table.seats.filter((s) => s.id !== player.id).sort((a, b) => ((a.seat - mine + 6) % 6) - ((b.seat - mine + 6) % 6));
  }, [table, player]);

  useEffect(() => {
    if (!game || !table || !player) {
      prevGame.current = game;
      return;
    }
    if (table.status !== "playing") dealtKey.current = "";
    const before = prevGame.current;
    prevGame.current = game;
    // Optimistic local plays already animated their flight, but table events
    // (wild burst, reverse spin, skip stamp, UNO bubble) still need to run.
    const quiet = skipAnim.current;
    if (quiet) skipAnim.current = false;
    const duration = motionMs(380);
    const intro = Boolean(game.readyAt && game.readyAt > Date.now());
    if (intro && table.status === "playing") {
      const sKey = `${table.code}:${game.readyAt}`;
      if (shuffleSfxKey.current !== sKey) {
        shuffleSfxKey.current = sKey;
        playSfx("shuffle");
      }
    }
    const sorted = sortHand(game.hand);
    const portrait = window.innerHeight > window.innerWidth;
    const board = boardMetrics(portrait);
    const layout = handLayout(sorted.length, portrait);
    const next: Flight[] = [];
    let deal = false;
    let drawnIds: string[] = [];
    let hideTop = false;
    if (table.status === "playing" && dealtKey.current !== table.code && sorted.length && !intro) {
      dealtKey.current = table.code;
      deal = true;
      const dealTargets: { key: string; x: number; y: number; rot: number; mine: boolean; index: number }[] = [];
      sorted.forEach((card, index) => {
        const spot = handSpot(layout, index, sorted.length);
        dealTargets.push({ key: "deal-" + card.id, x: spot.x, y: spot.y, rot: spot.rot, mine: true, index });
      });
      opponents.forEach((seat, seatIndex) => {
        const count = game.players.find((person) => person.id === seat.id)?.cardCount ?? 7;
        const spot = seatSpot(Math.max(1, opponents.length), seatIndex, portrait);
        const target = portrait ? { left: spot.left - 20, top: spot.top + 96 } : landscapeOpponentFan(Math.max(1, opponents.length), seatIndex);
        for (let index = 0; index < Math.min(count, 7); index += 1) {
          dealTargets.push({ key: "deal-" + seat.id + "-" + index, x: target.left, y: target.top, rot: (index - 3) * 3, mine: false, index });
        }
      });
      const rounds = Math.max(sorted.length, ...opponents.map((seat) => Math.min(game.players.find((person) => person.id === seat.id)?.cardCount ?? 7, 7)));
      const seatsAround = opponents.length + 1;
      dealTargets.forEach((target) => {
        const seatOrder = target.mine ? 0 : Math.max(0, opponents.findIndex((seat) => target.key.startsWith("deal-" + seat.id + "-"))) + 1;
        next.push({
          key: target.key,
          html: backSvg(),
          x: board.deckX,
          y: board.deckY,
          dx: target.x - board.deckX,
          dy: target.y - board.deckY,
          rot: target.rot,
          delay: motionMs(T.dealStep) * (target.index * seatsAround + seatOrder),
          duration: motionMs(T.deal),
          kind: "deal",
        });
      });
      dealRounds.current = rounds * seatsAround;
    } else if (before && before.seq !== game.seq) {
      const beforeIds = new Set(before.hand.map((card) => card.id));
      const gained = sorted.filter((card) => !beforeIds.has(card.id));
      const lost = before.hand.filter((card) => !game.hand.some((item) => item.id === card.id));
      const dump = game.lastDump && game.lastDump.cards ? game.lastDump : null;
      if (dump && (lost.length || before.players.find((person) => person.id === dump.playerId)?.cardCount !== game.players.find((person) => person.id === dump.playerId)?.cardCount)) {
        const mine = dump.playerId === player.id;
        const old = sortHand(before.hand);
        const oldLayout = handLayout(old.length, portrait);
        const lead = dump.lead;
        const seatIndex = Math.max(0, opponents.findIndex((seat) => seat.id === dump.playerId));
        const seat = seatSpot(Math.max(1, opponents.length), seatIndex, portrait);
        const origin = mine && lead
          ? handSpot(oldLayout, Math.max(0, old.findIndex((card) => card.id === lead.id)), old.length)
          : { x: seat.left, y: seat.top, rot: 0 };
        hideTop = true;
        dump.cards.forEach((card, order) => {
          const from = mine
            ? handSpot(oldLayout, Math.max(0, old.findIndex((item) => item.id === card.id)), old.length)
            : { x: seat.left + order * 6, y: seat.top, rot: 0 };
          next.push({
            key: `dump-${game.seq}-${card.id}`,
            html: cardSvg(card),
            x: from.x,
            y: from.y,
            dx: board.discardX - from.x + (order - (dump.cards.length - 1) / 2) * 10,
            dy: board.discardY - from.y,
            rot: (order - (dump.cards.length - 1) / 2) * 12,
            delay: motionMs(T.dumpStep) * order,
            layer: 23,
            duration: motionMs(T.dumpCard),
            slam: true,
            lift: true,
            order,
            faceAtEnd: true,
            kind: "dump",
          });
        });
        if (lead || !mine) {
          next.push({
            key: `dump-lead-${game.seq}`,
            html: cardSvg(lead),
            x: origin.x,
            y: origin.y,
            dx: board.discardX - origin.x,
            dy: board.discardY - origin.y,
            rot: 14,
            delay: dump.cards.length ? motionMs(T.dumpStep) * (dump.cards.length - 1) + motionMs(T.dumpCard) * 0.9 : 0,
            duration: dump.cards.length ? motionMs(T.lead) : motionMs(T.leadSolo),
            layer: 24,
            holdStart: true,
            slam: true,
            kind: "lead",
          });
        }
        const landed = dump.cards.length
          ? motionMs(T.dumpStep) * (dump.cards.length - 1) + motionMs(T.dumpCard) * 0.9 + motionMs(T.lead) * 0.86
          : motionMs(T.leadSolo) * 0.86;
        if (!quiet) {
          dump.cards.forEach((_, order) => {
            window.setTimeout(() => playSfx("cascade"), motionMs(T.dumpStep) * order + motionMs(T.dumpCard) * 0.72);
          });
        }
        window.setTimeout(() => {
          pileFx("flash", true);
          pileFx("bump", true);
          if (!quiet) { playSfx("dump"); vibrate("land"); }
          window.setTimeout(() => pileFx("flash", false), motionMs(260));
          window.setTimeout(() => pileFx("bump", false), motionMs(280));
        }, landed);
        window.setTimeout(() => setPileGlow(true), landed);
        window.setTimeout(() => setPileGlow(false), motionMs(2400));
      } else if (lost.length) {
        const played = lost.find((card) => card.id === game.discardTop?.id) ?? lost[lost.length - 1];
        const old = sortHand(before.hand);
        const oldLayout = handLayout(old.length, portrait);
        const index = Math.max(0, old.findIndex((card) => card.id === played.id));
        const from = handSpot(oldLayout, index, old.length);
        hideTop = true;
        next.push({
          key: `play-${game.seq}`,
          html: cardSvg(played),
          x: from.x,
          y: from.y,
          dx: board.discardX - from.x,
          dy: board.discardY - from.y,
          rot: 18,
          delay: 0,
          duration: motionMs(T.play),
          slam: true,
          kind: "play",
        });
        window.setTimeout(() => { burstAt(board.pileCX, board.pileCY); if (!quiet) { playSfx("slam"); vibrate("land"); } }, motionMs(T.play) * 0.84);
      } else if (before.discardTop?.id !== game.discardTop?.id && game.discardTop) {
        const seatIndex = Math.max(0, opponents.findIndex((seat) => seat.id === before.turnPlayerId));
        const spot = seatSpot(Math.max(1, opponents.length), seatIndex, portrait);
        hideTop = true;
        next.push({
          key: `opp-${game.seq}`,
          html: cardSvg(game.discardTop),
          flipTo: cardSvg(game.discardTop),
          x: spot.left,
          y: spot.top,
          dx: board.discardX - spot.left,
          dy: board.discardY - spot.top,
          rot: -16,
          delay: 0,
          duration: motionMs(T.opp),
          slam: true,
          kind: "opp",
        });
        window.setTimeout(() => { burstAt(board.pileCX, board.pileCY); if (!quiet) { playSfx("slam"); vibrate("land"); } }, motionMs(T.opp) * 0.84);
      }
      drawnIds = gained.map((card) => card.id);
      gained.forEach((card, order) => {
        const index = sorted.findIndex((item) => item.id === card.id);
        const spot = handSpot(layout, index, sorted.length);
        next.push({
          key: `draw-${game.seq}-${card.id}`,
          html: cardSvg(card),
          x: board.deckX,
          y: board.deckY,
          dx: spot.x - board.deckX,
          dy: spot.y - board.deckY,
          rot: spot.rot,
          delay: motionMs(T.drawStep) * order,
          duration: motionMs(T.draw),
          kind: "draw",
        });
      });
      for (const person of game.players) {
        if (person.id === player.id) continue;
        const earlier = before.players.find((item) => item.id === person.id);
        if (!earlier || person.cardCount <= earlier.cardCount) continue;
        const seatIndex = Math.max(0, opponents.findIndex((seat) => seat.id === person.id));
        const spot = seatSpot(Math.max(1, opponents.length), seatIndex, portrait);
        next.push({
          key: `oppdraw-${game.seq}-${person.id}`,
          html: backSvg(),
          x: board.deckX,
          y: board.deckY,
          dx: spot.left - board.deckX,
          dy: spot.top - board.deckY,
          rot: 8,
          delay: 0,
          duration: motionMs(T.oppDraw),
          kind: "deal",
        });
      }
      if (before.currentColor !== game.currentColor || (before.phase === "chooseColor" && game.phase !== "chooseColor")) {
        setColorFlourish(true);
        if (!quiet) playSfx("wild");
        window.setTimeout(() => setColorFlourish(false), motionMs(900));
      }
      if (game.direction !== before.direction) {
        setArrowSpin(true);
        if (!quiet) playSfx("reverse");
        window.setTimeout(() => setArrowSpin(false), motionMs(760));
      }
      if (game.pendingDraw > before.pendingDraw) {
        setPopup(`+${game.pendingDraw}`);
        if (!quiet) playSfx("plus");
        window.setTimeout(() => setPopup(""), motionMs(1400));
      } else if (/skip/i.test(game.lastEvent) && game.lastEvent !== before.lastEvent) {
        setPopup("Skip");
        if (!quiet) playSfx("skip");
        window.setTimeout(() => setPopup(""), motionMs(1200));
      } else if (/reverse/i.test(game.lastEvent) && game.lastEvent !== before.lastEvent) {
        setPopup("Reverse");
        window.setTimeout(() => setPopup(""), motionMs(1200));
      }
      const skipHappened = (/skip/i.test(game.lastEvent) && game.lastEvent !== before.lastEvent)
        || (game.direction !== before.direction && game.players.length === 2);
      if (skipHappened && game.phase !== "ended") {
        const order = game.players.map((person) => person.id);
        const actor = order.indexOf(before.turnPlayerId);
        if (actor >= 0 && order.length > 1) {
          const skipped = order[(actor + before.direction + order.length) % order.length];
          if (skipped !== game.turnPlayerId || order.length === 2) {
            setSkipStamp(skipped);
            window.setTimeout(() => setSkipStamp(""), motionMs(1100));
          }
        }
      }
      if (typeof game.drawCount === "number" && typeof before.drawCount === "number" && game.drawCount > before.drawCount && before.seq !== game.seq) {
        setReshuffleFx(true);
        window.setTimeout(() => setReshuffleFx(false), motionMs(800));
      }
      if (lost.length && !game.lastDump) { if (!quiet) playSfx("play"); }
      else if (!lost.length && before.discardTop?.id !== game.discardTop?.id && !game.lastDump) { if (!quiet) playSfx("play"); }
      if (gained.length) if (!quiet) playSfx("draw");
      for (const person of game.players) {
        const earlier = before.players.find((item) => item.id === person.id);
        if (person.cardCount === 1 && earlier && earlier.cardCount !== 1) {
          setUnoBubble(person.id);
          if (!quiet) playSfx("uno");
          vibrate("uno");
          window.setTimeout(() => setUnoBubble(""), 1800);
        }
        if (person.calledUno && earlier && !earlier.calledUno) {
          setUnoBubble(person.id);
          if (!quiet) playSfx("uno");
          vibrate("uno");
          window.setTimeout(() => setUnoBubble(""), 1800);
        }
      }
    }
    if (quiet) return;
    if (!next.length) return;
    beginFlights(next, deal, drawnIds, hideTop, duration, deal ? sorted.length : 1);
    if (deal) requestAnimationFrame(() => playSfx("deal"));
  }, [game?.seq, game?.readyAt, introTick, table?.code, table?.status, player, opponents]);

  async function enterAfterAuth(tableCode = joinCode) {
    if (tableCode) {
      try {
        await api("table.join", { code: tableCode });
        await openTable(tableCode);
        return;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not join that table");
        setScreen("lobby");
        return;
      }
    }
    const records = await api("lobby");
    setLobby(records);
    if (!resumeTried.current && records.activeCode && (records.activeStatus === "waiting" || records.activeStatus === "playing")) {
      resumeTried.current = true;
      await openTable(records.activeCode);
      return;
    }
    setScreen("lobby");
  }

  async function submitAuth(action: "signin" | "signup", form: FormData) {
    if (authBusy) return;
    setAuthBusy(true);
    setError("");
    try {
      await api(action === "signup" ? "auth.register" : "auth.login", {
        email: String(form.get("email") ?? "").trim(),
        password: String(form.get("password") ?? ""),
        displayName: String(form.get("displayName") ?? "").trim(),
      });
      const data = await api("auth.status");
      setPlayer(data.player);
      if (!data.player?.email) {
        setAuthMode("email");
        return;
      }
      await enterAfterAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setAuthBusy(false);
    }
  }

  async function submitEmail(form: FormData) {
    if (authBusy) return;
    setAuthBusy(true);
    setError("");
    try {
      await api("auth.setEmail", { email: String(form.get("email") ?? "").trim() });
      const data = await api("auth.status");
      setPlayer(data.player);
      await enterAfterAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save that email");
    } finally {
      setAuthBusy(false);
    }
  }

  async function saveAvatar(id: string) {
    if (!player) return;
    try {
      await api("auth.avatar", { avatar: id });
      setPlayer({ ...player, avatar: id });
      setTable((cur) => cur ? { ...cur, seats: cur.seats.map((seat) => seat.id === player.id ? { ...seat, avatar: id } : seat) } : cur);
      setIconOpen(false);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save that icon");
    }
  }

  async function submitPassword(form: FormData) {
    if (authBusy) return;
    setAuthBusy(true);
    setError("");
    try {
      await api("auth.changePassword", {
        currentPassword: String(form.get("currentPassword") ?? ""),
        newPassword: String(form.get("newPassword") ?? ""),
      });
      setPasswordOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change that password");
    } finally {
      setAuthBusy(false);
    }
  }

  async function shareTable() {
    if (!table) return;
    const url = pageUrl(`table=${table.code}`);
    const text = `Join my card table. Code ${table.code}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Family Card Table", text, url });
        setShareNote("Invite ready to send");
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setShareNote("Link copied");
    } catch {
      setShareNote(url);
    }
  }

  async function openTable(code: string) {
    const data = await api("table.get", { code });
    seenEvents.current = 0;
    setMenu(false);
    setEmotes(false);
    setTable(data);
    setScreen("table");
  }

  async function createTable() {
    setError("");
    try {
      const data = await api("table.create", { mode, maxPlayers, rules, theme });
      await openTable(data.code);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create table");
    }
  }

  async function joinTable(code = joinCode) {
    setError("");
    try {
      const data = await api("table.join", { code });
      await openTable(data.code);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join");
    }
  }

  function sameTable(cur: TableView, data: TableView) {
    return cur.code === data.code && cur.version === data.version && cur.events.at(-1)?.id === data.events.at(-1)?.id && cur.status === data.status && cur.seats.map((seat) => `${seat.id}:${seat.connected}`).join() === data.seats.map((seat) => `${seat.id}:${seat.connected}`).join() && cur.rematchVotes.join() === data.rematchVotes.join();
  }

  function markBusy(on: boolean, render = true) {
    busyRef.current = on;
    if (render) setBusy(on);
    document.querySelector("[data-testid=hand]")?.setAttribute("data-busy", on ? "1" : "0");
  }

  // Non-visual React state that belongs to a flight is applied after the flight has
  // settled, in idle time, so its render never lands on a moving card.
  const deferredSync = useRef<(() => void)[]>([]);
  const deferredHandle = useRef<{ idle?: number; timer?: number } | null>(null);
  function runDeferredSync() {
    const pending = deferredSync.current;
    deferredSync.current = [];
    if (deferredHandle.current) {
      const h = deferredHandle.current;
      const ric = (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
      if (h.idle !== undefined && ric) ric(h.idle);
      if (h.timer !== undefined) window.clearTimeout(h.timer);
      deferredHandle.current = null;
    }
    for (const fn of pending) fn();
  }
  function deferSync(fn: () => void, schedule = true) {
    deferredSync.current.push(fn);
    if (!schedule || deferredHandle.current) return;
    const run = () => { deferredHandle.current = null; runDeferredSync(); };
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    deferredHandle.current = ric ? { idle: ric(run, { timeout: 600 }) } : { timer: window.setTimeout(run, 120) };
  }

  // Visual landing without React: reveal the real cards underneath the flight clones by
  // writing the same inline opacity / classes React will commit later.
  function revealLanded(deal: boolean) {
    if (deal) {
      document.querySelectorAll<HTMLElement>("[data-testid=hand]").forEach((hand) => { hand.classList.remove("dealing"); delete hand.dataset.flightHide; });
      document.querySelectorAll<HTMLElement>("[data-testid=hand] .card").forEach((card) => { card.style.opacity = "1"; });
      document.querySelectorAll<HTMLElement>(".oppfan").forEach((fan) => { fan.classList.remove("dealing"); delete fan.dataset.flightHide; });
    }
    document.querySelectorAll<HTMLElement>("[data-testid=hand] .card").forEach((card) => {
      if (card.dataset.flightIncoming === "1") { card.style.opacity = "1"; delete card.dataset.flightIncoming; }
    });
    document.querySelectorAll<HTMLElement>(".discard .disc").forEach((disc) => {
      if (disc.dataset.flightHide === "1") { disc.style.opacity = disc.classList.contains("under") ? "0.95" : "1"; delete disc.dataset.flightHide; }
    });
  }
  // Landing for plays/draws: drop the animation-owned hide flags (React never wrote
  // them during the flight, so its inline opacity is the resting value) without any
  // other DOM writes; the landed clones stay on top until the deferred commit.
  function releaseFlightHides() {
    document.querySelectorAll<HTMLElement>("[data-testid=hand] .card[data-flight-incoming]").forEach((card) => {
      delete card.dataset.flightIncoming;
      // React did not hide this card itself, so put back the inline opacity we overwrote.
      if (card.dataset.incoming !== "1") card.style.opacity = "1";
    });
    document.querySelectorAll<HTMLElement>(".discard .disc[data-flight-hide]").forEach((disc) => {
      delete disc.dataset.flightHide;
      if (disc.dataset.hidetop !== "1") disc.style.opacity = disc.classList.contains("under") ? "0.95" : "1";
    });
  }

  function hideForFlight(deal: boolean, drawnIds: string[], hideTop: boolean) {
    if (deal) {
      document.querySelectorAll<HTMLElement>("[data-testid=hand]").forEach((hand) => { hand.classList.add("dealing"); hand.dataset.flightHide = "1"; });
      document.querySelectorAll<HTMLElement>(".oppfan").forEach((fan) => { fan.classList.add("dealing"); fan.dataset.flightHide = "1"; });
    }
    if (drawnIds.length) {
      for (const id of drawnIds) {
        const card = document.querySelector<HTMLElement>(`[data-testid=hand] [data-card-id="${CSS.escape(id)}"]`);
        if (card) { card.style.opacity = "0"; card.dataset.flightIncoming = "1"; }
      }
    }
    if (hideTop) {
      document.querySelectorAll<HTMLElement>(".discard .disc").forEach((disc) => { disc.style.opacity = "0"; disc.dataset.flightHide = "1"; });
    }
  }

  function flushQueued() {
    if (flyingRef.current) return;
    runDeferredSync();
    if (optimistic.current && !queuedTable.current) return;
    const next = queuedTable.current;
    queuedTable.current = null;
    skipAnim.current = Boolean(optimistic.current);
    optimistic.current = null;
    hiddenRef.current = [];
    setHiddenIds([]);
    markBusy(false);
    if (next) setTable((cur) => (cur && sameTable(cur, next) ? cur : next));
  }

  function beginFlights(next: Flight[], deal: boolean, drawnIds: string[], hideTop: boolean, duration: number, count: number) {
    runDeferredSync();
    heldClones.current = false;
    flightRef.current?.play(next);
    // Visual changes now, straight to the DOM; the matching React state follows once settled.
    hideForFlight(deal, drawnIds, hideTop);
    markBusy(true, false);
    flyingRef.current = true;
    deferSync(() => {
      setDealing(deal);
      setIncoming((cur) => (cur.length === 0 && drawnIds.length === 0 ? cur : drawnIds));
      setHideDiscard(hideTop);
      setBusy(true);
    }, false);
    const gen = flightGen.current + 1;
    flightGen.current = gen;
    const dumpTail = next.reduce((longest, flight) =>
      flight.key.startsWith("dump-") || flight.key.startsWith("opt-dump-")
        ? Math.max(longest, flight.delay + flight.duration)
        : longest, 0);
    const flightEnd = next.reduce((longest, flight) => Math.max(longest, flight.delay + flight.duration), 0);
    const settle = Math.max(duration, dumpTail, flightEnd) + 40;
    // Cards have visually landed before their small settle bounce ends; free input and
    // queued online updates there so longer, weightier motion never makes turns feel laggy.
    const landed = next.reduce((longest, flight) => {
      const frac = flight.lift || flight.kind === "lead" ? 0.83 : 0.84;
      return Math.max(longest, flight.delay + flight.duration * frac);
    }, 0);
    const unlock = deal ? settle : Math.min(settle, landed + 30);
    const started = performance.now();
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      // Deal: the dealt cards must show under the clones. Plays/draws: the landed clones
      // already show the final card, so leave the DOM alone until the deferred commit.
      if (deal) revealLanded(true);
      else releaseFlightHides();
      flyingRef.current = false;
      // Input is free from here (busyRef); the React bookkeeping waits for idle time.
      busyRef.current = false;
      document.querySelector("[data-testid=hand]")?.setAttribute("data-busy", "0");
      deferSync(() => {
        setIncoming([]);
        setHideDiscard(false);
        flushQueued();
      });
    };
    const wait = (now: number) => {
      if (flightGen.current !== gen) return;
      const elapsed = now - started;
      if (!deal && elapsed >= unlock) release();
      if (elapsed < settle) {
        requestAnimationFrame(wait);
        return;
      }
      release();
      deferSync(() => setDealing(false));
      // Everything is at rest now: commit the queued React bookkeeping in idle time,
      // then drop the (stationary) flight clones once that commit has painted.
      heldClones.current = true;
      deferSync(() => undefined);
      const holdGen = flightGen.current;
      window.setTimeout(() => {
        if (heldClones.current && flightGen.current === holdGen && !flyingRef.current) {
          runDeferredSync();
          heldClones.current = false;
          requestAnimationFrame(() => { if (!flyingRef.current) flightRef.current?.clear(); });
        }
      }, 900);
    };
    requestAnimationFrame(wait);
  }

  function buildDealFlights(): { next: Flight[]; rounds: number; sorted: Card[] } | null {
    if (!game || !table || !player) return null;
    const sorted = sortHand(game.hand);
      if (!sorted.length) return null;
      const portraitNow = window.innerHeight > window.innerWidth;
      const boardNow = boardMetrics(portraitNow);
      const layoutNow = handLayout(sorted.length, portraitNow);
      const next: Flight[] = [];
      const dealTargets: { key: string; x: number; y: number; rot: number; seatOrder: number; index: number }[] = [];
      sorted.forEach((card, index) => {
        const spot = handSpot(layoutNow, index, sorted.length);
        dealTargets.push({ key: "deal-" + card.id, x: spot.x, y: spot.y, rot: spot.rot, seatOrder: 0, index });
      });
      opponents.forEach((seat, seatIndex) => {
        const count = game.players.find((person) => person.id === seat.id)?.cardCount ?? 7;
        const spot = seatSpot(Math.max(1, opponents.length), seatIndex, portraitNow);
        const target = portraitNow ? { left: spot.left - 20, top: spot.top + 96 } : landscapeOpponentFan(Math.max(1, opponents.length), seatIndex);
        for (let index = 0; index < Math.min(count, 7); index += 1) {
          dealTargets.push({ key: "deal-" + seat.id + "-" + index, x: target.left, y: target.top, rot: (index - 3) * 3, seatOrder: seatIndex + 1, index });
        }
      });
      const rounds = Math.max(sorted.length, ...opponents.map((seat) => Math.min(game.players.find((person) => person.id === seat.id)?.cardCount ?? 7, 7)));
      const seatsAround = opponents.length + 1;
      dealTargets.forEach((target) => {
        next.push({
          key: target.key,
          html: backSvg(),
          x: boardNow.deckX,
          y: boardNow.deckY,
          dx: target.x - boardNow.deckX,
          dy: target.y - boardNow.deckY,
          rot: target.rot,
          delay: motionMs(T.dealStep) * (target.index * seatsAround + target.seatOrder),
          duration: motionMs(T.deal),
          kind: "deal",
        });
      });
    return { next, rounds: rounds * seatsAround, sorted };
  }

  function launchDeal() {
    if (!game || !table || !player) return;
    if (table.status !== "playing" || dealtKey.current === table.code) return;
    if (game.readyAt && game.readyAt > Date.now()) return;
    const built = buildDealFlights();
    if (!built || !built.sorted.length) return;
    dealtKey.current = table.code;
    dealRounds.current = built.rounds;
    beginFlights(built.next, true, [], false, motionMs(380), built.sorted.length);
    requestAnimationFrame(() => playSfx("deal"));
  }
  dealKick.current = launchDeal;

  async function tableAction(body: Record<string, unknown>) {
    if (!table) return false;
    try {
      const data = await api("table.action", { code: table.code, ...body });
      if (data.code) {
        if (Array.isArray(data.events)) {
          const fresh = data.events.filter((event: { id: string }) => Number(event.id) > seenEvents.current);
          if (fresh.length) {
            seenEvents.current = Math.max(seenEvents.current, ...data.events.map((event: { id: string }) => Number(event.id)));
            for (const event of fresh) {
              if (event.kind === "emote" || event.kind === "chat") {
                const id = `${event.id}`;
                const sender = event.player_id;
                setChatBubbles((cur) => ({ ...cur, [sender]: { id, text: event.payload.text } }));
                playSfx("emote");
                window.setTimeout(() => {
                  setChatBubbles((cur) => {
                    if (cur[sender]?.id !== id) return cur;
                    const copy = { ...cur };
                    delete copy[sender];
                    return copy;
                  });
                }, 2200);
              }
            }
          }
        }
        if (busyRef.current || optimistic.current) {
          queuedTable.current = data;
          flushQueued();
        } else setTable(data);
      }
      setError("");
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Move failed");
      return false;
    }
  }

  async function leaveTable() {
    if (!table) return;
    const code = table.code;
    const gate = tablePoll.current;
    gate.stop = true;
    await gate.inflight.catch(() => undefined);
    try {
      await api("table.action", { code, action: "leave" });
      setError("");
      setMenu(false);
      setTable(null);
      setScreen("lobby");
    } catch (err) {
      gate.stop = false;
      setError(err instanceof Error ? err.message : "Could not leave");
    }
  }

  // Pile bump/flash are visual only: toggle them straight on the DOM at landing so no
  // React render lands while the card is settling; React state catches up in idle time.
  function pileFx(name: "bump" | "flash", on: boolean) {
    const pile = document.querySelector<HTMLElement>(".discard");
    if (pile) {
      if (on) pile.dataset[name] = "1";
      else delete pile.dataset[name];
    }
    deferSync(() => (name === "bump" ? setPileBump(on) : setPileFlash(on)), false);
  }

  function burstAt(x: number, y: number) {
    fxRef.current?.burst(x, y);
    pileFx("bump", true);
    window.setTimeout(() => pileFx("bump", false), motionMs(280));
  }

  function playGroup(card: Card) {
    if (!game) return [card.id];
    const group = game.phase === "drawn"
      ? [card.id]
      : game.rules.identical
        ? game.hand.filter((item) => item.color === card.color && item.rank === card.rank).map((item) => item.id)
        : game.rules.sameNumber && card.color !== "wild"
          ? game.hand.filter((item) => item.rank === card.rank && item.color !== "wild").map((item) => item.id)
          : [card.id];
    return group.includes(card.id) ? [card.id, ...group.filter((id) => id !== card.id)] : [card.id];
  }

  function launchLocalPlay(card: Card, cardIds: string[]) {
    if (!game || !player) return;
    const portraitNow = window.innerHeight > window.innerWidth;
    const boardNow = boardMetrics(portraitNow);
    const shown = sortHand(game.hand.filter((item) => !hiddenRef.current.includes(item.id)));
    const oldLayout = handLayout(shown.length, portraitNow);
    const lead = game.hand.find((item) => item.id === card.id) ?? card;
    const dump = lead.rank === "discardAll" && lead.color !== "wild" && game.rules.discardAll !== false;
    const dumped = dump ? shown.filter((item) => item.color === lead.color && item.id !== lead.id) : [];
    const hide = dump ? [lead.id, ...dumped.map((item) => item.id)] : cardIds;
    hiddenRef.current = hide;
    setHiddenIds(hide);
    const next: Flight[] = [];
    const index = Math.max(0, shown.findIndex((item) => item.id === lead.id));
    const from = handSpot(oldLayout, index, shown.length);
    if (dump) {
      dumped.forEach((item, order) => {
        const spot = handSpot(oldLayout, Math.max(0, shown.findIndex((cardItem) => cardItem.id === item.id)), shown.length);
        next.push({
          key: `opt-dump-${item.id}`,
          html: cardSvg(item),
          x: spot.x,
          y: spot.y,
          dx: boardNow.discardX - spot.x + (order - (dumped.length - 1) / 2) * 10,
          dy: boardNow.discardY - spot.y,
          rot: (order - (dumped.length - 1) / 2) * 12,
          delay: motionMs(T.dumpStep) * order,
          layer: 23,
          duration: motionMs(T.dumpCard),
          slam: true,
          lift: true,
          order,
          faceAtEnd: true,
          kind: "dump",
        });
      });
      next.push({
        key: `opt-dump-lead-${lead.id}`,
        html: cardSvg(lead),
        x: from.x,
        y: from.y,
        dx: boardNow.discardX - from.x,
        dy: boardNow.discardY - from.y,
        rot: 14,
        delay: dumped.length ? motionMs(T.dumpStep) * (dumped.length - 1) + motionMs(T.dumpCard) * 0.9 : 0,
        duration: dumped.length ? motionMs(T.lead) : motionMs(T.leadSolo),
        layer: 24,
        holdStart: true,
        slam: true,
        kind: "lead",
      });
      const landed = dumped.length
        ? motionMs(T.dumpStep) * (dumped.length - 1) + motionMs(T.dumpCard) * 0.9 + motionMs(T.lead) * 0.86
        : motionMs(T.leadSolo) * 0.86;
      dumped.forEach((_, order) => {
        window.setTimeout(() => playSfx("cascade"), motionMs(T.dumpStep) * order + motionMs(T.dumpCard) * 0.72);
      });
      window.setTimeout(() => {
        pileFx("flash", true);
        pileFx("bump", true);
        playSfx("dump");
        vibrate("land");
        window.setTimeout(() => pileFx("flash", false), motionMs(260));
        window.setTimeout(() => pileFx("bump", false), motionMs(280));
      }, landed);
      window.setTimeout(() => setPileGlow(true), landed);
      window.setTimeout(() => setPileGlow(false), motionMs(2400));
    } else {
      next.push({
        key: `opt-play-${lead.id}`,
        html: cardSvg(lead),
        x: from.x,
        y: from.y,
        dx: boardNow.discardX - from.x,
        dy: boardNow.discardY - from.y,
        rot: 18,
        delay: 0,
        duration: motionMs(T.play),
        slam: true,
        kind: "play",
      });
      window.setTimeout(() => {
        burstAt(boardNow.pileCX, boardNow.pileCY);
        playSfx("slam");
        vibrate("land");
      }, motionMs(T.play) * 0.84);
    }
    if (lead.color !== "wild") setStats(recordColorPlay(player.id, lead.color));
    optimistic.current = { kind: "play", ids: hide, seq: game.seq };
    beginFlights(next, false, [], true, dump ? motionMs(T.dumpCard) : motionMs(T.play), dump ? dumped.length : 1);
  }

  function playCard(card: Card) {
    if (!game || busyRef.current) return;
    const jumping = game.rules.jumpIn && game.turnPlayerId !== player?.id && game.playableIds.includes(card.id);
    if (jumping) {
      playSfx("play");
      launchLocalPlay(card, [card.id]);
      void tableAction({ action: "play", move: { type: "jumpIn", cardId: card.id } }).then((ok) => {
        if (!ok) rollbackOptimistic();
      });
      return;
    }
    if (!game.playableIds.includes(card.id)) {
      setLift(card.id);
      window.setTimeout(() => setLift((cur) => (cur === card.id ? null : cur)), 280);
      return;
    }
    const cardIds = playGroup(card);
    playSfx("play");
    launchLocalPlay(card, cardIds);
    void tableAction({ action: "play", move: { type: "play", cardIds } }).then((ok) => {
      if (!ok) rollbackOptimistic();
    });
  }

  function rollbackOptimistic() {
    optimistic.current = null;
    hiddenRef.current = [];
    setHiddenIds([]);
    flightRef.current?.clear();
    setHideDiscard(false);
    setIncoming([]);
    flyingRef.current = false;
    markBusy(false);
    flushQueued();
  }

  function launchLocalDraw() {
    if (!game) return;
    const portraitNow = window.innerHeight > window.innerWidth;
    const boardNow = boardMetrics(portraitNow);
    const shown = sortHand(game.hand.filter((item) => !hiddenRef.current.includes(item.id)));
    const layoutNow = handLayout(shown.length + 1, portraitNow);
    const spot = handSpot(layoutNow, shown.length, shown.length + 1);
    optimistic.current = { kind: "draw", ids: [], seq: game.seq };
    beginFlights([{
      key: `opt-draw-${game.seq}`,
      html: backSvg(),
      x: boardNow.deckX,
      y: boardNow.deckY,
      dx: spot.x - boardNow.deckX,
      dy: spot.y - boardNow.deckY,
      rot: spot.rot,
      delay: 0,
      duration: motionMs(T.draw),
      kind: "draw",
    }], false, [], false, motionMs(T.draw), 1);
  }

  function overPile(clientX: number, clientY: number) {
    const pile = document.querySelector(".discard")?.getBoundingClientRect();
    if (!pile) return false;
    const pad = 28;
    return clientX >= pile.left - pad && clientX <= pile.right + pad && clientY >= pile.top - pad && clientY <= pile.bottom + pad;
  }

  function finishCardGesture(card: Card, clientX: number, clientY: number) {
    const start = drag.current;
    drag.current = null;
    setLift(null);
    const node = document.querySelector(`[data-card-id="${card.id}"]`);
    if (node instanceof HTMLElement) {
      node.classList.remove("dragging");
      node.style.willChange = "auto";
      node.style.transition = "";
    }
    if (!start || start.id !== card.id) return;
    const travel = Math.hypot(clientX - start.x, clientY - start.y);
    if (travel <= 14 || overPile(clientX, clientY)) playCard(card);
  }

  function onCardPointerDown(card: Card, event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Safari can reject capture */ }
    drag.current = { id: card.id, x: event.clientX, y: event.clientY, moved: false };
    idleAt.current = Date.now();
    setLift(card.id);
  }

  function onCardPointerMove(card: Card, event: ReactPointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== card.id) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.hypot(dx, dy) > 8) start.moved = true;
    if (!start.moved) return;
    const stage = document.querySelector(".stage");
    const box = stage?.getBoundingClientRect();
    const scaleNow = stage && box && stage instanceof HTMLElement && stage.offsetWidth ? box.width / stage.offsetWidth : 1;
    const node = event.currentTarget;
    node.classList.add("dragging");
    node.style.willChange = "transform";
    node.style.transition = "none";
    const x = Number(node.dataset.x || 0) + dx / scaleNow;
    const y = Number(node.dataset.y || 0) + dy / scaleNow;
    if (dragFrame.current) cancelAnimationFrame(dragFrame.current);
    dragFrame.current = requestAnimationFrame(() => {
      dragFrame.current = 0;
      node.style.transform = `translate(${x}px, ${y}px) rotate(0deg) scale(1.08)`;
    });
  }

  function onCardPointerUp(card: Card, event: ReactPointerEvent<HTMLDivElement>) {
    finishCardGesture(card, event.clientX, event.clientY);
  }
  handHandlers.current = { onDown: onCardPointerDown, onMove: onCardPointerMove, onUp: onCardPointerUp, onCancel: finishCardGesture };

  const turnLimit = game ? (game.rules.turnSeconds || (game.rules.fastTimer ? 5 : 0)) * 1000 : 0;

  useEffect(() => {
    if (!game?.readyAt) return;
    const wait = Math.max(0, game.readyAt - Date.now());
    const id = window.setTimeout(() => {
      // Commit the countdown-end render now, so the deal launch frame starts from clean layout.
      flushSync(() => {
        setIntroTick((value) => value + 1);
        setFlipStarter(true);
      });
      // The starter flip ends on its own; drop the class straight from the DOM so no
      // React render lands in the middle of the deal.
      window.setTimeout(() => {
        document.querySelector(".discard.flipin")?.classList.remove("flipin");
        deferSync(() => setFlipStarter(false));
        window.setTimeout(() => { if (!flyingRef.current) runDeferredSync(); }, 6000);
      }, motionMs(420));
      // Let the countdown-end render commit and paint first, then launch the deal on its own frame.
      requestAnimationFrame(() => () => dealKick.current?.());
    }, wait + 30);
    return () => window.clearTimeout(id);
  }, [game?.readyAt]);
  useLayoutEffect(() => {
    if (!heldClones.current || flyingRef.current || deferredSync.current.length) return;
    heldClones.current = false;
    requestAnimationFrame(() => {
      if (!flyingRef.current && !heldClones.current) flightRef.current?.clear();
    });
  });
  const counting = Boolean(game?.readyAt && game.readyAt > Date.now());
  // During the countdown, build the deal's flight nodes and keyframes ahead of time.
  useEffect(() => {
    if (!counting || screen !== "table") return;
    const id = window.setTimeout(() => {
      flightRef.current?.warmPool(POOL);
      const built = buildDealFlights();
      if (built && built.next.length) flightRef.current?.prepare(built.next);
    }, 250);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counting, screen, game?.seq]);
  const openingDeal = Boolean(game && table?.status === "playing" && (counting || dealtKey.current !== table.code));
  useLayoutEffect(() => {
    const hand = document.querySelector("[data-testid=hand]");
    if (!hand) return;
    hand.setAttribute("data-ready", counting ? "0" : "1");
    hand.setAttribute("data-busy", busy || flyingRef.current ? "1" : "0");
  }, [counting, busy, dealing, screen]);
  const hand = useMemo(() => sortHand((game?.hand ?? []).filter((card) => !hiddenIds.includes(card.id))), [game?.hand, hiddenIds]);
  useEffect(() => {
    if (hand.length) { warmCardImages(hand); warmCardBitmaps(hand); }
  }, [hand]);
  useEffect(() => {
    if (!table) return;
    preloadAvatars(table.seats.map((seat) => seat.avatar), 62);
    if (player?.avatar) decodeAvatar(player.avatar, 62);
  }, [table, player?.avatar]);
  const portrait = view.height > view.width && screen === "table" && Boolean(game);
  const board = boardMetrics(portrait);
  const scale = Math.min(Math.max(0, view.width - view.padX) / board.w, Math.max(0, view.height - view.padY) / board.h);
  const layout = handLayout(hand.length, portrait);
  const { cardW, cardH } = layout;
  const aim = (() => {
    if (!game || !player || !table) return 0;
    if (game.turnPlayerId === player.id) return 90;
    const index = opponents.findIndex((seat) => seat.id === game.turnPlayerId);
    const spot = seatSpot(Math.max(1, opponents.length), Math.max(0, index), portrait);
    return Math.atan2(spot.top + 30 - board.pileCY, spot.left + 30 - board.pileCX) * 180 / Math.PI;
  })();
  const rivalRow = lobby?.opponents[Math.min(rival, Math.max(0, (lobby?.opponents.length ?? 1) - 1))];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || screen !== "table") {
      fxRef.current?.stop();
      fxRef.current = null;
      return;
    }
    if (!fxRef.current) fxRef.current = createFx(canvas);
    fxRef.current.resize(board.w, board.h);
    fxRef.current.warm();
  }, [screen, board.w, board.h]);

  useEffect(() => () => {
    fxRef.current?.stop();
    fxRef.current = null;
  }, []);

  function refreshAudio() {
    setAudio(audioSettings());
  }

  return (
    <>
      <div className="shell" ref={shellRef}>
        <div className="stage-slot" style={{ width: board.w * scale, height: board.h * scale }}>
        <div className={`stage theme-${shownTheme}${portrait ? " portrait" : ""}${screen === "table" && table && player && game ? " table-play" : ""}`} style={{ transform: `scale(${scale})`, width: board.w, height: board.h }} data-screen={screen} onPointerDown={() => { idleAt.current = Date.now(); }}>
          <picture>
            {shownTheme === "midnight" || shownTheme === "sunset" ? <source type="image/avif" srcSet={asset(`themes/${shownTheme === "midnight" ? "midnight-casino" : "sunset-beach"}-${wide ? 844 : 430}.avif`)} /> : null}
            <img className="bg" src={background} alt="" width={board.w} height={board.h} />
          </picture>
          {(screen === "lobby" || screen === "rules" || screen === "auth") && <div className="dim" />}
          {screen === "table" && <canvas ref={canvasRef} className="fx" />}
          {screen === "table" && <FlightLayer ref={flightRef} />}

          {screen === "auth" && (
            <section className="panel authcard">
              <h1 className="outline">{authMode === "signup" ? "Create account" : authMode === "forgot" ? "Forgot password?" : authMode === "email" ? "Add your email" : "Sign in"}</h1>
              <p>{authMode === "forgot"
                ? "This table cannot email a reset link."
                : authMode === "email"
                  ? "Your older account needs an email for next time."
                  : joinCode
                    ? `Sign in or create an account to join table ${joinCode}.`
                    : "Use your email and password. You will stay signed in on this phone."}</p>
              {authMode === "forgot" ? (
                <>
                  <p className="authnote">Ask Steven to help you get back in. A table host cannot reset someone else’s password.</p>
                  <button className="btn yellow" onClick={() => { setAuthMode("signin"); setError(""); }}>Back to sign in</button>
                </>
              ) : authMode === "email" ? (
                <form onSubmit={(e) => { e.preventDefault(); submitEmail(new FormData(e.currentTarget)); }}>
                  <label className="field"><span>Email</span><input name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="off" autoCorrect="off" spellCheck={false} data-testid="email" /></label>
                  <div className="err">{error}</div>
                  <button className="btn yellow" data-testid="auth-submit" disabled={authBusy}>Save email</button>
                </form>
              ) : (
                <form onSubmit={(e) => { e.preventDefault(); submitAuth(authMode === "signup" ? "signup" : "signin", new FormData(e.currentTarget)); }}>
                  {authMode === "signup" && <label className="field"><span>Display name</span><input name="displayName" autoComplete="nickname" autoCapitalize="words" data-testid="display-name" /></label>}
                  <label className="field"><span>{authMode === "signin" ? "Email or username" : "Email"}</span><input name="email" type={authMode === "signup" ? "email" : "text"} inputMode="email" autoComplete={authMode === "signup" ? "email" : "username"} autoCapitalize="off" autoCorrect="off" spellCheck={false} data-testid="email" placeholder={authMode === "signin" ? "Email or username" : "you@example.com"} /></label>
                  <label className="field"><span>Password</span>
                    <div className="passrow">
                      <input name="password" type={showPassword ? "text" : "password"} autoComplete={authMode === "signup" ? "new-password" : "current-password"} autoCapitalize="off" autoCorrect="off" spellCheck={false} data-testid="password" />
                      <button type="button" className="showpass" data-testid="show-password" onClick={() => setShowPassword((value) => !value)}>{showPassword ? "Hide" : "Show"}</button>
                    </div>
                  </label>
                  <div className="err">{error}</div>
                  <button className="btn yellow" data-testid="auth-submit" disabled={authBusy}>{authMode === "signup" ? "Create account" : "Sign in"}</button>
                </form>
              )}
              {authMode === "signin" && <button className="linkish" onClick={() => { setAuthMode("signup"); setError(""); }}>New here? Create an account</button>}
              {authMode === "signup" && <button className="linkish" onClick={() => { setAuthMode("signin"); setError(""); }}>Have an account? Sign in</button>}
              {authMode === "signin" && <button className="linkish" onClick={() => { setAuthMode("forgot"); setError(""); }}>Forgot password?</button>}
            </section>
          )}

          {screen === "lobby" && player && (
            <>
              <header className="header">
                <div className="title outline">Game Lobby</div>
                <div className="headertools">
                  <button className="btn bluebtn mini" data-testid="lobby-settings" onClick={() => setAudioOpen(true)}>Settings</button>
                  <button className="btn bluebtn mini" data-testid="stats-button" onClick={() => setStatsOpen(true)}>Stats</button>
                  <button className="btn bluebtn mini" data-testid="icon-button" onClick={() => { setIconOpen(true); setError(""); }}>Icon</button>
                  <button className="btn bluebtn mini" data-testid="change-password" onClick={() => { setPasswordOpen(true); setError(""); }}>Password</button>
                  <button className="btn bluebtn mini" onClick={async () => { await api("auth.logout"); writeSession(""); setPlayer(null); setScreen("auth"); }}>Sign out</button>
                  <div className="profile"><AvatarFace icon={player.avatar} name={player.display_name} color={player.avatar_color} size={34} eager /><span>Signed in as {player.display_name}</span></div>
                </div>
              </header>
              <section className="panel modearea">
                <div className="sectiontitle outline" style={{ textAlign: "center" }}>CHOOSE YOUR GAME</div>
                <div className="modegrid">
                  <button className={`mode ${mode === "duo" ? "sel" : ""}`} onClick={() => setMode("duo")} data-testid="mode-duo">
                    {mode === "duo" && <div className="check">✓</div>}
                    <ModeArt kind="duo" />
                    <h3 className="outline">2 Players</h3><p>Head-to-head with one player</p>
                  </button>
                  <button className={`mode ${mode === "multi" ? "sel" : ""}`} onClick={() => setMode("multi")} data-testid="mode-multi">
                    {mode === "multi" && <div className="check">✓</div>}
                    <ModeArt kind="multi" />
                    <h3 className="outline">Multiplayer</h3><p>Play together with 3–6 players</p>
                  </button>
                </div>
                <div className="lobbyactions"><button className="btn yellow create" data-testid="create-table" onClick={() => { setTheme("wood"); setMaxPlayers(mode === "duo" ? 2 : 4); setScreen("rules"); }}>+ Create Table</button></div>
                <div className="divider">OR JOIN ANOTHER TABLE</div>
                <div className="joinrow">
                  <label className="code"><input value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} placeholder="Enter table code" data-testid="table-code" /></label>
                  <button className="btn green" style={{ width: 145, fontSize: 16 }} data-testid="join-table" onClick={() => joinTable()}>Join Table</button>
                </div>
                {lobby?.activeCode && <button className="btn bluebtn returnbtn" onClick={() => openTable(lobby.activeCode!)}>Return to table {lobby.activeCode}</button>}
                <div className="err">{error}</div>
              </section>
              <section className="panel records">
                <div className="recordhead">
                  <div className="sectiontitle outline">HEAD TO HEAD</div>
                  {(lobby?.opponents.length ?? 0) > 1 && <button className="mini rivalnext" onClick={() => setRival((n) => (n + 1) % lobby!.opponents.length)}>Next rival</button>}
                </div>
                <div className="scoreboard">
                  <div className="scoreperson"><AvatarFace icon={player.avatar} name={player.display_name} color={player.avatar_color} size={48} eager /><span>{player.display_name}</span></div>
                  <div className="bigscore">{rivalRow?.wins ?? 0}<span>:</span>{rivalRow?.losses ?? 0}</div>
                  <div className="scoreperson"><AvatarFace icon={rivalRow?.avatar} name={rivalRow?.name ?? "?"} color={rivalRow?.color ?? "#d94d86"} size={48} /><span>{rivalRow?.name ?? "No rival yet"}</span></div>
                </div>
                <div className="wl"><div className="wins"><b>{lobby?.wins ?? 0}</b>Your wins</div><div className="losses"><b>{lobby?.losses ?? 0}</b>Your losses</div></div>
                <div className="recentmini">
                  {(lobby?.recent.length ? lobby.recent.slice(0, 2) : []).map((row, i) => (
                    <p key={row.id}><span>{i === 0 ? "Last match" : "Previous match"} · {row.players} players</span><b>{row.won ? "You won" : row.winner ? `${row.winner} won` : "Tie"}</b></p>
                  ))}
                  {!lobby?.recent.length && <p><span>No matches yet</span><b>—</b></p>}
                </div>
              </section>
              {iconOpen && (
                <div className="overlay" onClick={() => setIconOpen(false)}>
                  <div className="dialog iconpick" data-testid="icon-picker" onClick={(e) => e.stopPropagation()}>
                    <h2>Choose icon</h2>
                    <div className="icongrid">
                      {AVATAR_IDS.map((id) => (
                        <button key={id} type="button" className={`iconchoice ${player.avatar === id ? "on" : ""}`} data-testid={`icon-${id}`} aria-label={id} onClick={() => { void saveAvatar(id); }}>
                          <img src={avatarSrc(id, 72)} alt="" width={64} height={64} decoding="async" loading="lazy" />
                        </button>
                      ))}
                    </div>
                    <div className="err">{error}</div>
                    <button className="btn bluebtn" type="button" onClick={() => setIconOpen(false)}>Close</button>
                  </div>
                </div>
              )}
              {passwordOpen && (
                <div className="overlay" onClick={() => setPasswordOpen(false)}><form className="dialog" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); submitPassword(new FormData(e.currentTarget)); }}>
                  <h2>Change password</h2>
                  <label className="field"><span>Current password</span><input name="currentPassword" type="password" autoComplete="current-password" autoCapitalize="off" autoCorrect="off" spellCheck={false} data-testid="current-password" /></label>
                  <label className="field"><span>New password</span><input name="newPassword" type="password" autoComplete="new-password" autoCapitalize="off" autoCorrect="off" spellCheck={false} data-testid="new-password" /></label>
                  <div className="err">{error}</div>
                  <div className="colors"><button className="btn yellow" data-testid="save-password" disabled={authBusy}>Save password</button><button className="btn bluebtn" type="button" onClick={() => setPasswordOpen(false)}>Cancel</button></div>
                </form></div>
              )}
            </>
          )}

          {screen === "rules" && (
            <>
              <header className="header">
                <div style={{ display: "flex", alignItems: "center", gap: 13 }}>
                  <button className="backbtn" onClick={() => setScreen("lobby")} aria-label="Back">↩</button>
                  <div className="title outline">Table Rules</div>
                </div>
                <button className="btn bluebtn" style={{ height: 33, fontSize: 13 }} onClick={() => setRules(DEFAULT_RULES)}>Restore Defaults</button>
              </header>
              <div className="panel setupbar">
                <div className="seg">
                  <button className={`btn ${mode === "duo" ? "green" : "inactive"}`} onClick={() => { setMode("duo"); setMaxPlayers(2); }}>2 Players</button>
                  <button className={`btn ${mode === "multi" ? "green" : "inactive"}`} onClick={() => { setMode("multi"); setMaxPlayers(Math.max(3, maxPlayers)); }}>Multiplayer · 3–6</button>
                </div>
                <div className="counts">
                  <span>Players</span>
                  {[2, 3, 4, 5, 6].map((n) => (
                    <button key={n} className={`count ${maxPlayers === n ? "on" : ""}`} disabled={mode === "duo" ? n !== 2 : n === 2} onClick={() => setMaxPlayers(n)}>{n}</button>
                  ))}
                </div>
              </div>
              <div className="turnbar">
                <span>Turn time</span>
                {TURN_CHOICES.map((seconds) => (
                  <button key={seconds} className={`count ${rules.turnSeconds === seconds ? "on" : ""}`} data-testid={`turn-${seconds}`} onClick={() => setRules({ ...rules, turnSeconds: seconds, fastTimer: seconds > 0 })}>{seconds === 0 ? "Off" : `${seconds}s`}</button>
                ))}
              </div>
              <div className="rulegrid">
                <div>{RULE_ROWS.slice(0, 5).map((row) => <Rule key={String(row.key)} row={row} on={Boolean(rules[row.key])} onToggle={() => setRules({ ...rules, [row.key]: !rules[row.key] })} />)}</div>
                <div>{RULE_ROWS.slice(5).map((row) => <Rule key={String(row.key)} row={row} on={Boolean(rules[row.key])} onToggle={() => setRules({ ...rules, [row.key]: !rules[row.key] })} />)}</div>
              </div>
              <div className="rulefoot">
                <div className="themes">
                  {THEMES.map((item) => (
                    <button key={item.id} className={`themechip ${theme === item.id ? "on" : ""}`} onClick={() => setTheme(item.id)}>{item.label}</button>
                  ))}
                </div>
                <div className="outline summary">Private table · {maxPlayers} players · {RULE_ROWS.filter((row) => rules[row.key]).length + (rules.turnSeconds ? 1 : 0)} rules on</div>
                <button className="btn yellow" style={{ height: 39, width: 180 }} data-testid="confirm-create" onClick={createTable}>Create Table</button>
              </div>
            </>
          )}

          {screen === "table" && table && player && table.status === "waiting" && (
            <>
              <header className="header">
                <div className="title outline">Waiting Room</div>
                <button className="btn bluebtn mini" onClick={() => leaveTable()}>Leave</button>
              </header>
              <section className="panel waitpanel">
                <div className="sectiontitle outline" style={{ textAlign: "center" }}>TABLE CODE</div>
                <div className="waitcode" data-testid="waiting-code">{table.code}</div>
                <p className="waitlink" data-testid="share-link">{typeof location !== "undefined" ? pageUrl(`table=${table.code}`) : table.code}</p>
                <div className="waitactions">
                  <button className="btn yellow sharebtn" data-testid="share-invite" onClick={() => shareTable()}>Share invite</button>
                </div>
                {shareNote && <p className="waitmeta">{shareNote}</p>}
                <div className="seatrow">
                  {table.seats.map((seat) => (
                    <div className="seat" key={seat.id}>
                      <AvatarFace icon={seat.avatar} name={seat.name} color={seat.color} size={46} eager />
                      {seat.name}{seat.id === table.hostId ? " · host" : ""}{seat.connected ? "" : " · away"}
                    </div>
                  ))}
                </div>
                <p className="waitmeta">{table.seats.length} of {table.maxPlayers} seated · {THEMES.find((item) => item.id === table.theme)?.label}</p>
                <div className="waitactions">
                  {table.hostId === player.id && <button className="btn green" style={{ height: 40, width: 180 }} data-testid="start-match" onClick={() => tableAction({ action: "start" })}>Start</button>}
                </div>
                <div className="err">{error}</div>
              </section>
            </>
          )}

          {screen === "table" && table && player && game && (
            <>
              <TableClock matchDeadline={game.matchDeadline} turnDeadline={game.turnDeadline} myTurn={myTurn} tableCode={table.code} alertedMatch={alertedMatch} tickedSecond={tickedSecond} onAlert={() => { setMatchAlert(true); window.setTimeout(() => setMatchAlert(false), 3200); }} />
              {matchAlert && <div className="matchalert" data-testid="match-alert">30 seconds left!</div>}
              <button className="settings" onClick={() => setMenu((v) => !v)} aria-label="Settings"><GearIcon /></button>
              <TurnChrome
                opponents={opponents}
                players={game.players}
                turnPlayerId={game.turnPlayerId}
                turnDeadline={game.turnDeadline}
                turnLimit={turnLimit}
                counting={counting}
                dealing={dealing || openingDeal}
                portrait={portrait}
                unoBubble={unoBubble}
                skipStamp={skipStamp}
                chatBubbles={chatBubbles}
                selfName={player.display_name}
                selfColor={player.avatar_color}
                selfAvatar={player.avatar}
                selfId={player.id}
                direction={game.direction}
                aim={aim}
                boardW={board.w}
                boardH={board.h}
                pileCX={board.pileCX}
                pileCY={board.pileCY}
                arrowSpin={arrowSpin}
              />
              <button className="deckbtn" style={{ left: portrait ? 18 : 204, top: portrait ? 248 : 152 }} data-testid="deck" onClick={() => { if (game.readyAt > Date.now() || busyRef.current) return; if (game.phase === "drawn" && game.rules.mustPlayDrawn !== false) return; playSfx("draw"); if (game.phase !== "drawn") launchLocalDraw(); void tableAction({ action: "play", move: { type: game.phase === "drawn" ? "pass" : "draw" } }).then((ok) => { if (!ok) rollbackOptimistic(); }); }} aria-label="Draw deck">
                <DeckStack />
              </button>
              <div className="colorglo" style={{ left: board.pileCX - (portrait ? 110 : 92), top: board.pileCY - (portrait ? 110 : 92), width: portrait ? 220 : 184, height: portrait ? 220 : 184, background: `radial-gradient(circle, ${COLOR_HEX[game.currentColor] ?? "#f5c400"}aa 0%, transparent 70%)` }} />
              <DeckHint active={Boolean(myTurn && game.phase !== "ended" && !counting)} mustDraw={game.phase === "play" && game.playableIds.length === 0} seq={game.seq} portrait={portrait} />
              <div className={`discard ${flipStarter ? "flipin" : ""} ${counting ? "waiting" : ""} ${pileGlow ? "dumpglow" : ""} ${pileFlash ? "flash" : ""} ${pileBump ? "bump" : ""}`} style={{ left: board.pileLeft, top: board.pileTop, width: portrait ? 136 : 112, height: portrait ? 136 : 112 }}>
                {Array.from({ length: Math.min(Math.max(game.discardCount - 1, 0), 4) }, (_, index) => {
                  const spin = hashSpin(game.discardTop.id, index + 3);
                  const rot = (spin % 36) - 18;
                  const left = 16 + (spin % 17) - 8;
                  const top = 8 + ((spin >> 3) % 15) - 7;
                  return <CardFace key={index} back className="disc under" hiddenTop={hideDiscard || counting} style={{ width: portrait ? 72 : 58, height: portrait ? 104 : 84, left, top, transform: `rotate(${rot}deg)`, opacity: hideDiscard || counting ? 0 : 0.95, zIndex: index }} />;
                })}
                <CardFace card={game.discardTop} className="disc" hiddenTop={hideDiscard || counting} style={{ width: portrait ? 80 : 64, height: portrait ? 116 : 93, left: portrait ? 30 : 26, top: 6, transform: `rotate(${(hashSpin(game.discardTop.id, 9) % 22) - 11}deg)`, opacity: hideDiscard || counting ? 0 : 1, zIndex: 6 }} />
              </div>
              {counting && <ShuffleIntro portrait={portrait} />}
              {counting && <Countdown readyAt={game.readyAt} />}
              {colorFlourish && game.phase !== "ended" && (
                <div className={`colorwave wave-${game.currentColor}`} aria-hidden style={{ left: board.pileCX, top: board.pileCY, ["--wave" as string]: COLOR_HEX[game.currentColor] ?? "#fff" } as CSSProperties}>
                  <i className="ring" /><i className="ring two" />
                  {Array.from({ length: 12 }, (_, i) => <i key={i} className="ray" style={{ ["--a" as string]: (i * 30) + "deg" } as CSSProperties} />)}
                </div>
              )}
              {reshuffleFx && <div className="reshufflefx" aria-hidden style={{ left: portrait ? 18 : 204, top: portrait ? 248 : 152 }}><i /><i /><i /></div>}
              {popup && game.phase !== "chooseColor" && game.phase !== "challenge" && <div className="pilepop">{popup}</div>}
              {game.lastEvent && !counting && !popup && !pileGlow && !hideDiscard && game.phase !== "chooseColor" && game.phase !== "challenge" && game.phase !== "ended" && <div className="toast">{game.lastEvent}</div>}
              <button className="chat" onClick={() => setEmotes((v) => !v)}><ChatIcon />Chat</button>
              <button className="call" data-testid="call-uno" onClick={() => tableAction({ action: "play", move: { type: "callUno" } })} aria-label="Call last card">
                <CallButtonArt />
              </button>
              {game.unoVulnerableId && game.unoVulnerableId !== player.id && (
                <button className="btn yellow catch" data-testid="catch-uno" onClick={() => tableAction({ action: "play", move: { type: "catchUno", targetId: game.unoVulnerableId } })}>Catch</button>
              )}
              <button className="menubtn" onClick={() => setMenu((v) => !v)} aria-label="Table menu"><MenuIcon /></button>
              <HandFan
                cards={hand}
                layout={layout}
                cardW={cardW}
                cardH={cardH}
                playableIds={game.playableIds}
                drawnCardId={game.drawnCardId}
                mine={myTurn}
                dealing={dealing || openingDeal}
                incoming={incoming}
                lift={lift}
                phase={game.phase}
                turn={game.turnPlayerId}
                you={player.id}
                ready={counting ? "0" : "1"}
                busy={busy}
                handlers={handHandlers}
              />
              {game.phase === "drawn" && myTurn && <div className="drawnhint">Play the highlighted card</div>}

              {error && <div className="toast errtoast">{error}</div>}

              {game.phase === "chooseColor" && game.turnPlayerId === player.id && !counting && (
                <div className="wildpick" data-testid="wild-picker" style={{ left: board.pileCX - 74, top: board.pileCY - 74 }}>
                  {(["red", "yellow", "green", "blue"] as Color[]).map((color) => <button key={color} className={`diamond ${color}`} data-color={color} aria-label={color} onClick={() => { setStats(recordColorPlay(player.id, color)); tableAction({ action: "play", move: { type: "chooseColor", color } }); }} />)}
                </div>
              )}
              {game.phase === "challenge" && game.turnPlayerId === player.id && (
                <div className="inlinepanel">
                  <h2>Challenge the wild draw-four?</h2>
                  <p>A correct challenge makes them draw {Math.max(4, game.pendingDraw)}. A wrong challenge draws {Math.max(4, game.pendingDraw) + 2}.</p>
                  <div className="colors"><button className="btn green" data-testid="draw-penalty" onClick={() => tableAction({ action: "play", move: { type: "acceptDraw" } })}>Draw {Math.max(4, game.pendingDraw)}</button><button className="btn yellow" data-testid="challenge" onClick={() => tableAction({ action: "play", move: { type: "challenge" } })}>Challenge</button></div>
                </div>
              )}
              {game.phase === "chooseSwap" && game.turnPlayerId === player.id && (
                <div className="overlay"><div className="dialog"><h2>Swap hands with</h2><div className="colors">{table.seats.filter((s) => s.id !== player.id).map((seat) => <button key={seat.id} className="btn bluebtn" onClick={() => tableAction({ action: "play", move: { type: "chooseSwap", targetId: seat.id } })}>{seat.name}</button>)}</div></div></div>
              )}
              {game.phase === "drawn" && myTurn && game.rules.mustPlayDrawn === false && (
                <button className="btn bluebtn keep" onClick={() => tableAction({ action: "play", move: { type: "pass" } })}>Keep card</button>
              )}
              {(table.status === "finished" || game.phase === "ended") && (() => {
                const winners = (game.scores ?? []).filter((row) => game.winnerIds.includes(row.id));
                const losers = (game.scores ?? []).filter((row) => !game.winnerIds.includes(row.id));
                const youWon = game.winnerIds.includes(player.id);
                const title = youWon ? "You win!" : winners.length === 1 ? `${winners[0].name} wins` : winners.length > 1 ? `${winners.map((row) => row.name).join(" and ")} win` : "Round over";
                return (
                <div className="roundover" data-testid="round-over">
                  <div className="confetti" aria-hidden>
                    {Array.from({ length: 28 }, (_, i) => (
                      <i key={i} style={{
                        left: ((i * 37) % 100) + "%",
                        background: ["#e10600", "#f5c400", "#1f9d32", "#0057b8", "#ffe14a", "#ff7ab8"][i % 6],
                        animationDelay: ((i * 83) % 900) + "ms",
                        animationDuration: (1800 + (i * 131) % 1200) + "ms",
                        ["--drift" as string]: (((i * 53) % 60) - 30) + "px",
                      } as CSSProperties} />
                    ))}
                  </div>
                  <div className="podium">
                    <div className="winnerspot" data-testid="winner-avatar">
                      <div className="spotbeam" aria-hidden />
                      {(winners.length ? winners : []).map((row) => {
                        const seat = table.seats.find((item) => item.id === row.id);
                        return (
                          <div key={row.id} className="winnerface">
                            <AvatarFace icon={seat?.avatar} name={row.name} color={seat?.color ?? "#087cba"} size={portrait ? 84 : 72} eager />
                            <span>{row.name}</span>
                          </div>
                        );
                      })}
                    </div>
                    <svg className="trophy" viewBox="0 0 64 64" aria-hidden>
                      <path d="M18 10h28v8c0 12-6 20-14 22-8-2-14-10-14-22z" fill="#ffe14a" stroke="#a86b00" strokeWidth="2" />
                      <path d="M18 14H10c0 10 4 16 10 18" fill="none" stroke="#ffe14a" strokeWidth="4" />
                      <path d="M46 14h8c0 10-4 16-10 18" fill="none" stroke="#ffe14a" strokeWidth="4" />
                      <rect x="28" y="40" width="8" height="8" fill="#e0a100" />
                      <rect x="20" y="48" width="24" height="6" rx="2" fill="#ffe14a" stroke="#a86b00" />
                    </svg>
                    <div className="winbanner">{title}</div>
                    <div className="colors">
                      <button className="btn yellow" data-testid="rematch" onClick={() => tableAction({ action: "rematch" })}>{table.rematchVotes.includes(player.id) ? "Waiting" : "Rematch"}</button>
                      <button className="btn bluebtn" data-testid="to-lobby" onClick={() => leaveTable()}>Lobby</button>
                    </div>
                  </div>
                  <div className="receipt">
                    <h2>Cards left</h2>
                    <div className="receiptscroll" ref={(el) => { if (el) el.classList.toggle("more", el.scrollHeight > el.clientHeight + 1); }}>
                      {losers.map((row) => (
                        <div key={row.id} className="receiptblock">
                          <strong className="receiptname"><AvatarFace icon={table.seats.find((seat) => seat.id === row.id)?.avatar} name={row.name} color={table.seats.find((seat) => seat.id === row.id)?.color ?? "#087cba"} size={22} eager />{row.name}</strong>
                          {(row.hand ?? []).map((card) => (
                            <div key={card.id} className="receiptline">
                              <span className="chip" style={{ background: card.color === "wild" ? "linear-gradient(135deg,#e10600 0 25%,#0057b8 0 50%,#f5c400 0 75%,#1f9d32 0)" : COLOR_HEX[card.color] }} />
                              <CardFace card={card} className="receiptcard" />
                              <span>{card.rank === "draw2" ? "+2" : card.rank === "wild4" ? "+4" : card.rank === "wild" ? "Wild" : card.rank === "skip" ? "Skip" : card.rank === "reverse" ? "Reverse" : card.rank === "discardAll" ? "All" : card.rank}</span>
                              <b>{cardPoints(card)}</b>
                            </div>
                          ))}
                        </div>
                      ))}
                      {!losers.length && <p>No cards left to score.</p>}
                    </div>
                    {losers.length === 1 && <div className="receipttotal"><span>Total</span><b>{losers[0].points} pts</b></div>}
                    {losers.length > 1 && losers.map((row) => (
                      <div key={row.id} className="receipttotal"><span>{row.name}</span><b>{row.points} pts</b></div>
                    ))}
                  </div>
                </div>
                );
              })()}
              {menu && (
                <div className="overlay" onClick={() => setMenu(false)}><div className="dialog" onClick={(e) => e.stopPropagation()}>
                  <h2>Table</h2>
                  <div className="colors menuthemes">
                    {THEMES.map((item) => <button key={item.id} className="btn bluebtn" onClick={() => { if (table.hostId === player.id) tableAction({ action: "theme", theme: item.id }); setMenu(false); }}>{item.label}</button>)}
                  </div>
                  <div className="animspeed" data-testid="anim-speed">
                    <span>Animation speed</span>
                    <div className="speedrow" role="radiogroup" aria-label="Animation speed">
                      {([["relaxed", "Relaxed"], ["normal", "Normal"], ["fast", "Fast"]] as [AnimSpeed, string][]).map(([id, label]) => (
                        <button key={id} type="button" role="radio" aria-checked={speed === id} data-testid={`speed-${id}`} className={`btn mini ${speed === id ? "yellow" : "bluebtn"}`} onClick={() => {
                          animSpeed = id;
                          setSpeed(id);
                          try { localStorage.setItem(SPEED_KEY, id); } catch { /* storage unavailable */ }
                        }}>{label}</button>
                      ))}
                    </div>
                  </div>
                  <div className="colors">
                    <button className="btn yellow" onClick={() => { setMenu(false); setAudioOpen(true); }}>Audio &amp; Vibe</button>
                    <button className="btn bluebtn" data-testid="menu-stats" onClick={() => { setMenu(false); setStatsOpen(true); }}>Stats</button>
                    <button className="btn bluebtn" onClick={() => leaveTable()}>Lobby</button>
                  </div>
                </div></div>
              )}
              {emotes && (
                <div className="overlay" onClick={() => setEmotes(false)}><div className="dialog" data-testid="chat-dialog" onClick={(e) => e.stopPropagation()}>
                  <h2>Quick Reactions</h2>
                  <div className="emotes">{QUICK_REACTIONS.map((face) => (
                    <button key={face} type="button" className={face.length > 2 ? "phrase" : ""} data-testid={`react-${face}`} onClick={() => {
                      const now = Date.now();
                      if (now - lastEmoteAt.current < 1500) { setError("Slow down a sec!"); return; }
                      lastEmoteAt.current = now;
                      void tableAction({ action: "emote", text: face });
                      setEmotes(false);
                    }}>{face}</button>
                  ))}</div>
                  <form className="chatform" onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = chatText.trim();
                    if (!trimmed) return;
                    const now = Date.now();
                    if (now - lastEmoteAt.current < 1500) { setError("Slow down a sec!"); return; }
                    lastEmoteAt.current = now;
                    void tableAction({ action: "chat", text: trimmed });
                    setChatText("");
                    setEmotes(false);
                  }}>
                    <input value={chatText} onChange={(e) => setChatText(e.target.value)} maxLength={40} placeholder="Short message" />
                    <button className="btn yellow">Send</button>
                  </form>
                </div></div>
              )}
            </>
          )}
          {audioOpen && (
            <div className="overlay" onClick={() => setAudioOpen(false)}><div className="dialog audiodialog" data-testid="settings-dialog" onClick={(e) => e.stopPropagation()}>
              <h2>Settings</h2>
              <label className="audiorow"><span>Music</span><button type="button" className={`switch ${audio.musicOn ? "on" : ""}`} data-testid="music-toggle" onClick={() => { unlockAudio(); setMusicOn(!audio.musicOn); refreshAudio(); }} /><input type="range" min="0" max="1" step="0.05" value={audio.musicVol} onChange={(e) => { setMusicVol(Number(e.target.value)); refreshAudio(); }} /></label>
              <label className="audiorow"><span>Sound</span><button type="button" className={`switch ${audio.sfxOn ? "on" : ""}`} data-testid="sfx-toggle" onClick={() => { unlockAudio(); setSfxOn(!audio.sfxOn); refreshAudio(); }} /><input type="range" min="0" max="1" step="0.05" value={audio.sfxVol} onChange={(e) => { setSfxVol(Number(e.target.value)); refreshAudio(); }} /></label>
              <label className="audiorow viberow"><span>Vibration</span><button type="button" className={`switch ${audio.vibeOn ? "on" : ""}`} data-testid="vibe-toggle" onClick={() => { setVibeOn(!audio.vibeOn); refreshAudio(); }} /><span className="vibehint">Android</span></label>
              <div className="animspeed" data-testid="anim-speed">
                <span>Animation speed</span>
                <div className="speedrow" role="radiogroup" aria-label="Animation speed">
                  {([["relaxed", "Relaxed"], ["normal", "Normal"], ["fast", "Fast"]] as [AnimSpeed, string][]).map(([id, label]) => (
                    <button key={id} type="button" role="radio" aria-checked={speed === id} data-testid={`speed-${id}`} className={`btn mini ${speed === id ? "yellow" : "bluebtn"}`} onClick={() => {
                      animSpeed = id;
                      setSpeed(id);
                      try { localStorage.setItem(SPEED_KEY, id); } catch { /* storage unavailable */ }
                    }}>{label}</button>
                  ))}
                </div>
              </div>
              <button className="btn yellow" onClick={() => setAudioOpen(false)}>Done</button>
            </div></div>
          )}
          {statsOpen && (() => {
            const totalWins = Math.max(stats.matchesWon, lobby?.wins ?? 0);
            const totalPlayed = Math.max(stats.matchesPlayed, (lobby?.wins ?? 0) + (lobby?.losses ?? 0));
            const roundsPlayed = Math.max(stats.roundsPlayed, totalPlayed);
            const roundsWon = Math.max(stats.roundsWon, totalWins);
            const rate = roundsPlayed ? Math.round((roundsWon / roundsPlayed) * 100) : 0;
            const fav = favoriteColor(stats);
            const colorLabels: Record<string, string> = { red: "Red", yellow: "Yellow", green: "Green", blue: "Blue" };
            return (
              <div className="overlay" onClick={() => setStatsOpen(false)}><div className="dialog statsdialog" data-testid="stats-dialog" onClick={(e) => e.stopPropagation()}>
                <h2>Your Stats</h2>
                <div className="statgrid">
                  <div className="statbox"><span>Rounds</span><b>{roundsWon} / {roundsPlayed}</b><small>{rate}% won</small></div>
                  <div className="statbox"><span>Matches</span><b>{totalWins} / {totalPlayed}</b><small>{totalPlayed - totalWins} lost</small></div>
                  <div className="statbox streak"><span>Current streak</span><b>{stats.currentStreak}</b><small>{stats.currentStreak > 0 ? "Hot hand!" : "Start a run"}</small></div>
                  <div className="statbox"><span>Best streak</span><b>{stats.bestStreak}</b><small>All-time best</small></div>
                </div>
                <div className="favcolor">
                  <span>Favorite color</span>
                  {fav.color ? (
                    <div className="favpill"><i style={{ background: COLOR_HEX[fav.color] }} /><b>{colorLabels[fav.color]}</b><small>{fav.count} played</small></div>
                  ) : (
                    <div className="favpill"><b>—</b><small>Play a few cards</small></div>
                  )}
                </div>
                <div className="colorbars">
                  {(["red", "yellow", "green", "blue"] as const).map((c) => {
                    const n = stats.colorCounts[c] || 0;
                    const pct = fav.total ? Math.round((n / fav.total) * 100) : 0;
                    return (
                      <div key={c} className="cbar">
                        <span>{colorLabels[c]}</span>
                        <div className="ctrack"><i style={{ width: `${pct}%`, background: COLOR_HEX[c] }} /></div>
                        <b>{n}</b>
                      </div>
                    );
                  })}
                </div>
                <button className="btn yellow" onClick={() => setStatsOpen(false)}>Done</button>
              </div></div>
            );
          })()}
        </div>
        </div>
      </div>
    </>
  );
}

const HandFan = memo(function HandFan({
  cards, layout, cardW, cardH, playableIds, drawnCardId, mine, dealing, incoming, lift, phase, turn, you, ready, busy, handlers,
}: {
  cards: Card[];
  layout: ReturnType<typeof handLayout>;
  cardW: number;
  cardH: number;
  playableIds: string[];
  drawnCardId: string | null;
  mine: boolean;
  dealing: boolean;
  incoming: string[];
  lift: string | null;
  phase: string;
  turn: string;
  you: string;
  ready: string;
  busy: boolean;
  handlers: { current: {
    onDown: (card: Card, event: ReactPointerEvent<HTMLDivElement>) => void;
    onMove: (card: Card, event: ReactPointerEvent<HTMLDivElement>) => void;
    onUp: (card: Card, event: ReactPointerEvent<HTMLDivElement>) => void;
    onCancel: (card: Card, clientX: number, clientY: number) => void;
  } };
}) {
  const dragId = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    root.current?.setAttribute("data-ready", ready);
    root.current?.setAttribute("data-busy", busy ? "1" : "0");
  }, [ready, busy]);
  useLayoutEffect(() => {
    const id = dragId.current;
    if (!id) return;
    const node = document.querySelector(`[data-card-id="${id}"]`);
    if (node instanceof HTMLElement && node.classList.contains("dragging")) {
      node.style.transition = "none";
    }
  });
  return (
    <div ref={root} className={`hand ${dealing ? "dealing" : ""} ${mine ? "mine" : ""}`} data-testid="hand" data-phase={phase} data-turn={turn} data-you={you} data-drawn={drawnCardId ?? ""} data-ready={ready} data-busy={busy ? "1" : "0"}>
      {cards.map((card, index) => {
        const spot = handSpot(layout, index, cards.length);
        const playable = playableIds.includes(card.id);
        const drawn = drawnCardId === card.id;
        const raised = mine && (playable || drawn);
        const dim = mine && !playable && !drawn;
        const top = spot.y - (raised ? 12 : 0) + (dim ? 8 : 0) - (lift === card.id ? 6 : 0);
        return (
          <div
            key={card.id}
            data-card-id={card.id}
            data-playable={playable ? "1" : "0"}
            data-drawn={drawn ? "1" : "0"}
            data-incoming={incoming.includes(card.id) ? "1" : undefined}
            data-x={spot.x}
            data-y={top}
            className={`card ${playable ? "playable" : ""} ${drawn ? "drawn" : ""} ${dim ? "dimmed" : ""} ${playable && !mine ? "jump" : ""} ${lift === card.id ? "lift" : ""}`}
            style={{ width: cardW, height: cardH, zIndex: raised ? 40 + index : index + 1, opacity: dealing || incoming.includes(card.id) ? 0 : 1, transform: `translate(${spot.x}px, ${spot.y}px) rotate(${spot.rot}deg)`, transitionDelay: dealing ? "0ms" : `${Math.min(index, 8) * 10}ms` }}
            onPointerDown={(event) => { dragId.current = card.id; handlers.current.onDown(card, event); }}
            onPointerMove={(event) => handlers.current.onMove(card, event)}
            onPointerUp={(event) => { dragId.current = null; handlers.current.onUp(card, event); }}
            onPointerCancel={(event) => { dragId.current = null; handlers.current.onCancel(card, event.clientX, event.clientY); }}
            dangerouslySetInnerHTML={{ __html: cardSvg(card) }}
          />
        );
      })}
    </div>
  );
}, (prev, next) => (
  prev.cards === next.cards
  && prev.layout === next.layout
  && prev.cardW === next.cardW
  && prev.cardH === next.cardH
  && prev.playableIds === next.playableIds
  && prev.drawnCardId === next.drawnCardId
  && prev.mine === next.mine
  && prev.dealing === next.dealing
  && prev.incoming === next.incoming
  && prev.lift === next.lift
  && prev.phase === next.phase
  && prev.turn === next.turn
  && prev.you === next.you
  && prev.handlers === next.handlers
));

const TurnChrome = memo(function TurnChrome({
  opponents, players, turnPlayerId, turnDeadline, turnLimit, counting, dealing, portrait, unoBubble, skipStamp, chatBubbles, selfName, selfColor, selfAvatar, selfId, direction, aim, boardW, boardH, pileCX, pileCY, arrowSpin,
}: {
  opponents: Seat[];
  players: PlayerView["players"];
  turnPlayerId: string;
  turnDeadline: number | null;
  turnLimit: number;
  counting: boolean;
  dealing: boolean;
  portrait: boolean;
  unoBubble: string;
  skipStamp: string;
  chatBubbles: Record<string, { id: string; text: string }>;
  selfName: string;
  selfColor: string;
  selfAvatar: string | null;
  selfId: string;
  direction: 1 | -1;
  aim: number;
  boardW: number;
  boardH: number;
  pileCX: number;
  pileCY: number;
  arrowSpin: boolean;
}) {
  const myTurn = turnPlayerId === selfId;
  return (
    <>
      {opponents.map((seat, index) => {
        const spot = seatSpot(opponents.length, index, portrait);
        const info = players.find((person) => person.id === seat.id);
        const cards = info?.cardCount ?? 0;
        const active = turnPlayerId === seat.id;
        const shown = Math.min(cards, 8);
        const fan = portrait ? null : landscapeOpponentFan(opponents.length, index);
        const avatarSize = portrait ? 62 : opponents.length === 1 ? 50 : 46;
        return (
          <div key={seat.id}>
            <div className={`oppfan fan-${spot.fan}${dealing ? " dealing" : ""}`} style={portrait || !fan ? { left: Math.max(8, spot.left - 36), top: spot.top + 96 } : { left: fan.left, top: fan.top }}>
              {Array.from({ length: shown }, (_, cardIndex) => (
                <CardFace key={cardIndex} back style={fan ? { width: fan.width, height: fan.height, left: cardIndex * fan.step, top: Math.abs(cardIndex - (shown - 1) / 2) * 0.7, transform: "rotate(" + ((cardIndex - (shown - 1) / 2) * 2) + "deg)", zIndex: cardIndex } : { width: 34, height: 49, left: cardIndex * (spot.fan === "top" ? 16 : 14), top: spot.fan === "top" ? Math.abs(cardIndex - (shown - 1) / 2) * 1.4 : 0, transform: spot.fan === "top" ? `rotate(${(cardIndex - (shown - 1) / 2) * 4}deg)` : undefined, zIndex: cardIndex }} />
              ))}
            </div>
            <div className="player" style={fan ? {
              left: spot.left,
              top: spot.top,
              ["--name-x" as string]: String((opponents.length === 1 ? 430 : 8 + (828 / opponents.length) * (index + 0.5)) - spot.left) + "px",
              ["--name-max" as string]: String(opponents.length === 1 ? 220 : Math.min(220, 828 / opponents.length - 16)) + "px",
            } as CSSProperties : { left: spot.left, top: spot.top }}>
              <div className={`avwrap ${active ? "active" : ""}`} style={{ ["--s" as string]: String(avatarSize) + "px" }}>
                {active && turnLimit > 0 && !counting && <TurnRing deadline={turnDeadline} limit={turnLimit} />}
                <AvatarFace icon={seat.avatar} name={seat.name} color={seat.color} size={avatarSize} eager />
                <div className="badge">{cards}</div>
                {active && turnDeadline && !counting && <TurnPip deadline={turnDeadline} />}
                {unoBubble === seat.id && <div className="unobubble">UNO!</div>}
                {skipStamp === seat.id && <div className="skipstamp" aria-hidden>SKIP</div>}
                {chatBubbles[seat.id] && <div className="chatbubble" data-testid="chat-bubble" key={chatBubbles[seat.id].id}>{chatBubbles[seat.id].text}</div>}
              </div>
              <div className="nametag"><span>{seat.name}{seat.connected ? "" : " · away"}</span></div>
            </div>
          </div>
        );
      })}
      <div className="player self" style={{ left: portrait ? 14 : 30, top: portrait ? 772 : 158 }}>
        <div className={`avwrap ${myTurn ? "active" : ""}`} style={{ ["--s" as string]: portrait ? "58px" : "50px" }}>
          {myTurn && turnLimit > 0 && !counting && <TurnRing deadline={turnDeadline} limit={turnLimit} />}
          <AvatarFace icon={selfAvatar} name={selfName} color={selfColor} size={portrait ? 58 : 50} eager />
          {myTurn && turnDeadline && !counting && <TurnPip deadline={turnDeadline} />}
          {unoBubble === selfId && <div className="unobubble">UNO!</div>}
          {skipStamp === selfId && <div className="skipstamp" aria-hidden>SKIP</div>}
          {chatBubbles[selfId] && <div className="chatbubble selfbubble" data-testid="chat-bubble" key={chatBubbles[selfId].id}>{chatBubbles[selfId].text}</div>}
        </div>
        <div className="nametag"><span>{selfName}</span></div>
      </div>
      <div className={`arrows ${arrowSpin ? "swoosh" : ""}`}><DirectionArrows direction={direction} aim={aim} width={boardW} height={boardH} cx={pileCX} cy={pileCY} /></div>
    </>
  );
});

function TableClock({ matchDeadline, turnDeadline, myTurn, tableCode, alertedMatch, tickedSecond, onAlert }: {
  matchDeadline: number | null;
  turnDeadline: number | null;
  myTurn: boolean;
  tableCode: string;
  alertedMatch: { current: string };
  tickedSecond: { current: number };
  onAlert: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let raf = 0;
    let lastSecond = -1;
    const tick = () => {
      const wall = Date.now();
      const second = Math.floor(wall / 250);
      if (second !== lastSecond) {
        lastSecond = second;
        setNow(wall);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const matchLeft = matchDeadline ? Math.max(0, matchDeadline - now) : null;
  const turnLeft = turnDeadline ? Math.max(0, turnDeadline - now) : null;
  const clock = matchLeft ?? turnLeft;
  const clockText = clock == null ? "" : `${String(Math.floor(clock / 60000)).padStart(2, "0")}:${String(Math.floor((clock % 60000) / 1000)).padStart(2, "0")}`;
  const turnLeftSeconds = turnLeft == null ? null : Math.ceil(turnLeft / 1000);
  useEffect(() => {
    if (matchLeft == null || matchLeft > 30000 || matchLeft <= 0) return;
    if (alertedMatch.current === tableCode) return;
    alertedMatch.current = tableCode;
    playSfx("alert");
    navigator.vibrate?.([90, 40, 90]);
    onAlert();
  }, [matchLeft, tableCode, alertedMatch, onAlert]);
  useEffect(() => {
    if (!myTurn || turnLeftSeconds == null || turnLeftSeconds > 5 || turnLeftSeconds < 1) return;
    if (tickedSecond.current === turnLeftSeconds) return;
    tickedSecond.current = turnLeftSeconds;
    playSfx("tick");
  }, [myTurn, turnLeftSeconds, tickedSecond]);
  return (
    <div className={`timer ${matchLeft != null && matchLeft <= 30000 ? "urgent" : ""}`}>
      <TimerIcon />
      <span data-testid="clock">{clockText || "—"}</span>
      {turnLeftSeconds != null && matchLeft != null && <em className={myTurn && turnLeftSeconds <= 5 ? "urgent" : ""}>{turnLeftSeconds}s</em>}
    </div>
  );
}

function TurnRing({ deadline, limit }: { deadline: number | null; limit: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const left = deadline ? Math.max(0, deadline - Date.now()) : 0;
      const progress = limit ? Math.max(0, Math.min(1, left / limit)) : 0;
      ref.current?.parentElement?.style.setProperty("--p", String(progress));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [deadline, limit]);
  return <div ref={ref} className="turnring" />;
}

function TurnPip({ deadline }: { deadline: number }) {
  const [seconds, setSeconds] = useState(() => Math.ceil(Math.max(0, deadline - Date.now()) / 1000));
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const next = Math.ceil(Math.max(0, deadline - Date.now()) / 1000);
      setSeconds((cur) => (cur === next ? cur : next));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [deadline]);
  return <div className="turnpip">{seconds}</div>;
}

function ShuffleIntro({ portrait }: { portrait: boolean }) {
  return (
    <div className="shuffleintro" data-testid="shuffle-intro" aria-hidden style={{ left: portrait ? 18 : 204, top: portrait ? 248 : 152 }}>
      <i className="half left" />
      <i className="half right" />
      <i className="riffle r1" />
      <i className="riffle r2" />
      <i className="riffle r3" />
      <i className="riffle r4" />
    </div>
  );
}

function Countdown({ readyAt }: { readyAt: number }) {
  const [label, setLabel] = useState(() => (readyAt - Date.now() > 1860 ? "3" : readyAt - Date.now() > 930 ? "2" : "1"));
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const left = readyAt - Date.now();
      const next = left > 1860 ? "3" : left > 930 ? "2" : left > 0 ? "1" : "";
      setLabel((cur) => (cur === next ? cur : next));
      if (left > 0) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [readyAt]);
  return <div className="countdown" data-testid="countdown">{label}</div>;
}

function DeckHint({ active, mustDraw, seq, portrait }: { active: boolean; mustDraw: boolean; seq: number; portrait: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!active) {
      setShow(false);
      return;
    }
    if (mustDraw) {
      setShow(true);
      return;
    }
    setShow(false);
    let start = performance.now();
    let raf = 0;
    const reset = () => {
      start = performance.now();
      setShow(false);
      raf = requestAnimationFrame(tick);
    };
    const tick = (now: number) => {
      if (now - start >= 2500) {
        setShow(true);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    window.addEventListener("pointerdown", reset);
    raf = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener("pointerdown", reset);
      cancelAnimationFrame(raf);
    };
  }, [active, mustDraw, seq]);
  if (!show || !active) return null;
  return (
    <svg className="deckarrow" data-testid="deck-arrow" style={{ left: portrait ? 24 : 220, top: portrait ? 188 : 101 }} viewBox="0 0 64 48" aria-hidden>
      <path d="M10 12 L32 34 L54 12" fill="none" stroke="#8a5200" strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10 6 L32 28 L54 6" fill="none" stroke="#ffe14a" strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Rule({ row, on, onToggle }: { row: { icon: string; title: string; detail: string }; on: boolean; onToggle: () => void }) {
  return (
    <button className="rule" onClick={onToggle} style={{ width: "100%" }}>
      <div className="ruleicon">{row.icon}</div>
      <div className="ruletext"><strong>{row.title}</strong><small>{row.detail}</small></div>
      <span className="state">{on ? "ON" : "OFF"}</span>
      <div className={`switch ${on ? "on" : ""}`} />
    </button>
  );
}
