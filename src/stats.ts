export type PlayColor = "red" | "yellow" | "green" | "blue";

export type PlayerStats = {
  roundsPlayed: number;
  roundsWon: number;
  matchesPlayed: number;
  matchesWon: number;
  currentStreak: number;
  bestStreak: number;
  colorCounts: Record<PlayColor, number>;
  recorded: string[];
};

const STORAGE_PREFIX = "cardtable-stats-v1:";

function emptyStats(): PlayerStats {
  return {
    roundsPlayed: 0,
    roundsWon: 0,
    matchesPlayed: 0,
    matchesWon: 0,
    currentStreak: 0,
    bestStreak: 0,
    colorCounts: { red: 0, yellow: 0, green: 0, blue: 0 },
    recorded: [],
  };
}

export function loadStats(playerId: string | null | undefined): PlayerStats {
  if (!playerId) return emptyStats();
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + playerId);
    if (!raw) return emptyStats();
    const parsed = JSON.parse(raw) as Partial<PlayerStats>;
    return {
      roundsPlayed: Number(parsed.roundsPlayed) || 0,
      roundsWon: Number(parsed.roundsWon) || 0,
      matchesPlayed: Number(parsed.matchesPlayed) || 0,
      matchesWon: Number(parsed.matchesWon) || 0,
      currentStreak: Number(parsed.currentStreak) || 0,
      bestStreak: Number(parsed.bestStreak) || 0,
      colorCounts: {
        red: Number(parsed.colorCounts?.red) || 0,
        yellow: Number(parsed.colorCounts?.yellow) || 0,
        green: Number(parsed.colorCounts?.green) || 0,
        blue: Number(parsed.colorCounts?.blue) || 0,
      },
      recorded: Array.isArray(parsed.recorded) ? parsed.recorded.slice(-60) : [],
    };
  } catch {
    return emptyStats();
  }
}

function saveStats(playerId: string, stats: PlayerStats) {
  try {
    localStorage.setItem(STORAGE_PREFIX + playerId, JSON.stringify({
      ...stats,
      recorded: stats.recorded.slice(-60),
    }));
  } catch {
    /* storage unavailable */
  }
}

export function recordColorPlay(playerId: string | null | undefined, color: string): PlayerStats {
  const cur = loadStats(playerId);
  if (!playerId) return cur;
  if (color !== "red" && color !== "yellow" && color !== "green" && color !== "blue") return cur;
  const next: PlayerStats = {
    ...cur,
    colorCounts: { ...cur.colorCounts, [color]: cur.colorCounts[color] + 1 },
  };
  saveStats(playerId, next);
  return next;
}

export function recordRoundEnd(playerId: string | null | undefined, key: string, won: boolean): PlayerStats {
  const cur = loadStats(playerId);
  if (!playerId || cur.recorded.includes(key)) return cur;
  const currentStreak = won ? cur.currentStreak + 1 : 0;
  const bestStreak = Math.max(cur.bestStreak, currentStreak);
  const next: PlayerStats = {
    ...cur,
    roundsPlayed: cur.roundsPlayed + 1,
    roundsWon: cur.roundsWon + (won ? 1 : 0),
    matchesPlayed: cur.matchesPlayed + 1,
    matchesWon: cur.matchesWon + (won ? 1 : 0),
    currentStreak,
    bestStreak,
    recorded: [...cur.recorded.slice(-59), key],
  };
  saveStats(playerId, next);
  return next;
}

export function favoriteColor(stats: PlayerStats): { color: PlayColor | null; count: number; total: number } {
  const colors: PlayColor[] = ["red", "yellow", "green", "blue"];
  let best: PlayColor | null = null;
  let count = 0;
  let total = 0;
  for (const c of colors) {
    const n = stats.colorCounts[c] || 0;
    total += n;
    if (n > count) {
      count = n;
      best = c;
    }
  }
  return { color: best, count, total };
}
