export type Color = "red" | "yellow" | "green" | "blue";
export type Rank =
  | "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9"
  | "skip" | "reverse" | "draw2" | "discardAll" | "wild" | "wild4";

export type Card = {
  id: string;
  color: Color | "wild";
  rank: Rank;
};

export type TurnSeconds = 0 | 5 | 10 | 15 | 30;

export type Rules = {
  fastTimer: boolean;
  turnSeconds: TurnSeconds;
  matchLimit: boolean;
  stackDraw: boolean;
  identical: boolean;
  challenge: boolean;
  jumpIn: boolean;
  zeroSeven: boolean;
  sameNumber: boolean;
  mustPlayDrawn: boolean;
  discardAll: boolean;
};

export const TURN_CHOICES: TurnSeconds[] = [0, 5, 10, 15, 30];

export const DEFAULT_RULES: Rules = {
  fastTimer: true,
  turnSeconds: 30,
  matchLimit: true,
  stackDraw: true,
  identical: true,
  challenge: true,
  jumpIn: false,
  zeroSeven: false,
  sameNumber: false,
  mustPlayDrawn: true,
  discardAll: true,
};

const COLOR_ORDER: Record<Color | "wild", number> = { red: 0, yellow: 1, green: 2, blue: 3, wild: 4 };
const RANK_ORDER: Record<Rank, number> = {
  "0": 0, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9,
  skip: 10, reverse: 11, draw2: 12, discardAll: 13, wild: 14, wild4: 15,
};

export function sortHand(hand: Card[]): Card[] {
  return hand.slice().sort((a, b) => COLOR_ORDER[a.color] - COLOR_ORDER[b.color] || RANK_ORDER[a.rank] - RANK_ORDER[b.rank] || a.id.localeCompare(b.id));
}

export function turnLimitMs(rules: Pick<Rules, "turnSeconds" | "fastTimer">) {
  if (rules.turnSeconds === 0 || rules.turnSeconds === 5 || rules.turnSeconds === 10 || rules.turnSeconds === 15 || rules.turnSeconds === 30) {
    return rules.turnSeconds * 1000;
  }
  return rules.fastTimer === false ? 0 : 5000;
}

export const COLORS: Color[] = ["red", "yellow", "green", "blue"];

export type Phase = "play" | "chooseColor" | "challenge" | "chooseSwap" | "drawn" | "ended";

export type PlayerState = {
  id: string;
  name: string;
  hand: Card[];
  calledUno: boolean;
};

export type GameState = {
  players: PlayerState[];
  drawPile: Card[];
  discard: Card[];
  currentColor: Color;
  direction: 1 | -1;
  turnIndex: number;
  phase: Phase;
  pendingDraw: number;
  pendingKind: "draw2" | "wild4" | null;
  drawnCardId: string | null;
  wildPlayerId: string | null;
  swapPlayerId: string | null;
  challenge: { offenderId: string; victimId: string; hadMatch: boolean; stacked: number } | null;
  unoVulnerableId: string | null;
  rules: Rules;
  startedAt: number;
  readyAt: number;
  turnDeadline: number | null;
  matchDeadline: number | null;
  winnerId: string | null;
  winnerIds: string[];
  endReason: "empty" | "timer" | null;
  rng: number;
  seq: number;
  lastEvent: string;
  lastDump: { playerId: string; color: Color; lead: Card; cards: Card[] } | null;
};

export type Action =
  | { type: "play"; cardIds: string[]; color?: Color; swapWith?: string }
  | { type: "draw" }
  | { type: "pass" }
  | { type: "callUno" }
  | { type: "catchUno"; targetId: string }
  | { type: "challenge" }
  | { type: "acceptDraw" }
  | { type: "chooseColor"; color: Color }
  | { type: "chooseSwap"; targetId: string }
  | { type: "jumpIn"; cardId: string };

const MATCH_MS = 180000;

export function handPoints(hand: Card[]): number {
  return hand.reduce((sum, card) => sum + cardPoints(card), 0);
}

export function cardPoints(card: Card): number {
  if (card.rank === "wild" || card.rank === "wild4") return 50;
  if (card.rank === "skip" || card.rank === "reverse" || card.rank === "draw2" || card.rank === "discardAll") return 20;
  return Number(card.rank);
}

export function buildDeck(discardAll = true): Card[] {
  const cards: Card[] = [];
  let n = 0;
  const add = (color: Color | "wild", rank: Rank) => {
    cards.push({ id: `c${n++}`, color, rank });
  };
  for (const color of COLORS) {
    add(color, "0");
    for (const rank of ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as Rank[]) {
      add(color, rank);
      add(color, rank);
    }
    for (const rank of ["skip", "reverse", "draw2"] as Rank[]) {
      add(color, rank);
      add(color, rank);
    }
    if (discardAll) add(color, "discardAll");
  }
  for (let i = 0; i < 4; i++) {
    add("wild", "wild");
    add("wild", "wild4");
  }
  return cards;
}

function nextRng(state: { rng: number }): number {
  let t = (state.rng += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffle<T>(items: T[], state: { rng: number }): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRng(state) * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function top(state: GameState): Card {
  return state.discard[state.discard.length - 1];
}

function playerIndex(state: GameState, id: string): number {
  return state.players.findIndex((p) => p.id === id);
}

function step(state: GameState, from: number, steps = 1): number {
  const n = state.players.length;
  return (from + state.direction * steps + n * 8) % n;
}

function sameFace(a: Card, b: Card): boolean {
  return a.color === b.color && a.rank === b.rank;
}

export function isPlayable(card: Card, state: GameState, hand: Card[]): boolean {
  if (state.pendingDraw > 0) {
    if (!state.rules.stackDraw) return false;
    if (state.pendingKind === "draw2") return card.rank === "draw2";
    if (state.pendingKind === "wild4") return card.rank === "wild4";
    return false;
  }
  if (card.rank === "wild" || card.rank === "wild4") {
    if (card.rank === "wild4") {
      const hasColor = hand.some((c) => c.color === state.currentColor);
      if (hasColor && state.rules.challenge) {
        // Still legal to play; challenge decides the penalty.
      }
    }
    return true;
  }
  if (card.color === state.currentColor) return true;
  if (card.rank === top(state).rank) return true;
  return false;
}

function drawCards(state: GameState, player: PlayerState, count: number) {
  for (let i = 0; i < count; i++) {
    if (state.drawPile.length === 0) reshuffle(state);
    const card = state.drawPile.pop();
    if (!card) break;
    player.hand.push(card);
  }
  if (player.hand.length !== 1) player.calledUno = false;
}

function reshuffle(state: GameState) {
  if (state.discard.length <= 1) return;
  const keep = state.discard.pop()!;
  const recycled = state.discard.map((card) =>
    card.color === "wild" ? card : card,
  );
  state.discard = [keep];
  state.drawPile = shuffle(recycled, state);
}

function armTurn(state: GameState, now: number) {
  if (state.phase === "ended") {
    state.turnDeadline = null;
    return;
  }
  const limit = turnLimitMs(state.rules);
  if (!limit) {
    state.turnDeadline = null;
    return;
  }
  state.turnDeadline = now + limit;
}

function advance(state: GameState, now: number, steps = 1) {
  state.turnIndex = step(state, state.turnIndex, steps);
  state.phase = state.pendingDraw > 0 && state.rules.challenge && state.pendingKind === "wild4" ? "challenge" : "play";
  if (state.phase === "challenge" && state.challenge && state.challenge.victimId !== state.players[state.turnIndex].id) {
    state.phase = "play";
  }
  state.drawnCardId = null;
  armTurn(state, now);
}

function finishIfEmpty(state: GameState, player: PlayerState): boolean {
  if (player.hand.length > 0) return false;
  state.phase = "ended";
  state.winnerId = player.id;
  state.winnerIds = [player.id];
  state.endReason = "empty";
  state.turnDeadline = null;
  state.lastEvent = `${player.name} wins`;
  return true;
}

function endByTimer(state: GameState) {
  const ranked = state.players
    .map((p, seat) => ({ p, seat, points: handPoints(p.hand), cards: p.hand.length }))
    .sort((a, b) => a.points - b.points || a.cards - b.cards || a.seat - b.seat);
  const best = ranked[0];
  const winners = ranked.filter((r) => r.points === best.points && r.cards === best.cards);
  state.phase = "ended";
  state.winnerId = winners.length === 1 ? best.p.id : null;
  state.winnerIds = winners.map((w) => w.p.id);
  state.endReason = "timer";
  state.turnDeadline = null;
  state.lastEvent = winners.length === 1 ? `${best.p.name} wins on time` : "Match tied on time";
}

function applyOpening(state: GameState, now: number) {
  let guard = 0;
  while (guard++ < 20) {
    if (state.drawPile.length === 0) break;
    const card = state.drawPile.pop()!;
    if (card.rank === "wild4") {
      state.drawPile.unshift(card);
      state.drawPile = shuffle(state.drawPile, state);
      continue;
    }
    state.discard.push(card);
    if (card.rank === "wild") {
      state.currentColor = "red";
      state.phase = "chooseColor";
      state.wildPlayerId = state.players[0].id;
      state.lastEvent = "Wild opens — choose a color";
      armTurn(state, now);
      return;
    }
    state.currentColor = card.color as Color;
    if (card.rank === "skip") {
      state.turnIndex = step(state, 0, 1);
      state.lastEvent = "Skip opens";
    } else if (card.rank === "reverse") {
      state.direction = -1;
      if (state.players.length === 2) state.turnIndex = step(state, 0, 1);
      else state.turnIndex = state.players.length - 1;
      state.lastEvent = "Reverse opens";
    } else if (card.rank === "draw2") {
      drawCards(state, state.players[0], 2);
      state.turnIndex = step(state, 0, 1);
      state.lastEvent = "Draw Two opens";
    } else {
      state.lastEvent = "Match started";
    }
    armTurn(state, now);
    return;
  }
}

export function createMatch(
  seats: { id: string; name: string }[],
  rules: Rules,
  now: number,
  seed = Date.now() >>> 0,
  introMs = 0,
): GameState {
  const state: GameState = {
    players: seats.map((s) => ({ id: s.id, name: s.name, hand: [], calledUno: false })),
    drawPile: [],
    discard: [],
    currentColor: "red",
    direction: 1,
    turnIndex: 0,
    phase: "play",
    pendingDraw: 0,
    pendingKind: null,
    drawnCardId: null,
    wildPlayerId: null,
    swapPlayerId: null,
    challenge: null,
    unoVulnerableId: null,
    rules: { ...rules },
    startedAt: now,
    readyAt: 0,
    turnDeadline: null,
    matchDeadline: rules.matchLimit ? now + MATCH_MS : null,
    winnerId: null,
    winnerIds: [],
    endReason: null,
    rng: seed || 1,
    seq: 1,
    lastEvent: "Match started",
    lastDump: null,
  };
  state.drawPile = shuffle(buildDeck(rules.discardAll !== false), state);
  for (let i = 0; i < 7; i++) {
    for (const player of state.players) {
      const card = state.drawPile.pop();
      if (card) player.hand.push(card);
    }
  }
  applyOpening(state, now);
  if (introMs > 0) {
    state.readyAt = now + introMs;
    state.turnDeadline = null;
  }
  return state;
}

function current(state: GameState): PlayerState {
  return state.players[state.turnIndex];
}

function requireTurn(state: GameState, playerId: string) {
  if (state.phase === "ended") throw new Error("Match is over");
  if (current(state).id !== playerId) throw new Error("Not your turn");
}

function closeUnoWindow(state: GameState, actorId: string) {
  if (state.unoVulnerableId && state.unoVulnerableId !== actorId) {
    state.unoVulnerableId = null;
  }
}

function afterPlayEffects(state: GameState, player: PlayerState, played: Card[], now: number) {
  const lead = played[played.length - 1];
  if (lead.color !== "wild") state.currentColor = lead.color;

  if (player.hand.length === 1) {
    if (!player.calledUno) state.unoVulnerableId = player.id;
  } else {
    player.calledUno = false;
    if (state.unoVulnerableId === player.id) state.unoVulnerableId = null;
  }

  if (finishIfEmpty(state, player)) return;

  const rank = lead.rank;
  const copies = played.length;

  if (state.rules.zeroSeven && rank === "0") {
    const hands = state.players.map((p) => p.hand);
    for (let i = 0; i < state.players.length; i++) {
      const from = step(state, i, state.players.length - 1);
      state.players[i].hand = hands[from];
      state.players[i].calledUno = false;
    }
    const exposed = state.players.find((item) => item.hand.length === 1);
    state.unoVulnerableId = exposed?.id ?? null;
    state.lastEvent = `${player.name} played 0 — hands passed`;
  }

  if (rank === "wild" || rank === "wild4") {
    state.phase = "chooseColor";
    state.wildPlayerId = player.id;
    if (rank === "wild4") {
      const beforeColor = state.currentColor;
      const hadMatch = player.hand.some((c) => c.color === beforeColor);
      state.pendingDraw += 4 * copies;
      state.pendingKind = "wild4";
      state.challenge = {
        offenderId: player.id,
        victimId: state.players[step(state, state.turnIndex, 1)].id,
        hadMatch,
        stacked: 4 * copies,
      };
    }
    state.lastEvent = `${player.name} played a wild`;
    armTurn(state, now);
    return;
  }

  if (state.rules.zeroSeven && rank === "7") {
    state.phase = "chooseSwap";
    state.swapPlayerId = player.id;
    state.lastEvent = `${player.name} played 7 — choose a hand`;
    armTurn(state, now);
    return;
  }

  let skip = 1;
  if (rank === "skip") skip = 1 + copies;
  if (rank === "reverse") {
    state.direction = (state.direction * -1) as 1 | -1;
    if (state.players.length === 2) skip = 1 + copies;
    else if (copies > 1) skip = copies;
  }
  if (rank === "draw2") {
    state.pendingDraw += 2 * copies;
    state.pendingKind = "draw2";
    state.challenge = null;
  }

  state.lastEvent = `${player.name} played ${played.map((c) => c.rank).join(", ")}`;
  advance(state, now, skip);
}

function validatePlaySet(state: GameState, player: PlayerState, cardIds: string[]): Card[] {
  if (cardIds.length === 0) throw new Error("Choose a card");
  const unique = new Set(cardIds);
  if (unique.size !== cardIds.length) throw new Error("Duplicate card");
  const cards = cardIds.map((id) => {
    const card = player.hand.find((c) => c.id === id);
    if (!card) throw new Error("Card not in hand");
    return card;
  });
  const lead = cards[0];
  if (!isPlayable(lead, state, player.hand)) throw new Error("That card cannot be played");
  if (cards.length > 1) {
    const identicalOk = state.rules.identical && cards.every((c) => sameFace(c, lead));
    const numberOk =
      state.rules.sameNumber &&
      lead.color !== "wild" &&
      cards.every((c) => c.rank === lead.rank && c.color !== "wild");
    if (!identicalOk && !numberOk) throw new Error("Those cards cannot be played together");
  }
  return cards;
}

function playCards(state: GameState, player: PlayerState, cards: Card[], now: number, jump: boolean) {
  for (const card of cards) {
    player.hand = player.hand.filter((c) => c.id !== card.id);
  }
  const dumpLead = [...cards].reverse().find((card) => card.rank === "discardAll" && card.color !== "wild");
  if (dumpLead && dumpLead.color !== "wild" && state.rules.discardAll !== false) {
    const dumped = player.hand.filter((card) => card.color === dumpLead.color);
    player.hand = player.hand.filter((card) => card.color !== dumpLead.color);
    // The Discard All card is the last card played and stays on top of the pile.
    state.discard.push(...dumped, ...cards);
    state.lastDump = { playerId: player.id, color: dumpLead.color, lead: dumpLead, cards: dumped };
  } else {
    state.discard.push(...cards);
    state.lastDump = null;
  }
  if (jump) {
    state.turnIndex = playerIndex(state, player.id);
    state.pendingDraw = 0;
    state.pendingKind = null;
    state.challenge = null;
  }
  afterPlayEffects(state, player, cards, now);
  if (state.lastDump && state.phase !== "ended") state.lastEvent = `${player.name} discarded ${state.lastDump.color}`;
}

export function applyAction(state: GameState, playerId: string, action: Action, now: number, fromTick = false): GameState {
  if (!fromTick) tick(state, now);
  if (state.readyAt && now < state.readyAt) throw new Error("Match is starting");
  if (state.phase === "ended") throw new Error("Match is over");
  state.lastDump = null;
  const player = state.players.find((p) => p.id === playerId);
  if (!player) throw new Error("Not at this table");

  if (action.type === "callUno") {
    if (player.hand.length !== 1 && player.hand.length !== 2) throw new Error("Call only works with one card left");
    player.calledUno = true;
    if (state.unoVulnerableId === player.id) state.unoVulnerableId = null;
    state.lastEvent = `${player.name} called last card`;
    state.seq++;
    return state;
  }

  if (action.type === "catchUno") {
    if (!state.unoVulnerableId || state.unoVulnerableId !== action.targetId) throw new Error("Nothing to catch");
    if (action.targetId === playerId) throw new Error("You cannot catch yourself");
    const target = state.players.find((p) => p.id === action.targetId);
    if (!target || target.hand.length !== 1 || target.calledUno) throw new Error("Nothing to catch");
    drawCards(state, target, 2);
    target.calledUno = false;
    state.unoVulnerableId = null;
    state.lastEvent = `${player.name} caught ${target.name}`;
    state.seq++;
    return state;
  }

  if (action.type === "jumpIn") {
    if (!state.rules.jumpIn) throw new Error("Jump-in is off");
    if (state.phase !== "play" || state.pendingDraw > 0) throw new Error("Cannot jump in now");
    if (current(state).id === playerId) throw new Error("It is already your turn");
    const card = player.hand.find((c) => c.id === action.cardId);
    if (!card) throw new Error("Card not in hand");
    const face = top(state);
    if (card.color !== face.color || card.rank !== face.rank || card.color === "wild") {
      throw new Error("Jump in needs an identical card");
    }
    closeUnoWindow(state, playerId);
    playCards(state, player, [card], now, true);
    state.seq++;
    return state;
  }

  if (action.type === "chooseColor") {
    if (state.phase !== "chooseColor" || state.wildPlayerId !== playerId) throw new Error("No color to choose");
    if (!COLORS.includes(action.color)) throw new Error("Bad color");
    state.currentColor = action.color;
    state.wildPlayerId = null;
    const lead = top(state);
    state.lastEvent = `${player.name} chose ${action.color}`;
    if (lead.rank === "wild4") {
      const victim = state.players[step(state, playerIndex(state, playerId), 1)];
      if (state.challenge) state.challenge.victimId = victim.id;
      if (state.rules.challenge) {
        state.turnIndex = playerIndex(state, victim.id);
        state.phase = "challenge";
        armTurn(state, now);
      } else {
        state.turnIndex = playerIndex(state, playerId);
        advance(state, now, 1);
      }
    } else {
      state.turnIndex = playerIndex(state, playerId);
      advance(state, now, 1);
    }
    state.seq++;
    return state;
  }

  if (action.type === "chooseSwap") {
    if (state.phase !== "chooseSwap" || state.swapPlayerId !== playerId) throw new Error("No swap to choose");
    const target = state.players.find((p) => p.id === action.targetId);
    if (!target || target.id === playerId) throw new Error("Choose another player");
    const mine = player.hand;
    player.hand = target.hand;
    target.hand = mine;
    player.calledUno = false;
    target.calledUno = false;
    state.unoVulnerableId = player.hand.length === 1 ? player.id : target.hand.length === 1 ? target.id : null;
    state.swapPlayerId = null;
    state.lastEvent = `${player.name} swapped with ${target.name}`;
    state.turnIndex = playerIndex(state, playerId);
    advance(state, now, 1);
    state.seq++;
    return state;
  }

  if (action.type === "challenge" || action.type === "acceptDraw") {
    if (state.phase !== "challenge" || !state.challenge || state.challenge.victimId !== playerId) {
      throw new Error("No challenge waiting");
    }
    const info = state.challenge;
    const offender = state.players.find((p) => p.id === info.offenderId)!;
    if (action.type === "challenge") {
      const penalty = state.pendingDraw || info.stacked;
      if (info.hadMatch) {
        drawCards(state, offender, penalty);
        state.pendingDraw = 0;
        state.pendingKind = null;
        state.challenge = null;
        state.lastEvent = `${player.name} challenged correctly`;
        state.turnIndex = playerIndex(state, playerId);
        state.phase = "play";
        armTurn(state, now);
      } else {
        drawCards(state, player, penalty + 2);
        state.pendingDraw = 0;
        state.pendingKind = null;
        state.challenge = null;
        state.lastEvent = `${player.name} challenged and drew ${penalty + 2}`;
        state.turnIndex = playerIndex(state, playerId);
        advance(state, now, 1);
      }
    } else {
      drawCards(state, player, state.pendingDraw);
      state.pendingDraw = 0;
      state.pendingKind = null;
      state.challenge = null;
      state.lastEvent = `${player.name} drew`;
      state.turnIndex = playerIndex(state, playerId);
      advance(state, now, 1);
    }
    state.seq++;
    return state;
  }

  requireTurn(state, playerId);

  if (action.type === "play") {
    if (state.phase === "challenge") {
      if (!state.rules.stackDraw || action.cardIds.length !== 1) throw new Error("Resolve the draw first");
      const stackCard = player.hand.find((c) => c.id === action.cardIds[0]);
      if (!stackCard || stackCard.rank !== "wild4") throw new Error("Stack a draw-four or draw");
    } else if (state.phase !== "play" && state.phase !== "drawn") {
      throw new Error("Cannot play now");
    }
    closeUnoWindow(state, playerId);
    const cards = validatePlaySet(state, player, action.cardIds);
    if (state.phase === "drawn" && (cards.length !== 1 || cards[0].id !== state.drawnCardId)) {
      throw new Error("Play the card you just drew, or pass");
    }
    if (action.color && cards[cards.length - 1].color === "wild") {
      // color applied after the wild resolves
    }
    playCards(state, player, cards, now, false);
    if ((state.phase as string) === "chooseColor" && action.color) {
      applyAction(state, playerId, { type: "chooseColor", color: action.color }, now, fromTick);
    }
    state.seq++;
    return state;
  }

  if (action.type === "draw") {
    if (state.phase === "challenge") {
      return applyAction(state, playerId, { type: "acceptDraw" }, now);
    }
    if (state.phase !== "play") throw new Error("Cannot draw now");
    closeUnoWindow(state, playerId);
    if (state.pendingDraw > 0) {
      drawCards(state, player, state.pendingDraw);
      state.lastEvent = `${player.name} drew ${state.pendingDraw}`;
      state.pendingDraw = 0;
      state.pendingKind = null;
      state.challenge = null;
      advance(state, now, 1);
      state.seq++;
      return state;
    }
    const before = player.hand.length;
    drawCards(state, player, 1);
    const drawn = player.hand[player.hand.length - 1];
    state.lastEvent = `${player.name} drew a card`;
    if (drawn && player.hand.length === before + 1 && isPlayable(drawn, state, player.hand)) {
      state.phase = "drawn";
      state.drawnCardId = drawn.id;
      state.lastEvent = state.rules.mustPlayDrawn !== false
        ? `${player.name} drew a playable card — play it`
        : `${player.name} drew a card`;
      armTurn(state, now);
    } else {
      advance(state, now, 1);
    }
    state.seq++;
    return state;
  }

  if (action.type === "pass") {
    if (state.phase !== "drawn") throw new Error("Nothing to pass");
    if (state.rules.mustPlayDrawn !== false) throw new Error("Play the card you just drew");
    state.lastEvent = `${player.name} kept the drawn card`;
    advance(state, now, 1);
    state.seq++;
    return state;
  }

  throw new Error("Unknown action");
}

function mostHeldColor(hand: Card[]): Color {
  const counts: Record<Color, number> = { red: 0, yellow: 0, green: 0, blue: 0 };
  for (const card of hand) if (card.color !== "wild") counts[card.color]++;
  return COLORS.slice().sort((a, b) => counts[b] - counts[a])[0];
}

function autoAct(state: GameState, now: number) {
  if (state.phase === "ended") return;
  const actor =
    state.phase === "chooseColor" && state.wildPlayerId
      ? state.players.find((p) => p.id === state.wildPlayerId)!
      : state.phase === "chooseSwap" && state.swapPlayerId
        ? state.players.find((p) => p.id === state.swapPlayerId)!
        : current(state);

  try {
    if (state.phase === "chooseColor") {
      applyAction(state, actor.id, { type: "chooseColor", color: mostHeldColor(actor.hand) }, now, true);
      return;
    }
    if (state.phase === "chooseSwap") {
      const target = state.players.find((p) => p.id !== actor.id)!;
      applyAction(state, actor.id, { type: "chooseSwap", targetId: target.id }, now, true);
      return;
    }
    if (state.phase === "challenge") {
      applyAction(state, actor.id, { type: "acceptDraw" }, now, true);
      return;
    }
    if (state.phase === "drawn") {
      const drawn = actor.hand.find((c) => c.id === state.drawnCardId);
      if (drawn && isPlayable(drawn, state, actor.hand)) {
        applyAction(state, actor.id, { type: "play", cardIds: [drawn.id], color: mostHeldColor(actor.hand) }, now, true);
      } else {
        applyAction(state, actor.id, { type: "pass" }, now, true);
      }
      return;
    }
    if (actor.hand.length === 1 && !actor.calledUno) {
      actor.calledUno = true;
      state.unoVulnerableId = null;
    }
    const playable = actor.hand.filter((c) => isPlayable(c, state, actor.hand));
    const preferred = playable.find((c) => c.color !== "wild") ?? playable[0];
    if (preferred) {
      const group = state.rules.identical
        ? actor.hand.filter((c) => sameFace(c, preferred)).map((c) => c.id)
        : [preferred.id];
      applyAction(state, actor.id, { type: "play", cardIds: group, color: mostHeldColor(actor.hand) }, now, true);
    } else {
      applyAction(state, actor.id, { type: "draw" }, now, true);
    }
  } catch {
    armTurn(state, now);
  }
}

export function playForAway(state: GameState, now: number) {
  if (state.phase === "ended") return;
  if (state.readyAt && now < state.readyAt) return;
  autoAct(state, now);
}

export function tick(state: GameState, now: number): boolean {
  if (state.phase === "ended") return false;
  let changed = false;
  if (state.readyAt && now < state.readyAt) return false;
  if (state.readyAt && now >= state.readyAt) {
    state.readyAt = 0;
    armTurn(state, now);
    state.seq++;
    changed = true;
  }
  if (state.matchDeadline && now >= state.matchDeadline) {
    endByTimer(state);
    state.seq++;
    return true;
  }
  let guard = 0;
  while (state.turnDeadline && now >= state.turnDeadline && (state.phase as string) !== "ended" && guard++ < 8) {
    autoAct(state, now);
    changed = true;
  }
  return changed;
}

export type PublicPlayer = {
  id: string;
  name: string;
  cardCount: number;
  calledUno: boolean;
  hand?: Card[];
};

export type PlayerView = {
  you: string;
  players: PublicPlayer[];
  hand: Card[];
  playableIds: string[];
  drawCount: number;
  discardTop: Card;
  discardCount: number;
  currentColor: Color;
  direction: 1 | -1;
  turnPlayerId: string;
  phase: Phase;
  pendingDraw: number;
  drawnCardId: string | null;
  unoVulnerableId: string | null;
  rules: Rules;
  turnDeadline: number | null;
  matchDeadline: number | null;
  readyAt: number;
  winnerId: string | null;
  winnerIds: string[];
  endReason: "empty" | "timer" | null;
  lastEvent: string;
  lastDump: { playerId: string; color: Color; lead: Card; cards: Card[] } | null;
  seq: number;
  scores: { id: string; name: string; points: number; cards: number; hand: Card[] }[] | null;
};

export function viewFor(state: GameState, viewerId: string): PlayerView {
  const viewer = state.players.find((p) => p.id === viewerId);
  const hand = viewer ? viewer.hand : [];
  const playableIds =
    viewer && state.phase !== "ended"
      ? hand.filter((c) => {
          if (state.phase === "drawn") return c.id === state.drawnCardId && isPlayable(c, state, hand);
          if (state.rules.jumpIn && current(state).id !== viewerId && state.phase === "play" && state.pendingDraw === 0) {
            const face = top(state);
            return c.color === face.color && c.rank === face.rank && c.color !== "wild";
          }
          if (current(state).id !== viewerId) return false;
          if (state.phase !== "play" && state.phase !== "challenge") return false;
          if (state.phase === "challenge") return state.rules.stackDraw && c.rank === "wild4";
          return isPlayable(c, state, hand);
        }).map((c) => c.id)
      : [];

  return {
    you: viewerId,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      cardCount: p.hand.length,
      calledUno: p.hand.length === 1 && p.calledUno,
      hand: p.id === viewerId ? p.hand : undefined,
    })),
    hand,
    playableIds,
    drawCount: state.drawPile.length,
    discardTop: top(state),
    discardCount: state.discard.length,
    currentColor: state.currentColor,
    direction: state.direction,
    turnPlayerId:
      state.phase === "chooseColor" && state.wildPlayerId
        ? state.wildPlayerId
        : state.phase === "chooseSwap" && state.swapPlayerId
          ? state.swapPlayerId
          : current(state).id,
    phase: state.phase,
    pendingDraw: state.pendingDraw,
    drawnCardId: state.drawnCardId,
    unoVulnerableId: state.unoVulnerableId,
    rules: state.rules,
    turnDeadline: state.turnDeadline,
    matchDeadline: state.matchDeadline,
    readyAt: state.readyAt ?? 0,
    winnerId: state.winnerId,
    winnerIds: state.winnerIds,
    endReason: state.endReason,
    lastEvent: state.lastEvent,
    lastDump: state.lastDump ?? null,
    seq: state.seq,
    scores:
      state.phase === "ended"
        ? state.players.map((p) => ({ id: p.id, name: p.name, points: handPoints(p.hand), cards: p.hand.length, hand: p.hand }))
        : null,
  };
}

export function assertNoHiddenCards(view: PlayerView, viewerId: string) {
  for (const player of view.players) {
    if (player.id !== viewerId && player.hand) {
      throw new Error("Hidden cards leaked");
    }
  }
}
