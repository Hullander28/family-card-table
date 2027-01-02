import type { Card, Color } from "./engine";

const COL: Record<Color, string> = {
  red: "#e10600",
  yellow: "#f5c400",
  green: "#1f9d32",
  blue: "#0057b8",
};

let uid = 0;
const cardCache = new Map<string, string>();
let backCache = "";

export function cardLabel(card: Card) {
  if (card.rank === "draw2") return "+2";
  if (card.rank === "wild4") return "+4";
  if (card.rank === "wild") return "Wild";
  if (card.rank === "skip") return "Skip";
  if (card.rank === "reverse") return "Reverse";
  if (card.rank === "discardAll") return "All";
  return card.rank;
}

function numeral(text: string, x: number, y: number, size: number, fill: string) {
  return `<text x="${x}" y="${y}" text-anchor="middle" font-family="Poppins, Nunito, sans-serif" font-weight="900" font-style="italic" font-size="${size}" fill="${fill}" stroke="#1a1a1a" stroke-width="${size > 30 ? 5 : 3.2}" paint-order="stroke" stroke-linejoin="round">${text}</text>`;
}

function actionIcon(card: Card, color: string) {
  if (card.rank === "skip") {
    return `<circle cx="50" cy="74" r="18" fill="none" stroke="#1a1a1a" stroke-width="7"/><circle cx="50" cy="74" r="18" fill="none" stroke="${color}" stroke-width="4.5"/><path d="M37 87L63 61" stroke="#1a1a1a" stroke-width="7" stroke-linecap="round"/><path d="M37 87L63 61" stroke="${color}" stroke-width="4.5" stroke-linecap="round"/>`;
  }
  if (card.rank === "reverse") {
    return `<g fill="${color}" stroke="#1a1a1a" stroke-width="2.4" stroke-linejoin="round"><path d="M28 78C26 58 46 50 60 58L63 50L74 66L56 70L58 63C48 58 36 64 37 78Z"/><path d="M72 70C74 90 54 98 40 90L37 98L26 82L44 78L42 85C52 90 64 84 63 70Z"/></g>`;
  }
  if (card.rank === "draw2") {
    return `<g transform="rotate(-16 50 74)"><rect x="30" y="50" width="26" height="38" rx="3" fill="#fff" stroke="#1a1a1a" stroke-width="1.6"/><rect x="33" y="53" width="20" height="32" rx="2" fill="${color}"/><rect x="44" y="58" width="26" height="38" rx="3" fill="#fff" stroke="#1a1a1a" stroke-width="1.6"/><rect x="47" y="61" width="20" height="32" rx="2" fill="${color}"/></g>${numeral("+2", 50, 104, 16, color)}`;
  }
  const label = card.rank;
  const size = 54;
  const bar = label === "6" || label === "9" ? `<path d="M34 108H66" stroke="${color}" stroke-width="4" stroke-linecap="round"/>` : "";
  return `${numeral(label, 50, 92, size, color)}${bar}`;
}

function cornerIndex(card: Card, color: string) {
  if (card.rank === "skip") {
    return `<g transform="translate(17 20)"><circle r="8" fill="none" stroke="#fff" stroke-width="2.4"/><path d="M-5 5L5-5" stroke="#fff" stroke-width="2.4"/></g>`;
  }
  if (card.rank === "reverse") {
    return `<g transform="translate(17 20)" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"><path d="M-5 1C-4-5 4-5 5-1"/><path d="M5-4V-1H2"/><path d="M5-1C4 5-4 5-5 1"/><path d="M-5 4V1H-2"/></g>`;
  }
  const label = card.rank === "draw2" ? "+2" : card.rank;
  const size = label.length > 1 ? 13 : 16;
  return `<text x="17" y="26" text-anchor="middle" font-family="Poppins, Nunito, sans-serif" font-weight="900" font-style="italic" font-size="${size}" fill="#fff" stroke="#1a1a1a" stroke-width="2.4" paint-order="stroke">${label}</text>`;
}

function discardIcon(scale = 1) {
  return `<g transform="scale(${scale})" fill="#fff" stroke="#fff" stroke-linejoin="round">
    <rect x="-16" y="-20" width="13" height="20" rx="1.6" transform="rotate(-22)" fill="#fff" stroke="none"/>
    <rect x="-6.5" y="-22" width="13" height="20" rx="1.6" fill="#fff" stroke="none"/>
    <rect x="3" y="-20" width="13" height="20" rx="1.6" transform="rotate(22)" fill="#fff" stroke="none"/>
    <path d="M0 -2v14" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M-6 8L0 16L6 8" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M-14 20H14" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>
  </g>`;
}

export function cardSvg(card: Card) {
  const cached = cardCache.get(card.id);
  if (cached) return cached;
  const html = renderCard(card);
  cardCache.set(card.id, html);
  return html;
}

function renderCard(card: Card) {
  if (card.rank === "discardAll" && card.color !== "wild") {
    const color = COL[card.color];
    const corner = `<g transform="translate(16 22)">${discardIcon(0.42)}</g>`;
    const bottom = `<g transform="rotate(180 50 72.5)">${corner}</g>`;
    return `<svg viewBox="0 0 100 145" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="98" height="143" rx="10" fill="#fffdf6"/><rect x="5" y="5" width="90" height="135" rx="8" fill="${color}"/><g transform="translate(50 68)">${discardIcon(1.15)}</g>${corner}${bottom}</svg>`;
  }
  if (card.color === "wild") {
    const clip = `w${++uid}`;
    const corner = card.rank === "wild4"
      ? `<text x="18" y="26" text-anchor="middle" font-family="Poppins, Nunito, sans-serif" font-weight="900" font-style="italic" font-size="14" fill="#fff" stroke="#111" stroke-width="2.6" paint-order="stroke">+4</text>`
      : `<g transform="translate(9 10)"><rect width="10" height="10" rx="2" fill="#e10600"/><rect x="11" width="10" height="10" rx="2" fill="#0057b8"/><rect y="11" width="10" height="10" rx="2" fill="#f5c400"/><rect x="11" y="11" width="10" height="10" rx="2" fill="#1f9d32"/></g>`;
    const plus = card.rank === "wild4" ? numeral("+4", 50, 84, 28, "#fff") : "";
    const bottom = `<g transform="rotate(180 50 72.5)">${corner}</g>`;
    return `<svg viewBox="0 0 100 145" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="98" height="143" rx="10" fill="#fffdf6"/><rect x="5" y="5" width="90" height="135" rx="8" fill="#141414"/><g transform="rotate(32 50 73)"><clipPath id="${clip}"><ellipse cx="50" cy="73" rx="28" ry="50"/></clipPath><g clip-path="url(#${clip})"><rect x="16" y="14" width="34" height="60" fill="#e10600"/><rect x="50" y="14" width="34" height="60" fill="#0057b8"/><rect x="16" y="73" width="34" height="60" fill="#f5c400"/><rect x="50" y="73" width="34" height="60" fill="#1f9d32"/></g><ellipse cx="50" cy="73" rx="28" ry="50" fill="none" stroke="#fff" stroke-width="3.2"/><ellipse cx="50" cy="73" rx="28" ry="50" fill="none" stroke="#111" stroke-width="1.2"/></g>${plus}${corner}${bottom}</svg>`;
  }
  const color = COL[card.color];
  const corner = cornerIndex(card, color);
  const bottom = `<g transform="rotate(180 50 72.5)">${corner}</g>`;
  return `<svg viewBox="0 0 100 145" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="98" height="143" rx="10" fill="#fffdf6"/><rect x="5.5" y="5.5" width="89" height="134" rx="7.5" fill="${color}"/><ellipse cx="50" cy="73" rx="30" ry="52" transform="rotate(28 50 73)" fill="#fff"/><ellipse cx="50" cy="73" rx="30" ry="52" transform="rotate(28 50 73)" fill="none" stroke="#1a1a1a" stroke-width="1.4"/>${actionIcon(card, color)}${corner}${bottom}</svg>`;
}

export function backSvg() {
  if (!backCache) backCache = `<svg viewBox="0 0 100 145" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="98" height="143" rx="10" fill="#fffdf6"/><rect x="5" y="5" width="90" height="135" rx="8" fill="#141414"/><ellipse cx="50" cy="72" rx="30" ry="48" transform="rotate(32 50 72)" fill="#e10600"/><ellipse cx="50" cy="72" rx="30" ry="48" transform="rotate(32 50 72)" fill="none" stroke="#fff" stroke-width="2.4"/><g transform="rotate(-22 50 73)"><text x="51" y="84" text-anchor="middle" font-family="Lilita One, sans-serif" font-size="36" fill="#1a1a1a">UNO</text><text x="49" y="82" text-anchor="middle" font-family="Lilita One, sans-serif" font-size="36" fill="#ffe14a" stroke="#1a1a1a" stroke-width="2.4" paint-order="stroke">UNO</text></g></svg>`;
  return backCache;
}

let backUrlCache = "";

export function backUrl() {
  if (!backUrlCache) backUrlCache = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(backSvg())}`;
  return backUrlCache;
}

export function warmBackImage() {
  if (typeof Image === "undefined") return;
  const img = new Image();
  img.src = backUrl();
  void img.decode?.().catch(() => undefined);
}

const svgUrls = new Map<string, string>();

export function svgUrl(html: string) {
  const cached = svgUrls.get(html);
  if (cached) return cached;
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(html)}`;
  svgUrls.set(html, url);
  return url;
}

export function warmCardImages(cards: Card[]) {
  if (typeof Image === "undefined") return;
  for (const card of cards) {
    const img = new Image();
    img.src = svgUrl(cardSvg(card));
    void img.decode?.().catch(() => undefined);
  }
}

/*
 * Pre-rasterized card bitmaps for flying cards. An SVG background can be re-rasterized
 * whenever the card's scale or 3D tilt changes; a bitmap is rasterized once (off the
 * critical path) and then only transformed by the compositor.
 */
const bitmapUrls = new Map<string, string>();
const bitmapPending = new Set<string>();

function bitmapScale() {
  const dpr = typeof window === "undefined" ? 2 : window.devicePixelRatio || 1;
  return Math.min(4, Math.max(2, dpr));
}

export function cardBitmap(html: string): string | null {
  return bitmapUrls.get(html) ?? null;
}

export function prepareCardBitmap(html: string) {
  if (typeof document === "undefined" || bitmapUrls.has(html) || bitmapPending.has(html)) return;
  bitmapPending.add(html);
  const img = new Image();
  img.decoding = "async";
  img.src = html === backSvg() ? backUrl() : svgUrl(html);
  const draw = () => {
    try {
      const scale = bitmapScale();
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(64 * scale);
      canvas.height = Math.round(92 * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      bitmapUrls.set(html, canvas.toDataURL("image/png"));
    } catch { /* keep the SVG fallback */ }
    bitmapPending.delete(html);
  };
  const ready = img.decode ? img.decode() : new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("decode")); });
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  Promise.all([ready, fonts?.ready ?? Promise.resolve()]).then(draw, () => bitmapPending.delete(html));
}

export function warmCardBitmaps(cards: Card[]) {
  prepareCardBitmap(backSvg());
  for (const card of cards) prepareCardBitmap(cardSvg(card));
}
