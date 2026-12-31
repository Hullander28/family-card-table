import { asset } from "./config";

export const AVATAR_IDS = [
  "steven",
  "britt",
  "hunter",
  "hoodie",
  "fox",
  "bulldog",
  "raccoon",
  "owl",
  "deer",
  "bear",
  "gi-man",
  "sunhat",
  "lion",
  "tiger",
] as const;

export type AvatarId = (typeof AVATAR_IDS)[number];

const ALLOWED = new Set<string>(AVATAR_IDS);
const decoded = new Set<string>();

export function isAvatarId(value: string | null | undefined): value is AvatarId {
  return Boolean(value && ALLOWED.has(value));
}

export function avatarSrc(id: string, cssPx: number) {
  const need = cssPx * Math.min(2, typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);
  return asset(`avatars/${need <= 128 ? `${id}-128` : id}.webp`);
}

export function decodeAvatar(id: string, cssPx: number) {
  if (!isAvatarId(id) || typeof Image === "undefined") return;
  const src = avatarSrc(id, cssPx);
  if (decoded.has(src)) return;
  decoded.add(src);
  const img = new Image();
  img.decoding = "async";
  img.src = src;
  void img.decode?.().catch(() => undefined);
}

export function preloadAvatars(ids: Array<string | null | undefined>, cssPx: number) {
  for (const id of ids) {
    if (id) decodeAvatar(id, cssPx);
  }
}
