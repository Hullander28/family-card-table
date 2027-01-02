type AudioModule = typeof import("./audio");

let loaded: AudioModule | null = null;
let loading: Promise<AudioModule> | null = null;
const queued: Parameters<AudioModule["playSfx"]>[0][] = [];

export function loadAudio() {
  if (loaded) return Promise.resolve(loaded);
  if (!loading) {
    loading = import("./audio").then((mod) => {
      loaded = mod;
      for (const kind of queued.splice(0)) mod.playSfx(kind);
      return mod;
    });
  }
  return loading;
}

export function playSfx(kind: Parameters<AudioModule["playSfx"]>[0]) {
  if (loaded) loaded.playSfx(kind);
  else queued.push(kind);
}

export function vibrate(kind: "land" | "uno" | "win") {
  if (loaded) {
    loaded.vibrate(kind);
    return;
  }
  try {
    if (localStorage.getItem("card-table-vibe") === "0") return;
    if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
    if (kind === "land") navigator.vibrate(14);
    else if (kind === "uno") navigator.vibrate([25, 45, 35]);
    else if (kind === "win") navigator.vibrate([30, 50, 30, 50, 70]);
  } catch {
    /* fail silently on unsupported browsers */
  }
}

export function unlockAudio() {
  void loadAudio().then((mod) => mod.unlockAudio());
}

export function warmAudio() {
  void loadAudio().then((mod) => mod.warmAudio());
}

export function audioSettings() {
  return loaded?.audioSettings() ?? {
    musicOn: localStorage.getItem("card-table-music") !== "0",
    sfxOn: localStorage.getItem("card-table-sfx") !== "0" && localStorage.getItem("card-table-muted") !== "1",
    musicVol: Number(localStorage.getItem("card-table-music-vol") ?? "0.45"),
    sfxVol: Number(localStorage.getItem("card-table-sfx-vol") ?? "0.7"),
    vibeOn: localStorage.getItem("card-table-vibe") !== "0",
  };
}

export function setMusicOn(on: boolean) {
  void loadAudio().then((mod) => mod.setMusicOn(on));
}
export function setMusicVol(value: number) {
  void loadAudio().then((mod) => mod.setMusicVol(value));
}
export function setSfxOn(on: boolean) {
  void loadAudio().then((mod) => mod.setSfxOn(on));
}
export function setSfxVol(value: number) {
  void loadAudio().then((mod) => mod.setSfxVol(value));
}
export function setVibeOn(on: boolean) {
  try { localStorage.setItem("card-table-vibe", on ? "1" : "0"); } catch { /* ignore */ }
  void loadAudio().then((mod) => mod.setVibeOn(on));
}
export function syncAudioVisibility() {
  loaded?.syncAudioVisibility();
}
