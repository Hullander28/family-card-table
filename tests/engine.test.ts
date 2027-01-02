import assert from "node:assert/strict";
import * as clientEngine from "../src/engine.ts";
import * as serverEngine from "../supabase/functions/cardtable_api/engine.ts";
import { describe, it } from "node:test";
import {
  applyAction,
  buildDeck,
  createMatch,
  DEFAULT_RULES,
  handPoints,
  sortHand,
  tick,
  viewFor,
  type Card,
  type GameState,
  type Rules,
} from "../src/engine.ts";

const seats = [
  { id: "a", name: "Steven" },
  { id: "b", name: "Britt" },
];

function rules( partial: Partial<Rules> = {}): Rules {
  return { ...DEFAULT_RULES, fastTimer: false, turnSeconds: 0, matchLimit: false, identical: false, mustPlayDrawn: false, ...partial };
}

function card(id: string, color: Card["color"], rank: Card["rank"]): Card {
  return { id, color, rank };
}

function force(state: GameState, hands: Card[][], topCard: Card, color = topCard.color === "wild" ? "red" : topCard.color) {
  state.players.forEach((p, i) => {
    p.hand = hands[i].slice();
    p.calledUno = false;
  });
  state.discard = [topCard];
  state.currentColor = color as GameState["currentColor"];
  state.turnIndex = 0;
  state.direction = 1;
  state.phase = "play";
  state.pendingDraw = 0;
  state.pendingKind = null;
  state.challenge = null;
  state.drawnCardId = null;
  state.wildPlayerId = null;
  state.unoVulnerableId = null;
  state.drawPile = [
    card("d1", "green", "3"),
    card("d2", "blue", "8"),
    card("d3", "red", "9"),
    card("d4", "yellow", "2"),
    card("d5", "green", "skip"),
    card("d6", "blue", "1"),
    card("d7", "red", "4"),
    card("d8", "yellow", "6"),
  ];
  return state;
}

describe("deck", () => {
  it("builds a standard 108-card deck", () => {
    const deck = buildDeck(false);
    assert.equal(deck.length, 108);
    assert.equal(new Set(deck.map((c) => c.id)).size, 108);
    assert.equal(deck.filter((c) => c.rank === "wild").length, 4);
    assert.equal(deck.filter((c) => c.rank === "wild4").length, 4);
    assert.equal(deck.filter((c) => c.color === "red" && c.rank === "0").length, 1);
    assert.equal(deck.filter((c) => c.color === "blue" && c.rank === "7").length, 2);
    assert.equal(deck.filter((c) => c.rank === "draw2").length, 8);
    assert.equal(deck.filter((c) => c.rank === "discardAll").length, 0);
  });

  it("adds one Discard All card per color when the rule is on", () => {
    const deck = buildDeck(true);
    assert.equal(deck.length, 112);
    assert.equal(deck.filter((c) => c.rank === "discardAll").length, 4);
    for (const color of ["red", "yellow", "green", "blue"] as const) {
      assert.equal(deck.filter((c) => c.rank === "discardAll" && c.color === color).length, 1);
    }
    assert.equal(DEFAULT_RULES.discardAll, true);
  });

  it("deals seven cards to each player", () => {
    const state = createMatch(seats, rules(), 1_000, 42);
    assert.equal(state.players[0].hand.length >= 7, true);
    assert.equal(state.discard.length, 1);
    const seen = new Set<string>();
    for (const p of state.players) for (const c of p.hand) seen.add(c.id);
    for (const c of state.drawPile) seen.add(c.id);
    for (const c of state.discard) seen.add(c.id);
    assert.equal(seen.size, buildDeck(true).length);
  });
});

describe("play rules", () => {
  it("rejects a card that matches neither color nor rank", () => {
    const state = force(createMatch(seats, rules(), 1, 1), [
      [card("x", "blue", "3"), card("y", "red", "1")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    assert.throws(() => applyAction(state, "a", { type: "play", cardIds: ["x"] }, 2), /cannot be played/);
  });

  it("plays a matching color and advances the turn", () => {
    const state = force(createMatch(seats, rules(), 1, 1), [
      [card("x", "red", "3"), card("y", "blue", "1")],
      [card("z", "green", "4"), card("w", "yellow", "2")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 2);
    assert.equal(state.discard.at(-1)?.id, "x");
    assert.equal(state.players[0].hand.length, 1);
    assert.equal(state.turnIndex, 1);
  });

  it("makes reverse act as skip with two players", () => {
    const state = force(createMatch(seats, rules(), 1, 1), [
      [card("x", "red", "reverse"), card("y", "blue", "1")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 2);
    assert.equal(state.direction, -1);
    assert.equal(state.players[state.turnIndex].id, "a");
  });

  it("skips the next player", () => {
    const three = [...seats, { id: "c", name: "Player 3" }];
    const state = force(createMatch(three, rules(), 1, 1), [
      [card("x", "red", "skip"), card("y", "blue", "1")],
      [card("z", "green", "4")],
      [card("q", "yellow", "2")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 2);
    assert.equal(state.players[state.turnIndex].id, "c");
  });

  it("draws one when the player cannot play, and passes if it is unplayable", () => {
    const state = force(createMatch(seats, rules(), 1, 1), [
      [card("x", "blue", "3")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    state.drawPile = [card("drawn", "yellow", "5")];
    applyAction(state, "a", { type: "draw" }, 2);
    assert.equal(state.players[0].hand.some((c) => c.id === "drawn"), true);
    assert.equal(state.turnIndex, 1);
  });

  it("lets the player play the card they just drew", () => {
    const state = force(createMatch(seats, rules(), 1, 1), [
      [card("x", "blue", "3")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    state.drawPile = [card("drawn", "red", "5")];
    applyAction(state, "a", { type: "draw" }, 2);
    assert.equal(state.phase, "drawn");
    applyAction(state, "a", { type: "play", cardIds: ["drawn"] }, 3);
    assert.equal(state.discard.at(-1)?.id, "drawn");
    assert.equal(state.players[0].hand.length, 1);
    assert.equal(state.turnIndex, 1);
  });

  it("reshuffles the discard pile when the draw pile is empty", () => {
    const state = force(createMatch(seats, rules(), 1, 7), [
      [card("x", "blue", "3")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    state.drawPile = [];
    state.discard = [card("old", "green", "1"), card("t", "red", "9")];
    applyAction(state, "a", { type: "draw" }, 2);
    assert.equal(state.discard.length, 1);
    assert.equal(state.discard[0].id, "t");
    assert.equal(state.players[0].hand.length, 2);
  });

  it("requires a color after a wild and then continues", () => {
    const state = force(createMatch(seats, rules(), 1, 1), [
      [card("x", "wild", "wild"), card("y", "blue", "1")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 2);
    assert.equal(state.phase, "chooseColor");
    applyAction(state, "a", { type: "chooseColor", color: "blue" }, 3);
    assert.equal(state.currentColor, "blue");
    assert.equal(state.turnIndex, 1);
  });
});

describe("draw penalties", () => {
  it("makes the next player draw two", () => {
    const state = force(createMatch(seats, rules({ stackDraw: false }), 1, 1), [
      [card("x", "red", "draw2"), card("y", "blue", "1")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 2);
    assert.equal(state.pendingDraw, 2);
    applyAction(state, "b", { type: "draw" }, 3);
    assert.equal(state.players[1].hand.length, 3);
    assert.equal(state.pendingDraw, 0);
    assert.equal(state.turnIndex, 0);
  });

  it("stacks draw cards when that rule is on", () => {
    const state = force(createMatch(seats, rules({ stackDraw: true }), 1, 1), [
      [card("x", "red", "draw2"), card("y", "blue", "1")],
      [card("z", "blue", "draw2"), card("w", "green", "4")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 2);
    applyAction(state, "b", { type: "play", cardIds: ["z"] }, 3);
    assert.equal(state.pendingDraw, 4);
    assert.equal(state.turnIndex, 0);
  });

  it("awards a correct wild-four challenge and a wrong one", () => {
    const guilty = force(createMatch(seats, rules({ challenge: true }), 1, 1), [
      [card("x", "wild", "wild4"), card("keep", "red", "2")],
      [card("z", "green", "4"), card("w", "yellow", "1")],
    ], card("t", "red", "9"));
    applyAction(guilty, "a", { type: "play", cardIds: ["x"], color: "blue" }, 2);
    assert.equal(guilty.phase, "challenge");
    const before = guilty.players[0].hand.length;
    applyAction(guilty, "b", { type: "challenge" }, 3);
    assert.equal(guilty.players[0].hand.length, before + 4);
    assert.equal(guilty.turnIndex, 1);
    assert.equal(guilty.phase, "play");

    const innocent = force(createMatch(seats, rules({ challenge: true }), 1, 1), [
      [card("x", "wild", "wild4"), card("keep", "blue", "2")],
      [card("z", "green", "4"), card("w", "yellow", "1")],
    ], card("t", "red", "9"));
    applyAction(innocent, "a", { type: "play", cardIds: ["x"], color: "blue" }, 2);
    applyAction(innocent, "b", { type: "challenge" }, 3);
    assert.equal(innocent.players[1].hand.length, 8);
    assert.equal(innocent.turnIndex, 0);
  });
});

describe("house rules", () => {
  it("plays identical cards together", () => {
    const state = force(createMatch(seats, rules({ identical: true }), 1, 1), [
      [card("x1", "red", "3"), card("x2", "red", "3"), card("y", "blue", "1")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x1", "x2"] }, 2);
    assert.equal(state.players[0].hand.length, 1);
    assert.equal(state.discard.at(-1)?.rank, "3");
  });

  it("plays the same number in different colors when enabled", () => {
    const state = force(createMatch(seats, rules({ sameNumber: true }), 1, 1), [
      [card("x1", "red", "3"), card("x2", "blue", "3"), card("y", "green", "1")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x1", "x2"] }, 2);
    assert.equal(state.currentColor, "blue");
    assert.equal(state.players[0].hand.map((c) => c.id).join(), "y");
  });

  it("lets a player jump in with an identical card", () => {
    const three = [...seats, { id: "c", name: "Player 3" }];
    const state = force(createMatch(three, rules({ jumpIn: true }), 1, 1), [
      [card("x", "red", "3"), card("y", "blue", "1")],
      [card("b1", "green", "4")],
      [card("z", "red", "3"), card("w", "yellow", "2")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 2);
    assert.equal(state.players[state.turnIndex].id, "b");
    applyAction(state, "c", { type: "jumpIn", cardId: "z" }, 3);
    assert.equal(state.discard.at(-1)?.id, "z");
    assert.equal(state.players[state.turnIndex].id, "a");
  });

  it("passes hands on zero and swaps on seven", () => {
    const three = [...seats, { id: "c", name: "Player 3" }];
    const zero = force(createMatch(three, rules({ zeroSeven: true }), 1, 1), [
      [card("x", "red", "0"), card("a2", "blue", "1")],
      [card("b1", "green", "4")],
      [card("c1", "yellow", "2"), card("c2", "yellow", "8")],
    ], card("t", "red", "9"));
    applyAction(zero, "a", { type: "play", cardIds: ["x"] }, 2);
    assert.deepEqual(zero.players[1].hand.map((c) => c.id), ["a2"]);
    assert.deepEqual(zero.players[2].hand.map((c) => c.id), ["b1"]);
    assert.deepEqual(zero.players[0].hand.map((c) => c.id), ["c1", "c2"]);
    assert.equal(zero.players[1].calledUno, false);
    assert.equal(zero.unoVulnerableId, "b");

    const seven = force(createMatch(seats, rules({ zeroSeven: true }), 1, 1), [
      [card("x", "red", "7"), card("a2", "blue", "1")],
      [card("b1", "green", "4"), card("b2", "green", "5")],
    ], card("t", "red", "9"));
    applyAction(seven, "a", { type: "play", cardIds: ["x"] }, 2);
    assert.equal(seven.phase, "chooseSwap");
    applyAction(seven, "a", { type: "chooseSwap", targetId: "b" }, 3);
    assert.deepEqual(seven.players[0].hand.map((c) => c.id), ["b1", "b2"]);
    assert.deepEqual(seven.players[1].hand.map((c) => c.id), ["a2"]);
    assert.equal(seven.players[1].calledUno, false);
    assert.equal(seven.unoVulnerableId, "b");
  });

  it("plays a normal turn with must-play on", () => {
    const state = force(createMatch(seats, rules({ mustPlayDrawn: true }), 1, 1), [
      [card("x", "red", "3"), card("y", "blue", "1")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 2);
    assert.equal(state.discard.at(-1)?.id, "x");
    assert.equal(state.turnIndex, 1);
    assert.equal(state.phase, "play");
  });

  it("plays a normal turn with must-play off", () => {
    const state = force(createMatch(seats, rules({ mustPlayDrawn: false }), 1, 1), [
      [card("x", "red", "3"), card("y", "blue", "1")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 2);
    assert.equal(state.discard.at(-1)?.id, "x");
    assert.equal(state.players[0].hand.map((c) => c.id).join(), "y");
    assert.equal(state.turnIndex, 1);
  });

  it("lets the next turn play after an unplayable draw", () => {
    const state = force(createMatch(seats, rules({ mustPlayDrawn: true }), 1, 1), [
      [card("x", "blue", "3")],
      [card("z", "wild", "wild"), card("keep", "green", "8")],
    ], card("t", "red", "9"));
    state.drawPile = [card("drawn", "yellow", "5")];
    applyAction(state, "a", { type: "draw" }, 2);
    assert.equal(state.players[0].hand.some((c) => c.id === "drawn"), true);
    assert.equal(state.turnIndex, 1);
    applyAction(state, "b", { type: "play", cardIds: ["z"], color: "blue" }, 3);
    assert.equal(state.currentColor, "blue");
    assert.equal(state.turnIndex, 0);
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 4);
    assert.equal(state.discard.at(-1)?.id, "x");
  });

  it("holds a playable draw so the player can tap it", () => {
    const state = force(createMatch(seats, rules({ mustPlayDrawn: true }), 1, 1), [
      [card("x", "blue", "3")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    state.drawPile = [card("drawn", "red", "5")];
    applyAction(state, "a", { type: "draw" }, 2);
    assert.equal(state.phase, "drawn");
    assert.equal(state.drawnCardId, "drawn");
    assert.deepEqual(viewFor(state, "a").playableIds, ["drawn"]);
    applyAction(state, "a", { type: "play", cardIds: ["drawn"] }, 3);
    assert.equal(state.discard.at(-1)?.id, "drawn");
    assert.equal(state.players[0].hand.some((c) => c.id === "drawn"), false);
    assert.equal(state.turnIndex, 1);
  });

  it("asks only for a color after the forced wild draw is played", () => {
    const state = force(createMatch(seats, rules({ mustPlayDrawn: true }), 1, 1), [
      [card("x", "blue", "3")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    state.drawPile = [card("drawn", "wild", "wild")];
    applyAction(state, "a", { type: "draw" }, 2);
    assert.equal(state.phase, "drawn");
    assert.deepEqual(viewFor(state, "a").playableIds, ["drawn"]);
    applyAction(state, "a", { type: "play", cardIds: ["drawn"] }, 3);
    assert.equal(state.phase, "chooseColor");
    applyAction(state, "a", { type: "chooseColor", color: "blue" }, 4);
    assert.equal(state.currentColor, "blue");
    assert.equal(state.turnIndex, 1);
  });

  it("passes the turn when a forced draw cannot be played", () => {
    const state = force(createMatch(seats, rules({ mustPlayDrawn: true }), 1, 1), [
      [card("x", "blue", "3")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    state.drawPile = [card("drawn", "yellow", "5")];
    applyAction(state, "a", { type: "draw" }, 2);
    assert.equal(state.players[0].hand.some((c) => c.id === "drawn"), true);
    assert.equal(state.turnIndex, 1);
  });

  it("refuses to keep a playable draw when the rule is on", () => {
    const state = force(createMatch(seats, rules({ mustPlayDrawn: false }), 1, 1), [
      [card("x", "blue", "3")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    state.drawPile = [card("drawn", "red", "5")];
    applyAction(state, "a", { type: "draw" }, 2);
    assert.equal(state.phase, "drawn");
    state.rules.mustPlayDrawn = true;
    assert.throws(() => applyAction(state, "a", { type: "pass" }, 3), /Play the card you just drew/);
  });

  it("auto-plays a forced wild draw on timeout", () => {
    const state = force(createMatch(seats, rules({ mustPlayDrawn: true, fastTimer: true }), 1, 1), [
      [card("x", "blue", "3")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    state.drawPile = [card("drawn", "wild", "wild")];
    applyAction(state, "a", { type: "draw" }, 2);
    assert.equal(state.phase, "drawn");
    state.turnDeadline = 10;
    assert.equal(tick(state, 11), true);
    assert.equal(state.phase, "play");
    assert.equal(state.turnIndex, 1);
  });

  it("defaults the turn timer to 30 seconds and honors Off", () => {
    assert.equal(DEFAULT_RULES.turnSeconds, 30);
    const timed = createMatch(seats, { ...DEFAULT_RULES, matchLimit: false }, 1_000, 1);
    assert.equal(timed.turnDeadline, 31_000);
    const open = createMatch(seats, rules({ turnSeconds: 0, fastTimer: false }), 1_000, 1);
    assert.equal(open.turnDeadline, null);
    const short = createMatch(seats, rules({ turnSeconds: 10, fastTimer: true }), 1_000, 1);
    assert.equal(short.turnDeadline, 11_000);
  });

  it("holds the first turn until the opening countdown ends", () => {
    const state = createMatch(seats, rules({ turnSeconds: 30, fastTimer: true }), 1_000, 1, 2800);
    assert.equal(state.readyAt, 3800);
    assert.equal(state.turnDeadline, null);
    assert.throws(() => applyAction(state, state.players[state.turnIndex].id, { type: "draw" }, 2_000), /starting/);
    assert.equal(tick(state, 3800), true);
    assert.equal(state.readyAt, 0);
    assert.equal(state.turnDeadline, 33_800);
  });

  it("reveals leftover hands only after the round ends", () => {
    const state = createMatch(seats, rules(), 1, 1);
    state.players[0].hand = [{ id: "a1", color: "red", rank: "1" }];
    state.players[1].hand = [{ id: "b9", color: "blue", rank: "9" }, { id: "b2", color: "red", rank: "2" }];
    state.discard = [{ id: "top", color: "red", rank: "5" }];
    state.currentColor = "red";
    state.turnIndex = 0;
    state.direction = 1;
    state.phase = "play";
    state.pendingDraw = 0;
    applyAction(state, "a", { type: "play", cardIds: ["a1"] }, 10);
    const view = viewFor(state, "a");
    assert.equal(view.phase, "ended");
    assert.equal(view.scores?.[1].hand.some((card) => card.id === "b9"), true);
    assert.equal(view.scores?.[1].points, 11);
  });

  it("sorts a hand by color, then rank, with wilds last", () => {
    const sorted = sortHand([
      card("w", "wild", "wild4"),
      card("b", "blue", "2"),
      card("r2", "red", "9"),
      card("r1", "red", "1"),
      card("y", "yellow", "skip"),
    ]);
    assert.deepEqual(sorted.map((c) => c.id), ["r1", "r2", "y", "b", "w"]);
  });

  it("charges the full stacked wild-four penalty after a challenge", () => {
    const state = force(createMatch(seats, rules({ challenge: true, stackDraw: true }), 1, 1), [
      [card("x", "wild", "wild4"), card("keep", "red", "2")],
      [card("z", "wild", "wild4"), card("w", "blue", "1")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x"], color: "blue" }, 2);
    assert.equal(state.phase, "challenge");
    applyAction(state, "b", { type: "play", cardIds: ["z"] }, 3);
    assert.equal(state.phase, "chooseColor");
    applyAction(state, "b", { type: "chooseColor", color: "green" }, 4);
    assert.equal(state.pendingDraw, 8);
    assert.equal(state.phase, "challenge");
    const before = state.players[1].hand.length;
    applyAction(state, "a", { type: "challenge" }, 5);
    assert.equal(state.players[1].hand.length, before + 8);
  });
});

describe("last card, timers, and hidden hands", () => {
  it("lets an opponent catch a missed last-card call", () => {
    const state = force(createMatch(seats, rules(), 1, 1), [
      [card("x", "red", "3"), card("y", "blue", "1")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 2);
    assert.equal(state.unoVulnerableId, "a");
    applyAction(state, "b", { type: "catchUno", targetId: "a" }, 3);
    assert.equal(state.players[0].hand.length, 3);
  });

  it("does not penalize a player who called", () => {
    const state = force(createMatch(seats, rules(), 1, 1), [
      [card("x", "red", "3"), card("y", "blue", "1")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "callUno" }, 2);
    applyAction(state, "a", { type: "play", cardIds: ["x"] }, 3);
    assert.equal(state.unoVulnerableId, null);
    assert.throws(() => applyAction(state, "b", { type: "catchUno", targetId: "a" }, 4));
  });

  it("auto-plays when the turn timer expires", () => {
    const state = force(createMatch(seats, rules({ fastTimer: true }), 1_000, 1), [
      [card("x", "red", "3"), card("y", "blue", "1")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    state.rules.fastTimer = true;
    state.turnDeadline = 2_000;
    tick(state, 2_500);
    assert.equal(state.players[0].hand.length, 1);
    assert.notEqual(state.turnIndex, 0);
  });

  it("records a tie when timed scores match", () => {
    const state = force(createMatch(seats, rules({ matchLimit: true }), 1, 1), [
      [card("x", "blue", "3")],
      [card("z", "green", "3")],
    ], card("t", "red", "9"));
    state.matchDeadline = 5;
    assert.equal(tick(state, 6), true);
    assert.equal(state.phase, "ended");
    assert.equal(state.winnerIds.length, 2);
    assert.equal(state.winnerId, null);
  });

  it("ends a timed match with the fewest points, then fewest cards", () => {
    const state = force(createMatch(seats, rules({ matchLimit: true }), 1_000, 1), [
      [card("x", "red", "9")],
      [card("z", "green", "1"), card("w", "blue", "1")],
    ], card("t", "red", "9"));
    state.matchDeadline = 2_000;
    tick(state, 2_000);
    assert.equal(state.phase, "ended");
    assert.equal(state.winnerId, "b");
    assert.equal(handPoints(state.players[1].hand), 2);
  });

  it("never includes another player's cards in a view", () => {
    const state = createMatch(seats, rules(), 1, 99);
    const view = viewFor(state, "a");
    assert.equal(view.hand.length, state.players[0].hand.length);
    assert.equal(view.players[1].hand, undefined);
    assert.equal(view.players[1].cardCount, state.players[1].hand.length);
    const encoded = JSON.stringify(view);
    for (const card of state.players[1].hand) {
      assert.equal(encoded.includes(card.id), false);
    }
  });
});

describe("discard all", () => {
  it("plays on the active color or on another Discard All, and scores 20", () => {
    const state = force(createMatch(seats, rules(), 1, 1), [
      [card("da", "red", "discardAll"), card("keep", "blue", "2")],
      [card("z", "green", "4")],
    ], card("t", "blue", "discardAll"), "blue");
    const view = viewFor(state, "a");
    assert.equal(view.playableIds.includes("da"), true);
    applyAction(state, "a", { type: "play", cardIds: ["da"] }, 2);
    assert.equal(state.currentColor, "red");
    assert.equal(state.turnIndex, 1);
    assert.equal(handPoints([card("da", "red", "discardAll")]), 20);

    const blocked = force(createMatch(seats, rules(), 1, 1), [
      [card("da", "red", "discardAll"), card("keep", "blue", "2")],
      [card("z", "green", "4")],
    ], card("t", "blue", "5"), "blue");
    assert.equal(viewFor(blocked, "a").playableIds.includes("da"), false);
  });

  it("discards every other card of that color and then passes the turn", () => {
    const state = force(createMatch(seats, rules(), 1, 1), [
      [card("da", "red", "discardAll"), card("r1", "red", "3"), card("r2", "red", "skip"), card("b1", "blue", "8"), card("w", "wild", "wild")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    applyAction(state, "a", { type: "play", cardIds: ["da"] }, 2);
    assert.deepEqual(state.players[0].hand.map((c) => c.id).sort(), ["b1", "w"]);
    assert.deepEqual(state.discard.map((c) => c.id), ["t", "r1", "r2", "da"]);
    assert.equal(viewFor(state, "b").discardTop.id, "da");
    assert.equal(state.lastDump?.cards.length, 2);
    assert.equal(state.turnIndex, 1);
    assert.equal(state.phase, "play");
    assert.equal(state.direction, 1);
  });

  it("applies the last-card call, wins on an empty hand, and counts leftover points", () => {
    const uno = force(createMatch(seats, rules(), 1, 1), [
      [card("da", "green", "discardAll"), card("g1", "green", "1"), card("left", "yellow", "4")],
      [card("z", "blue", "4")],
    ], card("t", "green", "7"));
    applyAction(uno, "a", { type: "play", cardIds: ["da"] }, 2);
    assert.equal(uno.players[0].hand.length, 1);
    assert.equal(uno.unoVulnerableId, "a");

    const win = force(createMatch(seats, rules(), 1, 1), [
      [card("da", "yellow", "discardAll"), card("y1", "yellow", "9")],
      [card("z", "blue", "4"), card("left", "red", "discardAll")],
    ], card("t", "yellow", "2"));
    applyAction(win, "a", { type: "play", cardIds: ["da"] }, 2);
    assert.equal(win.phase, "ended");
    assert.equal(win.winnerId, "a");
    assert.equal(handPoints(win.players[1].hand), 24);
  });

  it("treats a drawn Discard All as playable and requires that play", () => {
    const state = force(createMatch(seats, rules({ mustPlayDrawn: true }), 1, 1), [
      [card("x", "blue", "3")],
      [card("z", "green", "4")],
    ], card("t", "red", "9"));
    state.drawPile = [card("drawn", "red", "discardAll")];
    applyAction(state, "a", { type: "draw" }, 2);
    assert.equal(state.phase, "drawn");
    assert.equal(state.drawnCardId, "drawn");
    assert.throws(() => applyAction(state, "a", { type: "pass" }, 3), /Play the card/);
    applyAction(state, "a", { type: "play", cardIds: ["drawn"] }, 4);
    assert.equal(state.players[0].hand.some((c) => c.color === "red"), false);
    assert.equal(state.turnIndex, 1);
  });

  it("plays identical Discard All cards together and stays out of a draw stack", () => {
    const together = force(createMatch(seats, rules({ identical: true }), 1, 1), [
      [card("da1", "blue", "discardAll"), card("da2", "blue", "discardAll"), card("b1", "blue", "6"), card("r1", "red", "1")],
      [card("z", "green", "4")],
    ], card("t", "blue", "3"));
    applyAction(together, "a", { type: "play", cardIds: ["da1", "da2"] }, 2);
    assert.deepEqual(together.players[0].hand.map((c) => c.id), ["r1"]);

    const stacked = force(createMatch(seats, rules({ stackDraw: true }), 1, 1), [
      [card("da", "red", "discardAll"), card("d2", "red", "draw2")],
      [card("z", "green", "4")],
    ], card("t", "red", "draw2"));
    stacked.pendingDraw = 2;
    stacked.pendingKind = "draw2";
    assert.equal(viewFor(stacked, "a").playableIds.includes("da"), false);
    assert.equal(viewFor(stacked, "a").playableIds.includes("d2"), true);
  });

  it("leaves Discard All on top for every color and limits the next player's cards", () => {
    const colors = ["red", "yellow", "green", "blue"] as const;
    for (const color of colors) {
      for (const count of [0, 3]) {
        for (const bots of [false, true]) {
          const others = colors.filter((c) => c !== color);
          const matching: Card[] = [
            card("m1", color, "0"),
            card("m2", color, "7"),
            card("m3", color, "draw2"),
          ].slice(0, count);
          const hand: Card[] = [
            ...matching,
            card("keep1", others[0], "2"),
            card("keep2", others[1], "4"),
          ];
          hand.splice(bots ? 0 : hand.length, 0, card("da", color, "discardAll"));
          const base = createMatch(seats, rules({ zeroSeven: true, stackDraw: true }), 1, 1);
          force(base, [
            hand,
            [
              card("match", color, "5"),
              card("other", others[0], "6"),
              card("sameNumber", others[0], "7"),
              card("otherAll", others[2], "discardAll"),
              card("wild", "wild", "wild"),
              card("wild4", "wild", "wild4"),
            ],
          ], card("t", others[0], "discardAll"));
          for (const engine of [clientEngine, serverEngine]) {
            const state = structuredClone(base);
            if (bots) engine.playForAway(state, 2);
            else engine.applyAction(state, "a", { type: "play", cardIds: ["da"] }, 2);
            assert.deepEqual(state.discard.map((c) => c.id), ["t", ...matching.map((c) => c.id), "da"]);
            assert.deepEqual(state.players[0].hand.map((c) => c.id), ["keep1", "keep2"]);
            assert.equal(state.currentColor, color);
            assert.equal(state.phase, "play");
            assert.equal(state.turnIndex, 1);
            assert.equal(state.direction, 1);
            assert.equal(state.pendingDraw, 0);
            const view = engine.viewFor(state, "b");
            assert.equal(view.discardTop.id, "da");
            assert.deepEqual(view.playableIds, ["match", "otherAll", "wild", "wild4"]);
            assert.throws(() => engine.applyAction(structuredClone(state), "b", { type: "play", cardIds: ["sameNumber"] }, 3), /cannot be played/);
            for (const id of view.playableIds) {
              assert.doesNotThrow(() => engine.applyAction(structuredClone(state), "b", { type: "play", cardIds: [id] }, 3));
            }
          }
        }
      }
    }
  });

  it("keeps Discard All on top when it ends the round", () => {
    for (const engine of [clientEngine, serverEngine]) {
      for (const matching of [[], [card("y1", "yellow", "9"), card("y2", "yellow", "skip")]]) {
        const state = force(createMatch(seats, rules(), 1, 1), [
          [card("da", "yellow", "discardAll"), ...matching],
          [card("z", "blue", "4")],
        ], card("t", "yellow", "2"));
        engine.applyAction(state, "a", { type: "play", cardIds: ["da"] }, 2);
        assert.equal(state.phase, "ended");
        assert.equal(state.winnerId, "a");
        assert.deepEqual(state.discard.map((c) => c.id), ["t", ...matching.map((c) => c.id), "da"]);
        assert.equal(engine.viewFor(state, "b").discardTop.id, "da");
        assert.equal(state.currentColor, "yellow");
      }
    }
  });

  it("leaves Discard All cards out of the deck when the rule is off", () => {
    const state = createMatch(seats, rules({ discardAll: false }), 1, 7);
    const cards = [...state.players.flatMap((p) => p.hand), ...state.drawPile, ...state.discard];
    assert.equal(cards.length, 108);
    assert.equal(cards.some((c) => c.rank === "discardAll"), false);
  });
});

describe("full matches", () => {
  function playOut(count: number, seed: number) {
    const table = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
    const state = createMatch(table, rules({ identical: true, stackDraw: true, challenge: true, mustPlayDrawn: true }), 1, seed);
    let now = 10;
    let guard = 0;
    while (state.phase !== "ended" && guard++ < 4000) {
      now += 1;
      const actorId =
        state.phase === "chooseColor" ? state.wildPlayerId! :
        state.phase === "chooseSwap" ? state.swapPlayerId! :
        state.players[state.turnIndex].id;
      const actor = state.players.find((p) => p.id === actorId)!;
      if (state.phase === "chooseColor") {
        applyAction(state, actorId, { type: "chooseColor", color: "red" }, now);
      } else if (state.phase === "chooseSwap") {
        const target = state.players.find((p) => p.id !== actorId)!;
        applyAction(state, actorId, { type: "chooseSwap", targetId: target.id }, now);
      } else if (state.phase === "challenge") {
        applyAction(state, actorId, { type: "acceptDraw" }, now);
      } else if (state.phase === "drawn") {
        const drawn = actor.hand.find((c) => c.id === state.drawnCardId);
        if (drawn) applyAction(state, actorId, { type: "play", cardIds: [drawn.id], color: "blue" }, now);
        else applyAction(state, actorId, { type: "pass" }, now);
      } else {
        if (actor.hand.length === 2) applyAction(state, actorId, { type: "callUno" }, now);
        const view = viewFor(state, actorId);
        const pick = view.playableIds[0];
        if (pick) applyAction(state, actorId, { type: "play", cardIds: [pick], color: "green" }, now);
        else applyAction(state, actorId, { type: "draw" }, now);
      }
      const ids = new Set<string>();
      for (const p of state.players) for (const c of p.hand) {
        assert.equal(ids.has(c.id), false);
        ids.add(c.id);
      }
      for (const c of state.drawPile) ids.add(c.id);
      for (const c of state.discard) ids.add(c.id);
      assert.equal(ids.size, 112);
    }
    assert.equal(state.phase, "ended");
    assert.ok(state.winnerId);
    assert.equal(state.players.find((p) => p.id === state.winnerId)?.hand.length, 0);
  }

  it("finishes a two-player match", () => playOut(2, 123));
  it("finishes a four-player match", () => playOut(4, 456));
  it("finishes a six-player match", () => playOut(6, 789));
});
