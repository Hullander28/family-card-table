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
export function syncAudioVisibility() {
  loaded?.syncAudioVisibility();
}
