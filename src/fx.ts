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
  let width = canvas.width;
  let height = canvas.height;
  let raf = 0;
  let last = 0;
  let slow = 0;
  let quality = lowEnd() ? 0.55 : 1;
  let running = false;

  const resize = (nextW: number, nextH: number) => {
    width = nextW;
    height = nextH;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(nextW * dpr);
    canvas.height = Math.round(nextH * dpr);
    canvas.style.width = `${nextW}px`;
    canvas.style.height = `${nextH}px`;
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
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
      const x = bit.x + bit.vx * ease;
      const y = bit.y + bit.vy * ease;
      const fade = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
      ctx.globalAlpha = Math.max(0, fade);
      ctx.fillStyle = "#fff4b0";
      ctx.beginPath();
      ctx.moveTo(x, y - bit.size);
      ctx.lineTo(x + bit.size * 0.28, y - bit.size * 0.28);
      ctx.lineTo(x + bit.size, y);
      ctx.lineTo(x + bit.size * 0.28, y + bit.size * 0.28);
      ctx.lineTo(x, y + bit.size);
      ctx.lineTo(x - bit.size * 0.28, y + bit.size * 0.28);
      ctx.lineTo(x - bit.size, y);
      ctx.lineTo(x - bit.size * 0.28, y - bit.size * 0.28);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (alive) raf = requestAnimationFrame(draw);
    else {
      running = false;
      last = 0;
    }
  };

  const burst = (x: number, y: number) => {
    if (!width || !height) resize(canvas.clientWidth || 844, canvas.clientHeight || 390);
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
  return { burst, resize, stop };
}
