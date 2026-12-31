import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { api, writeSession } from "./api";
import { backSvg, cardSvg } from "./cards";
import { asset, pageUrl } from "./config";
import { DEFAULT_RULES, TURN_CHOICES, sortHand, type Card, type Color, type PlayerView, type Rules } from "./engine";
import { CallButtonArt, ChatIcon, DeckStack, DirectionArrows, GearIcon, MenuIcon, TimerIcon } from "./tableArt";
import { audioSettings, playSfx, setMusicOn, setMusicVol, setSfxOn, setSfxVol, syncAudioVisibility, unlockAudio } from "./audio";
import { cardPoints } from "./engine";

type Player = { id: string; username: string; email: string | null; display_name: string; is_owner: boolean; avatar_color: string };
type Seat = { id: string; name: string; color: string; seat: number; connected: boolean };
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
  opponents: { id: string; name: string; color: string; wins: number; losses: number }[];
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
};

function motionMs(base: number) {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 80 : base;
}

function FlightCard({ flight }: { flight: Flight }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const animation = node.animate(
      [
        { transform: "translate(0px, 0px) rotate(0deg) scale(0.84)", opacity: 0.15 },
        { transform: `translate(${flight.dx * 0.42 + (flight.arcX ?? -36)}px, ${flight.dy * 0.38 + (flight.arcY ?? -48)}px) rotate(${flight.rot * 0.55}deg) scale(1.05)`, opacity: 1, offset: 0.52 },
        { transform: `translate(${flight.dx}px, ${flight.dy}px) rotate(${flight.rot}deg) scale(1)`, opacity: 1 },
      ],
      { duration: flight.duration, delay: flight.delay, easing: "cubic-bezier(.16,.84,.22,1)", fill: "forwards" },
    );
    return () => animation.cancel();
  }, [flight]);
  return <div ref={ref} className="flight" style={{ left: flight.x, top: flight.y }} dangerouslySetInnerHTML={{ __html: flight.html }} />;
}

const THEMES = [
  { id: "wood", label: "Wood Table" },
  { id: "classic", label: "Classic Green" },
  { id: "midnight", label: "Midnight Casino" },
  { id: "sunset", label: "Sunset Beach" },
] as const;

const COLOR_HEX: Record<string, string> = { red: "#e10600", yellow: "#f5c400", green: "#1f9d32", blue: "#0057b8", wild: "#f5c400" };

function hashSpin(id: string, salt: number) {
  let n = salt;
  for (let i = 0; i < id.length; i++) n = (n * 33 + id.charCodeAt(i)) >>> 0;
  return n;
}

function CardFace({ card, back, className, style }: { card?: Card; back?: boolean; className?: string; style?: CSSProperties }) {
  return <div className={`card ${className ?? ""}`} style={style} dangerouslySetInnerHTML={{ __html: back || !card ? backSvg() : cardSvg(card) }} />;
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

function handLayout(count: number) {
  const cardW = count > 20 ? 44 : count > 16 ? 50 : count > 12 ? 56 : count > 9 ? 64 : count > 7 ? 72 : 82;
  const cardH = Math.round(cardW * 1.4);
  const spread = count <= 1 ? 0 : Math.min(cardW * (count > 12 ? 0.38 : count > 8 ? 0.44 : 0.5), (736 - cardW) / (count - 1));
  const handWidth = cardW + Math.max(0, count - 1) * spread;
  const handLeft = (844 - handWidth) / 2;
  const curve = count > 14 ? 2.1 : count > 9 ? 1.6 : 1.15;
  const edge = Math.max(0, (count - 1) / 2);
  const drop = edge * edge * curve * 0.16;
  const baseTop = 390 - cardH - 10 - drop;
  return { cardW, cardH, spread, handLeft, handWidth, curve, baseTop };
}

function handSpot(layout: ReturnType<typeof handLayout>, index: number, count: number) {
  const offset = index - (count - 1) / 2;
  return {
    x: layout.handLeft + index * layout.spread,
    y: layout.baseTop + offset * offset * layout.curve * 0.16,
    rot: offset * (count > 10 ? 1.3 : 2.2),
  };
}

function seatSpot(count: number, index: number) {
  if (count === 1) return { left: 391, top: 16, fan: "top" as const };
  if (count === 2) return index === 0 ? { left: 111, top: 68, fan: "left" as const } : { left: 682, top: 68, fan: "right" as const };
  if (count === 3) {
    return [
      { left: 111, top: 68, fan: "left" as const },
      { left: 391, top: 16, fan: "top" as const },
      { left: 682, top: 68, fan: "right" as const },
    ][index];
  }
  const left = 70 + index * (640 / Math.max(1, count - 1));
  return { left, top: index === 0 || index === count - 1 ? 62 : 16, fan: "top" as const };
}

export function GameApp() {
  const [scale, setScale] = useState(1);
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
  const [now, setNow] = useState(Date.now());
  const [floats, setFloats] = useState<{ id: string; text: string; x: number; y: number }[]>([]);
  const [rival, setRival] = useState(0);
  const [chatText, setChatText] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [colorFlourish, setColorFlourish] = useState(false);
  const [dealing, setDealing] = useState(false);
  const [incoming, setIncoming] = useState<string[]>([]);
  const [hideDiscard, setHideDiscard] = useState(false);
  const [popup, setPopup] = useState("");
  const [unoBubble, setUnoBubble] = useState("");
  const [arrowSpin, setArrowSpin] = useState(false);
  const [flipStarter, setFlipStarter] = useState(false);
  const [introTick, setIntroTick] = useState(0);
  const seenEvents = useRef(0);
  const endedSfx = useRef("");
  const drag = useRef<{ id: string; x: number; y: number } | null>(null);
  const prevGame = useRef<PlayerView | null>(null);
  const dealtKey = useRef("");
  const flightGen = useRef(0);
  const resumeTried = useRef(false);
  const lastTurn = useRef("");
  const tablePoll = useRef({ stop: false, inflight: Promise.resolve() });
  const shellRef = useRef<HTMLDivElement>(null);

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
      setScale(Math.min(Math.max(0, width - padX) / 844, Math.max(0, height - padY) / 390));
      document.documentElement.style.setProperty("--app-height", `${height}px`);
    };
    fit();
    window.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("scroll", fit);
    const clock = window.setInterval(() => setNow(Date.now()), 250);
    setAudio(audioSettings());
    const unlock = () => unlockAudio();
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
      window.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("scroll", fit);
      window.clearInterval(clock);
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
            if (cur && cur.code === data.code && cur.version === data.version && cur.events.at(-1)?.id === data.events.at(-1)?.id) {
              return { ...cur, seats: data.seats, rematchVotes: data.rematchVotes, status: data.status };
            }
            return data;
          });
          const fresh = data.events.filter((event) => Number(event.id) > seenEvents.current);
          if (fresh.length) {
            seenEvents.current = Math.max(seenEvents.current, ...data.events.map((event) => Number(event.id)));
            for (const event of fresh) {
              if (event.kind === "emote" || event.kind === "chat") {
                const id = `${event.id}`;
                setFloats((cur) => [...cur, { id, text: event.payload.text, x: 360, y: 168 }]);
                window.setTimeout(() => setFloats((cur) => cur.filter((item) => item.id !== id)), 1800);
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

  const game = table?.game ?? null;
  const myTurn = !!game && game.turnPlayerId === player?.id;
  const shownTheme = screen === "table" ? theme : "classic";
  const background = shownTheme === "midnight" ? asset("themes/midnight-casino.jpg") : shownTheme === "sunset" ? asset("themes/sunset-beach.jpg") : shownTheme === "wood" ? asset("themes/wood-table.svg") : asset("themes/classic-green.svg");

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
      playSfx(game.winnerIds.includes(player.id) ? "win" : "lose");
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
    const duration = motionMs(280);
    const intro = Boolean(game.readyAt && game.readyAt > Date.now());
    const sorted = sortHand(game.hand);
    const layout = handLayout(sorted.length);
    const next: Flight[] = [];
    let deal = false;
    let drawnIds: string[] = [];
    let hideTop = false;
    if (table.status === "playing" && dealtKey.current !== table.code && sorted.length && !intro) {
      dealtKey.current = table.code;
      deal = true;
      sorted.forEach((card, index) => {
        const spot = handSpot(layout, index, sorted.length);
        next.push({
          key: `deal-${card.id}`,
          html: backSvg(),
          x: 228,
          y: 70,
          dx: spot.x - 228,
          dy: spot.y - 70,
          rot: spot.rot,
          delay: motionMs(16) * index,
          duration,
        });
      });
      opponents.forEach((seat, seatIndex) => {
        const count = game.players.find((person) => person.id === seat.id)?.cardCount ?? 7;
        const spot = seatSpot(Math.max(1, opponents.length), seatIndex);
        const target = spot.fan === "left" ? { left: 196, top: 196 } : spot.fan === "right" ? { left: 636, top: 168 } : { left: Math.min(700, spot.left + 108), top: 28 };
        for (let index = 0; index < Math.min(count, 7); index += 1) {
          next.push({
            key: `deal-${seat.id}-${index}`,
            html: backSvg(),
            x: 228,
            y: 70,
            dx: target.left - 228,
            dy: target.top - 70,
            rot: (index - 3) * 3,
            delay: motionMs(16) * index,
            duration,
          });
        }
      });
    } else if (before && before.seq !== game.seq) {
      const beforeIds = new Set(before.hand.map((card) => card.id));
      const gained = sorted.filter((card) => !beforeIds.has(card.id));
      const lost = before.hand.filter((card) => !game.hand.some((item) => item.id === card.id));
      if (lost.length) {
        const played = lost[lost.length - 1];
        const old = sortHand(before.hand);
        const oldLayout = handLayout(old.length);
        const index = Math.max(0, old.findIndex((card) => card.id === played.id));
        const from = handSpot(oldLayout, index, old.length);
        hideTop = true;
        next.push({
          key: `play-${game.seq}`,
          html: cardSvg(played),
          x: from.x,
          y: from.y,
          dx: 404 - from.x,
          dy: 150 - from.y,
          rot: 16,
          delay: 0,
          duration,
        });
      } else if (before.discardTop?.id !== game.discardTop?.id && game.discardTop) {
        const seatIndex = Math.max(0, opponents.findIndex((seat) => seat.id === before.turnPlayerId));
        const spot = seatSpot(Math.max(1, opponents.length), seatIndex);
        hideTop = true;
        next.push({
          key: `opp-${game.seq}`,
          html: cardSvg(game.discardTop),
          x: spot.left,
          y: spot.top,
          dx: 404 - spot.left,
          dy: 150 - spot.top,
          rot: -12,
          delay: 0,
          duration,
        });
      }
      drawnIds = gained.map((card) => card.id);
      gained.forEach((card, order) => {
        const index = sorted.findIndex((item) => item.id === card.id);
        const spot = handSpot(layout, index, sorted.length);
        next.push({
          key: `draw-${game.seq}-${card.id}`,
          html: cardSvg(card),
          x: 228,
          y: 70,
          dx: spot.x - 228,
          dy: spot.y - 70,
          rot: spot.rot,
          delay: motionMs(24) * order,
          duration,
        });
      });
      for (const person of game.players) {
        if (person.id === player.id) continue;
        const earlier = before.players.find((item) => item.id === person.id);
        if (!earlier || person.cardCount <= earlier.cardCount) continue;
        const seatIndex = Math.max(0, opponents.findIndex((seat) => seat.id === person.id));
        const spot = seatSpot(Math.max(1, opponents.length), seatIndex);
        next.push({
          key: `oppdraw-${game.seq}-${person.id}`,
          html: backSvg(),
          x: 228,
          y: 70,
          dx: spot.left - 228,
          dy: spot.top - 70,
          rot: 8,
          delay: 0,
          duration,
        });
      }
      if (before.currentColor !== game.currentColor || (before.phase === "chooseColor" && game.phase !== "chooseColor")) {
        setColorFlourish(true);
        playSfx("wild");
        window.setTimeout(() => setColorFlourish(false), motionMs(420));
      }
      if (game.direction !== before.direction) {
        setArrowSpin(true);
        playSfx("reverse");
        window.setTimeout(() => setArrowSpin(false), motionMs(420));
      }
      if (game.pendingDraw > before.pendingDraw) {
        setPopup(`+${game.pendingDraw}`);
        playSfx("plus");
        window.setTimeout(() => setPopup(""), motionMs(1400));
      } else if (/skip/i.test(game.lastEvent) && game.lastEvent !== before.lastEvent) {
        setPopup("Skip");
        playSfx("skip");
        window.setTimeout(() => setPopup(""), motionMs(1200));
      } else if (/reverse/i.test(game.lastEvent) && game.lastEvent !== before.lastEvent) {
        setPopup("Reverse");
        window.setTimeout(() => setPopup(""), motionMs(1200));
      }
      if (lost.length) playSfx("play");
      if (gained.length) playSfx("draw");
      for (const person of game.players) {
        const earlier = before.players.find((item) => item.id === person.id);
        if (person.cardCount === 1 && earlier && earlier.cardCount !== 1) {
          setUnoBubble(person.id);
          playSfx("uno");
          window.setTimeout(() => setUnoBubble(""), 1800);
        }
        if (person.calledUno && earlier && !earlier.calledUno) {
          setUnoBubble(person.id);
          playSfx("uno");
          window.setTimeout(() => setUnoBubble(""), 1800);
        }
      }
    }
    if (!next.length) return;
    setDealing(deal);
    setIncoming(drawnIds);
    setHideDiscard(hideTop);
    setFlights(next);
    const gen = flightGen.current + 1;
    flightGen.current = gen;
    const settle = duration + motionMs(16) * Math.max(0, (deal ? sorted.length : next.length) - 1) + 40;
    window.setTimeout(() => {
      if (flightGen.current !== gen) return;
      setFlights([]);
      setDealing(false);
      setIncoming([]);
      setHideDiscard(false);
    }, settle);
    if (deal) playSfx("deal");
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

  async function tableAction(body: Record<string, unknown>) {
    if (!table) return;
    try {
      const data = await api("table.action", { code: table.code, ...body });
      if (data.code) setTable(data);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Move failed");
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

  function playCard(card: Card) {
    if (!game) return;
    const jumping = game.rules.jumpIn && game.turnPlayerId !== player?.id && game.playableIds.includes(card.id);
    if (jumping) {
      playSfx("play");
      tableAction({ action: "play", move: { type: "jumpIn", cardId: card.id } });
      return;
    }
    if (!game.playableIds.includes(card.id)) {
      setLift(card.id);
      window.setTimeout(() => setLift((cur) => (cur === card.id ? null : cur)), 280);
      return;
    }
    const group = game.phase === "drawn"
      ? [card.id]
      : game.rules.identical
        ? game.hand.filter((item) => item.color === card.color && item.rank === card.rank).map((item) => item.id)
        : game.rules.sameNumber && card.color !== "wild"
          ? game.hand.filter((item) => item.rank === card.rank && item.color !== "wild").map((item) => item.id)
          : [card.id];
    const cardIds = group.includes(card.id) ? [card.id, ...group.filter((id) => id !== card.id)] : [card.id];
    playSfx("play");
    tableAction({ action: "play", move: { type: "play", cardIds } });
  }

  function finishCardGesture(card: Card, clientX: number, clientY: number) {
    const start = drag.current;
    drag.current = null;
    setLift(null);
    if (!start || start.id !== card.id) return;
    const dx = clientX - start.x;
    const dy = start.y - clientY;
    const travel = Math.hypot(dx, clientY - start.y);
    if (travel > 42 && Math.abs(dx) > Math.abs(dy) + 8) return;
    playCard(card);
  }

  function onCardPointerDown(card: Card, event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Safari can reject capture */ }
    drag.current = { id: card.id, x: event.clientX, y: event.clientY };
    setLift(card.id);
  }

  function onCardPointerUp(card: Card, event: ReactPointerEvent<HTMLDivElement>) {
    finishCardGesture(card, event.clientX, event.clientY);
  }

  const matchLeft = game?.matchDeadline ? Math.max(0, game.matchDeadline - now) : null;
  const turnLeft = game?.turnDeadline ? Math.max(0, game.turnDeadline - now) : null;
  const clock = matchLeft ?? turnLeft;
  const clockText = clock == null ? "" : `${String(Math.floor(clock / 60000)).padStart(2, "0")}:${String(Math.floor((clock % 60000) / 1000)).padStart(2, "0")}`;
  const turnLeftSeconds = turnLeft == null ? null : Math.ceil(turnLeft / 1000);
  const turnLimit = game ? (game.rules.turnSeconds || (game.rules.fastTimer ? 5 : 0)) * 1000 : 0;
  const turnProgress = turnLimit && turnLeft != null ? Math.max(0, Math.min(1, turnLeft / turnLimit)) : 0;

  useEffect(() => {
    if (!game?.readyAt) return;
    const wait = Math.max(0, game.readyAt - Date.now());
    const id = window.setTimeout(() => {
      setIntroTick((value) => value + 1);
      setFlipStarter(true);
      window.setTimeout(() => setFlipStarter(false), motionMs(420));
    }, wait + 30);
    return () => window.clearTimeout(id);
  }, [game?.readyAt]);
  const counting = Boolean(game?.readyAt && game.readyAt > now);
  const countLabel = !game?.readyAt || game.readyAt <= now ? "" : game.readyAt - now > 1860 ? "3" : game.readyAt - now > 930 ? "2" : "1";
  const openingDeal = Boolean(game && table?.status === "playing" && (counting || dealtKey.current !== table.code));
  const hand = sortHand(game?.hand ?? []);
  const layout = handLayout(hand.length);
  const { cardW, cardH } = layout;
  const aim = (() => {
    if (!game || !player || !table) return 0;
    if (game.turnPlayerId === player.id) return 90;
    const index = opponents.findIndex((seat) => seat.id === game.turnPlayerId);
    const spot = seatSpot(Math.max(1, opponents.length), Math.max(0, index));
    return Math.atan2(spot.top + 30 - 198, spot.left + 30 - 430) * 180 / Math.PI;
  })();
  const rivalRow = lobby?.opponents[Math.min(rival, Math.max(0, (lobby?.opponents.length ?? 1) - 1))];

  function refreshAudio() {
    setAudio(audioSettings());
  }

  return (
    <>
      <div className="shell" ref={shellRef}>
        <div className="stage-slot" style={{ width: 844 * scale, height: 390 * scale }}>
        <div className={`stage theme-${shownTheme}`} style={{ transform: `scale(${scale})` }} data-screen={screen}>
          <img className="bg" src={background} alt="" />
          {(screen === "lobby" || screen === "rules" || screen === "auth") && <div className="dim" />}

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
                  <button className="btn bluebtn mini" onClick={() => setAudioOpen(true)}>Audio</button>
                  <button className="btn bluebtn mini" data-testid="change-password" onClick={() => { setPasswordOpen(true); setError(""); }}>Password</button>
                  <button className="btn bluebtn mini" onClick={async () => { await api("auth.logout"); writeSession(""); setPlayer(null); setScreen("auth"); }}>Sign out</button>
                  <div className="profile"><div className="avatar" style={{ width: 34, height: 34, background: player.avatar_color, fontSize: 18 }}>{player.display_name.slice(0, 1)}</div><span>Signed in as {player.display_name}</span></div>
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
                  <div className="scoreperson"><div className="avatar" style={{ width: 48, height: 48, background: player.avatar_color, fontSize: 26 }}>{player.display_name.slice(0, 1)}</div>{player.display_name}</div>
                  <div className="bigscore">{rivalRow?.wins ?? 0}<span>:</span>{rivalRow?.losses ?? 0}</div>
                  <div className="scoreperson"><div className="avatar" style={{ width: 48, height: 48, background: rivalRow?.color ?? "#d94d86", fontSize: 26 }}>{(rivalRow?.name ?? "?").slice(0, 1)}</div>{rivalRow?.name ?? "No rival yet"}</div>
                </div>
                <div className="wl"><div className="wins"><b>{lobby?.wins ?? 0}</b>Your wins</div><div className="losses"><b>{lobby?.losses ?? 0}</b>Your losses</div></div>
                <div className="recentmini">
                  {(lobby?.recent.length ? lobby.recent.slice(0, 2) : []).map((row, i) => (
                    <p key={row.id}><span>{i === 0 ? "Last match" : "Previous match"} · {row.players} players</span><b>{row.won ? "You won" : row.winner ? `${row.winner} won` : "Tie"}</b></p>
                  ))}
                  {!lobby?.recent.length && <p><span>No matches yet</span><b>—</b></p>}
                </div>
              </section>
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
                <div>{RULE_ROWS.slice(0, 4).map((row) => <Rule key={String(row.key)} row={row} on={Boolean(rules[row.key])} onToggle={() => setRules({ ...rules, [row.key]: !rules[row.key] })} />)}</div>
                <div>{RULE_ROWS.slice(4).map((row) => <Rule key={String(row.key)} row={row} on={Boolean(rules[row.key])} onToggle={() => setRules({ ...rules, [row.key]: !rules[row.key] })} />)}</div>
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
                      <div className="avatar" style={{ background: seat.color }}>{seat.name.slice(0, 1)}</div>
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
              <div className="timer"><TimerIcon /><span data-testid="clock">{clockText || "—"}</span>{turnLeftSeconds != null && matchLeft != null && <em>{turnLeftSeconds}s</em>}</div>
              <button className="settings" onClick={() => setMenu((v) => !v)} aria-label="Settings"><GearIcon /></button>
              {opponents.map((seat, index) => {
                const spot = seatSpot(opponents.length, index);
                const info = game.players.find((p) => p.id === seat.id);
                const cards = info?.cardCount ?? 0;
                const active = game.turnPlayerId === seat.id;
                const shown = Math.min(cards, 8);
                return (
                  <div key={seat.id}>
                    <div className={`oppfan fan-${spot.fan}${dealing || openingDeal ? " dealing" : ""}`} style={spot.fan === "top" ? { left: Math.min(690, spot.left + 98), top: 22 } : undefined}>
                      {Array.from({ length: shown }, (_, cardIndex) => (
                        <CardFace key={cardIndex} back style={{ width: 34, height: 49, left: cardIndex * (spot.fan === "top" ? 16 : 14), top: spot.fan === "top" ? Math.abs(cardIndex - (shown - 1) / 2) * 1.4 : 0, transform: spot.fan === "top" ? `rotate(${(cardIndex - (shown - 1) / 2) * 4}deg)` : undefined, zIndex: cardIndex }} />
                      ))}
                    </div>
                    <div className="player" style={{ left: spot.left, top: spot.top }}>
                      <div className={`avwrap ${active ? "active" : ""}`} style={{ ["--s" as string]: "62px", ["--p" as string]: String(turnProgress) }}>
                        {active && turnLimit > 0 && !counting && <div className="turnring" />}
                        <div className="avatar" style={{ width: 62, height: 62, background: `radial-gradient(circle at 40% 25%, #ffffff55, ${seat.color})`, fontSize: 32 }}>{seat.name.slice(0, 1)}</div>
                        <div className="badge">{cards}</div>
                        {active && turnLeftSeconds != null && !counting && <div className="turnpip">{turnLeftSeconds}</div>}
                        {unoBubble === seat.id && <div className="unobubble">UNO!</div>}
                      </div>
                      <div className="nametag"><span>{seat.name}{seat.connected ? "" : " · away"}</span></div>
                    </div>
                  </div>
                );
              })}
              <div className="player self" style={{ left: 108, top: 304 }}>
                <div className={`avwrap ${myTurn ? "active" : ""}`} style={{ ["--s" as string]: "58px", ["--p" as string]: String(turnProgress) }}>
                  {myTurn && turnLimit > 0 && !counting && <div className="turnring" />}
                  <div className="avatar" style={{ width: 58, height: 58, background: `radial-gradient(circle at 40% 25%, #ffffff55, ${player.avatar_color})`, fontSize: 28 }}>{player.display_name.slice(0, 1)}</div>
                  {myTurn && turnLeftSeconds != null && !counting && <div className="turnpip">{turnLeftSeconds}</div>}
                  {unoBubble === player.id && <div className="unobubble">UNO!</div>}
                </div>
                <div className="nametag"><span>{player.display_name}</span></div>
              </div>
              <button className="deckbtn" data-testid="deck" onClick={() => { if (game.readyAt > Date.now()) return; if (game.phase === "drawn" && game.rules.mustPlayDrawn !== false) return; playSfx("draw"); tableAction({ action: "play", move: { type: game.phase === "drawn" ? "pass" : "draw" } }); }} aria-label="Draw deck">
                <DeckStack />
              </button>
              <div className={`arrows ${arrowSpin ? "swoosh" : ""}`}><DirectionArrows direction={game.direction} aim={aim} /></div>
              <div className="colorglo" style={{ background: `radial-gradient(circle, ${COLOR_HEX[game.currentColor] ?? "#f5c400"}aa 0%, transparent 70%)` }} />
              <div className={`discard ${flipStarter ? "flipin" : ""} ${counting ? "waiting" : ""}`}>
                {Array.from({ length: Math.min(Math.max(game.discardCount - 1, 0), 4) }, (_, index) => {
                  const spin = hashSpin(game.discardTop.id, index + 3);
                  const rot = (spin % 36) - 18;
                  const left = 16 + (spin % 17) - 8;
                  const top = 8 + ((spin >> 3) % 15) - 7;
                  return <CardFace key={index} back className="disc under" style={{ width: 58, height: 84, left, top, transform: `rotate(${rot}deg)`, opacity: hideDiscard || counting ? 0 : 0.95, zIndex: index }} />;
                })}
                <CardFace card={game.discardTop} className="disc" style={{ width: 64, height: 93, left: 26, top: 6, transform: `rotate(${(hashSpin(game.discardTop.id, 9) % 22) - 11}deg)`, opacity: hideDiscard || counting ? 0 : 1, zIndex: 6 }} />
              </div>
              {counting && <div className="countdown" data-testid="countdown">{countLabel}</div>}
              {popup && game.phase !== "chooseColor" && game.phase !== "challenge" && <div className="pilepop">{popup}</div>}
              {game.lastEvent && !counting && !popup && game.phase !== "chooseColor" && game.phase !== "challenge" && game.phase !== "ended" && <div className="toast">{game.lastEvent}</div>}
              <button className="chat" onClick={() => setEmotes((v) => !v)}><ChatIcon />Chat</button>
              <button className="call" data-testid="call-uno" onClick={() => tableAction({ action: "play", move: { type: "callUno" } })} aria-label="Call last card">
                <CallButtonArt />
              </button>
              {game.unoVulnerableId && game.unoVulnerableId !== player.id && (
                <button className="btn yellow catch" data-testid="catch-uno" onClick={() => tableAction({ action: "play", move: { type: "catchUno", targetId: game.unoVulnerableId } })}>Catch</button>
              )}
              <button className="menubtn" onClick={() => setMenu((v) => !v)} aria-label="Table menu"><MenuIcon /></button>
              <div className={`hand ${dealing || openingDeal ? "dealing" : ""}`} data-testid="hand" data-phase={game.phase} data-turn={game.turnPlayerId} data-you={player.id} data-drawn={game.drawnCardId ?? ""} data-ready={counting ? "0" : "1"}>
                {hand.map((card, index) => {
                  const spot = handSpot(layout, index, hand.length);
                  const playable = game.playableIds.includes(card.id);
                  const drawn = game.drawnCardId === card.id;
                  const raised = myTurn && (playable || drawn);
                  const dim = myTurn && !playable && !drawn;
                  const top = spot.y - (raised ? 12 : 0) + (dim ? 8 : 0) - (lift === card.id ? 6 : 0);
                  return (
                    <div
                      key={card.id}
                      data-card-id={card.id}
                      data-playable={playable ? "1" : "0"}
                      data-drawn={drawn ? "1" : "0"}
                      className={`card ${playable ? "playable" : ""} ${drawn ? "drawn" : ""} ${dim ? "dimmed" : ""} ${lift === card.id ? "lift" : ""}`}
                      style={{ width: cardW, height: cardH, left: 0, top: 0, zIndex: raised ? 40 + index : index + 1, opacity: dealing || openingDeal || incoming.includes(card.id) ? 0 : dim ? 0.42 : 1, transform: `translate(${spot.x}px, ${top}px) rotate(${spot.rot}deg)` }}
                      onPointerDown={(event) => onCardPointerDown(card, event)}
                      onPointerUp={(event) => onCardPointerUp(card, event)}
                      onPointerCancel={(event) => finishCardGesture(card, event.clientX, event.clientY)}
                      dangerouslySetInnerHTML={{ __html: cardSvg(card) }}
                    />
                  );
                })}
              </div>
              {flights.map((flight) => <FlightCard key={flight.key} flight={flight} />)}
              {game.phase === "drawn" && myTurn && <div className="drawnhint">Play the highlighted card</div>}
              {floats.map((item) => <div className="float" key={item.id} style={{ left: item.x, top: item.y }}>{item.text}</div>)}
              {error && <div className="toast errtoast">{error}</div>}

              {game.phase === "chooseColor" && game.turnPlayerId === player.id && !counting && (
                <div className="wildpick" data-testid="wild-picker">
                  {(["red", "yellow", "green", "blue"] as Color[]).map((color) => <button key={color} className={`diamond ${color}`} data-color={color} aria-label={color} onClick={() => tableAction({ action: "play", move: { type: "chooseColor", color } })} />)}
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
              {(table.status === "finished" || game.phase === "ended") && (
                <div className="roundover" data-testid="round-over">
                  <div className="podium">
                    <div className="winbanner">{game.winnerIds.includes(player.id) ? "YOU WIN" : "ROUND OVER"}</div>
                    <p>{game.scores?.filter((row) => game.winnerIds.includes(row.id)).map((row) => row.name).join(", ") || game.lastEvent}</p>
                    <div className="colors">
                      <button className="btn yellow" data-testid="rematch" onClick={() => tableAction({ action: "rematch" })}>{table.rematchVotes.includes(player.id) ? "Waiting" : "Rematch"}</button>
                      <button className="btn bluebtn" data-testid="to-lobby" onClick={() => leaveTable()}>Lobby</button>
                    </div>
                  </div>
                  <div className="receipt">
                    <h2>Cards left</h2>
                    {(game.scores ?? []).filter((row) => !game.winnerIds.includes(row.id)).map((row) => (
                      <div key={row.id} className="receiptrow">
                        <strong>{row.name}</strong>
                        {(row.hand ?? []).map((card) => <span key={card.id}>{card.color === "wild" ? "" : `${card.color[0].toUpperCase()}${card.color.slice(1)} `}{card.rank === "draw2" ? "+2" : card.rank === "wild4" ? "+4" : card.rank === "wild" ? "Wild" : card.rank === "skip" ? "Skip" : card.rank === "reverse" ? "Reverse" : card.rank} · {cardPoints(card)} pts</span>)}
                        <b>{row.points} pts</b>
                      </div>
                    ))}
                    {!game.scores?.some((row) => !game.winnerIds.includes(row.id)) && <p>No cards left to score.</p>}
                  </div>
                </div>
              )}
              {menu && (
                <div className="overlay" onClick={() => setMenu(false)}><div className="dialog" onClick={(e) => e.stopPropagation()}>
                  <h2>Table</h2>
                  <div className="colors">
                    {THEMES.map((item) => <button key={item.id} className="btn bluebtn" onClick={() => { if (table.hostId === player.id) tableAction({ action: "theme", theme: item.id }); setMenu(false); }}>{item.label}</button>)}
                  </div>
                  <div className="colors">
                    <button className="btn yellow" onClick={() => setAudioOpen(true)}>Audio</button>
                    <button className="btn bluebtn" onClick={() => leaveTable()}>Lobby</button>
                  </div>
                </div></div>
              )}
              {audioOpen && (
                <div className="overlay" onClick={() => setAudioOpen(false)}><div className="dialog audiodialog" onClick={(e) => e.stopPropagation()}>
                  <h2>Audio</h2>
                  <label className="audiorow"><span>Music</span><button className={`switch ${audio.musicOn ? "on" : ""}`} data-testid="music-toggle" onClick={() => { unlockAudio(); setMusicOn(!audio.musicOn); refreshAudio(); }} /><input type="range" min="0" max="1" step="0.05" value={audio.musicVol} onChange={(e) => { setMusicVol(Number(e.target.value)); refreshAudio(); }} /></label>
                  <label className="audiorow"><span>Sound</span><button className={`switch ${audio.sfxOn ? "on" : ""}`} data-testid="sfx-toggle" onClick={() => { unlockAudio(); setSfxOn(!audio.sfxOn); refreshAudio(); }} /><input type="range" min="0" max="1" step="0.05" value={audio.sfxVol} onChange={(e) => { setSfxVol(Number(e.target.value)); refreshAudio(); }} /></label>
                  <button className="btn yellow" onClick={() => setAudioOpen(false)}>Done</button>
                </div></div>
              )}
              {emotes && (
                <div className="overlay" onClick={() => setEmotes(false)}><div className="dialog" onClick={(e) => e.stopPropagation()}>
                  <h2>Chat</h2>
                  <div className="emotes">{["😀", "😂", "😎", "😮", "👍", "🎉"].map((face) => <button key={face} style={{ fontSize: 28 }} onClick={() => { tableAction({ action: "emote", text: face }); setEmotes(false); }}>{face}</button>)}</div>
                  <form className="chatform" onSubmit={(e) => { e.preventDefault(); if (chatText.trim()) { tableAction({ action: "chat", text: chatText.trim() }); setChatText(""); setEmotes(false); } }}>
                    <input value={chatText} onChange={(e) => setChatText(e.target.value)} maxLength={40} placeholder="Short message" />
                    <button className="btn yellow">Send</button>
                  </form>
                </div></div>
              )}
            </>
          )}
        </div>
        </div>
      </div>
    </>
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
