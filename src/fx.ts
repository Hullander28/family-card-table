type Particle = {
  alive: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
};

export type FxHandle = {
  burst: (x: number, y: number) => void;
  resize: (width: number, height: number) => void;
  warm: () => void;
  stop: () => void;
};

function lowEnd() {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency || 4;
  const memory = nav.deviceMemory ?? 4;
  return cores <= 4 || memory <= 4;
}

export function createFx(canvas: HTMLCanvasElement): FxHandle {
  const ctx = canvas.getContext("2d", { alpha: true });
  const pool: Particle[] = Array.from({ length: 36 }, () => ({
    alive: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 4,
  }));
  let width = 0;
  let height = 0;
  let raf = 0;
  let last = 0;
  let slow = 0;
  let quality = lowEnd() ? 0.55 : 1;
  let running = false;
  let warmed = false;

  const resize = (nextW: number, nextH: number) => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pixelW = Math.round(nextW * dpr);
    const pixelH = Math.round(nextH * dpr);
    if (width === nextW && height === nextH && canvas.width === pixelW && canvas.height === pixelH) return;
    width = nextW;
    height = nextH;
    canvas.width = pixelW;
    canvas.height = pixelH;
    canvas.style.width = `${nextW}px`;
    canvas.style.height = `${nextH}px`;
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    warmed = false;
  };

  const paint = (x: number, y: number, size: number, alpha: number) => {
    if (!ctx) return;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#fff4b0";
    ctx.beginPath();
    ctx.moveTo(x, y - size);
    ctx.lineTo(x + size * 0.28, y - size * 0.28);
    ctx.lineTo(x + size, y);
    ctx.lineTo(x + size * 0.28, y + size * 0.28);
    ctx.lineTo(x, y + size);
    ctx.lineTo(x - size * 0.28, y + size * 0.28);
    ctx.lineTo(x - size, y);
    ctx.lineTo(x - size * 0.28, y - size * 0.28);
    ctx.closePath();
    ctx.fill();
  };

  const warm = () => {
    if (!ctx || warmed || !width || !height) return;
    paint(8, 8, 6, 0.01);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, width, height);
    warmed = true;
  };

  const draw = (now: number) => {
    if (!ctx) return;
    const dt = last ? now - last : 16.7;
    last = now;
    if (dt > 22) slow += 1;
    else slow = Math.max(0, slow - 1);
    if (slow > 8) quality = Math.max(0.35, quality - 0.08);
    else if (slow === 0 && quality < 1 && !lowEnd()) quality = Math.min(1, quality + 0.02);

    ctx.clearRect(0, 0, width, height);
    let alive = 0;
    for (const bit of pool) {
      if (!bit.alive) continue;
      bit.life += dt;
      if (bit.life >= bit.max) {
        bit.alive = false;
        continue;
      }
      alive += 1;
      const t = bit.life / bit.max;
      const ease = 1 - (1 - t) * (1 - t);
      const fade = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
      paint(bit.x + bit.vx * ease, bit.y + bit.vy * ease, bit.size, Math.max(0, fade));
    }
    ctx.globalAlpha = 1;
    if (alive) raf = requestAnimationFrame(draw);
    else {
      running = false;
      last = 0;
    }
  };

  const burst = (x: number, y: number) => {
    warm();
    const count = Math.max(4, Math.round((lowEnd() ? 8 : 14) * quality));
    let spawned = 0;
    for (const bit of pool) {
      if (bit.alive) continue;
      const angle = (Math.PI * 2 * spawned) / count;
      bit.alive = true;
      bit.x = x;
      bit.y = y;
      bit.vx = Math.cos(angle) * (42 + (spawned % 3) * 10);
      bit.vy = Math.sin(angle) * (34 + (spawned % 4) * 8);
      bit.life = 0;
      bit.max = 560;
      bit.size = 7 + (spawned % 3);
      spawned += 1;
      if (spawned >= count) break;
    }
    if (!running) {
      running = true;
      last = 0;
      raf = requestAnimationFrame(draw);
    }
  };

  const stop = () => {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    for (const bit of pool) bit.alive = false;
    ctx?.clearRect(0, 0, width, height);
  };

  resize(canvas.clientWidth || 844, canvas.clientHeight || 390);
  warm();
  return { burst, resize, warm, stop };
}
