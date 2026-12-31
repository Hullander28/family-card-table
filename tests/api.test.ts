import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, describe, it } from "node:test";
import pg from "pg";

const API = process.env.API_URL || "http://127.0.0.1:8787";
const KEY = process.env.CARDTABLE_CLIENT_KEY || "sb_publishable_f8G6BI43nblKDUOrMIIFGQ_dqG_Upl3";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://cardtable:cardtable@127.0.0.1:5432/cardtable";

const db = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function call(op: string, body: Record<string, unknown> = {}, session = "", key = KEY) {
  const headers: Record<string, string> = { "content-type": "application/json", apikey: key };
  if (session) headers["x-cardtable-session"] = session;
  const res = await fetch(API, { method: "POST", headers, body: JSON.stringify({ op, ...body }) });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, text: JSON.stringify(data) };
}

async function reset() {
  await db.query(`
    truncate cardtable.match_players, cardtable.matches, cardtable.table_events, cardtable.table_seats,
      cardtable.tables, cardtable.invites, cardtable.sessions, cardtable.login_attempts, cardtable.players,
      cardtable.owner_setup
    restart identity cascade
  `);
}

async function register(email: string, displayName: string, password = "table1") {
  const registered = await call("auth.register", { email, password, displayName });
  assert.equal(registered.status, 200, registered.text);
  return registered.data.session as string;
}

before(async () => {
  await reset();
});

after(async () => {
  await db.end();
});

describe("cardtable api", () => {
  it("lets anyone create an account with email and password", async () => {
    const missing = await call("auth.status", {}, "", "");
    assert.equal(missing.status, 401);

    const status = await call("auth.status");
    assert.equal(status.status, 200);
    assert.equal(status.data.player, null);
    assert.equal(status.data.setupRequired, undefined);

    const bad = await call("auth.register", { email: "not-an-email", password: "table1", displayName: "Steven" });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /email/i);

    const owner = await register("Steven@Example.com", "Steven");
    const stored = await db.query("select email, password_hash from cardtable.players where lower(email) = 'steven@example.com'");
    assert.equal(stored.rows[0].email, "steven@example.com");
    assert.match(stored.rows[0].password_hash, /^pbkdf2\$120000\$/);
    assert.equal(stored.rows[0].password_hash.includes("table1"), false);

    const sessions = await db.query("select token_hash from cardtable.sessions");
    assert.equal(sessions.rows[0].token_hash, sha256(owner));
    assert.notEqual(sessions.rows[0].token_hash, owner);

    const duplicate = await call("auth.register", {
      email: "steven@example.com",
      password: "table1",
      displayName: "Other",
    });
    assert.equal(duplicate.status, 409);

    const badIcon = await call("auth.avatar", { avatar: "dragon" }, owner);
    assert.equal(badIcon.status, 400);
    const savedIcon = await call("auth.avatar", { avatar: "fox" }, owner);
    assert.equal(savedIcon.status, 200, savedIcon.text);
    const afterIcon = await call("auth.status", {}, owner);
    assert.equal(afterIcon.data.player.avatar, "fox");

    const setup = await call("auth.setup", { email: "x@example.com", password: "table1", displayName: "X" });
    assert.equal(setup.status, 410);
    const invite = await call("invite.create", {}, owner);
    assert.equal(invite.status, 410);
  });

  it("carries over an older account that has no email yet", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const hashRows = await db.query("select password_hash from cardtable.players where email = 'steven@example.com'");
    await db.query(
      `insert into cardtable.players (id, username, display_name, password_hash, is_owner, avatar_color)
       values ($1, 'oldsteven', 'Steven', $2, true, '#087cba')`,
      [id, hashRows.rows[0].password_hash],
    );
    const legacy = await call("auth.login", { email: "oldsteven", password: "table1" });
    assert.equal(legacy.status, 200, legacy.text);
    const blocked = await call("lobby", {}, legacy.data.session);
    assert.equal(blocked.status, 403);
    const saved = await call("auth.setEmail", { email: "steven.owner@example.com" }, legacy.data.session);
    assert.equal(saved.status, 200, saved.text);
    const lobby = await call("lobby", {}, legacy.data.session);
    assert.equal(lobby.status, 200, lobby.text);
    const again = await call("auth.login", { email: "oldsteven", password: "table1" });
    assert.equal(again.status, 200, again.text);
    const byEmail = await call("auth.login", { email: "  Steven.Owner@Example.com  ", password: "table1" });
    assert.equal(byEmail.status, 200, byEmail.text);
    const spaced = await call("auth.login", { email: "steven.owner@example.com", password: " table1 " });
    assert.equal(spaced.status, 200, spaced.text);
    const hash = await db.query("select password_hash from cardtable.players where id = $1", [id]);
    assert.equal(hash.rows[0].password_hash, hashRows.rows[0].password_hash);
  });

  it("signs in converted accounts and lets a signed-in player change password", async () => {
    await db.query("delete from cardtable.login_attempts");
    const wrong = await call("auth.login", { email: "OLDSTEVEN", password: "nope!!" });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.data.error, "Email, username, or password is wrong.");
    const caps = await call("auth.login", { username: "OldSteven", password: "table1" });
    assert.equal(caps.status, 200, caps.text);

    const changed = await call("auth.changePassword", { currentPassword: "table1", newPassword: "table2" }, caps.data.session);
    assert.equal(changed.status, 200, changed.text);
    const oldPass = await call("auth.login", { email: "steven.owner@example.com", password: "table1" });
    assert.equal(oldPass.status, 401);
    const newPass = await call("auth.login", { email: "steven.owner@example.com", password: "table2" });
    assert.equal(newPass.status, 200, newPass.text);

    const first = await call("auth.login", { email: "steven.owner@example.com", password: "wrong!!" });
    const second = await call("auth.login", { email: "steven.owner@example.com", password: "wrong!!" });
    assert.equal(first.status, 401);
    assert.equal(second.status, 401);
    const fails = await db.query("select count(*)::int as n from cardtable.login_attempts where username = 'steven.owner@example.com' and not succeeded");
    assert.equal(fails.rows[0].n, 1);

    for (let i = 0; i < 8; i++) {
      await call("auth.login", { email: "nobody@example.com", password: "nope!!" });
      await new Promise((resolve) => setTimeout(resolve, 1100));
    }
    const limited = await call("auth.login", { email: "nobody@example.com", password: "table1" });
    assert.equal(limited.status, 429);
    assert.match(limited.data.error, /few minutes/i);
    await db.query("delete from cardtable.login_attempts");
  });

  it("rate limits repeated failed logins", async () => {
    await db.query("delete from cardtable.login_attempts");
    for (let i = 0; i < 8; i++) {
      const failed = await call("auth.login", { email: "steven@example.com", password: "nope!!" });
      assert.equal(failed.status, 401);
      await new Promise((resolve) => setTimeout(resolve, 1100));
    }
    const blocked = await call("auth.login", { email: "steven@example.com", password: "table1" });
    assert.equal(blocked.status, 429);
    await db.query("delete from cardtable.login_attempts");
    const ok = await call("auth.login", { email: "STEVEN@example.com", password: "table1" });
    assert.equal(ok.status, 200, ok.text);
  });

  it("keeps hidden hands off the wire and serializes concurrent moves", async () => {
    const guest = await register("britt@example.com", "Britt");
    const ownerLogin = await call("auth.login", { email: "steven@example.com", password: "table1" });
    const owner = ownerLogin.data.session as string;

    const created = await call("table.create", {
      mode: "duo",
      maxPlayers: 2,
      theme: "classic",
      rules: { fastTimer: false, matchLimit: false },
    }, owner);
    assert.equal(created.status, 200, created.text);
    const code = created.data.code as string;
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
    const joined = await call("table.join", { code }, guest);
    assert.equal(joined.status, 200, joined.text);
    const started = await call("table.action", { code, action: "start" }, owner);
    assert.equal(started.status, 200, started.text);
    assert.equal(started.data.rules.discardAll, true);
    assert.equal(started.data.game.lastDump, null);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    assert.equal(started.text.includes("game_state"), false);
    assert.ok(started.data.game?.hand?.length > 0);
    const blocked = await call("table.create", { mode: "duo", maxPlayers: 2 }, guest);
    assert.equal(blocked.status, 400);
    assert.match(blocked.data.error, /Return to table/);
    if (started.data.game.phase === "chooseColor") {
      const chooser = started.data.game.turnPlayerId === started.data.game.players[0].id ? owner : guest;
      const chosen = await call("table.action", { code, action: "play", move: { type: "chooseColor", color: "red" } }, chooser);
      assert.equal(chosen.status, 200, chosen.text);
    }

    const raw = await db.query("select game_state from cardtable.tables where code = $1", [code]);
    const state = raw.rows[0].game_state;
    const dealt = [...state.players.flatMap((person: { hand: { rank: string }[] }) => person.hand), ...state.drawPile, ...state.discard];
    assert.equal(dealt.filter((card: { rank: string }) => card.rank === "discardAll").length, 4);
    const ownerId = state.players[0].id;
    const guestId = state.players[1].id;
    const ownerView = await call("table.get", { code }, owner);
    const guestView = await call("table.get", { code }, guest);
    const ownerCards = state.players.find((p: { id: string }) => p.id === ownerId).hand.map((c: { id: string }) => c.id);
    const guestCards = state.players.find((p: { id: string }) => p.id === guestId).hand.map((c: { id: string }) => c.id);
    for (const id of guestCards) assert.equal(ownerView.text.includes(`"id":"${id}"`), false, `owner saw ${id}`);
    for (const id of ownerCards) assert.equal(guestView.text.includes(`"id":"${id}"`), false, `guest saw ${id}`);
    for (const player of ownerView.data.game.players) {
      if (player.id !== ownerView.data.game.you) assert.equal(player.hand, undefined);
    }

    const turnId = ownerView.data.game.turnPlayerId as string;
    const actor = turnId === ownerId ? owner : guest;
    const view = turnId === ownerId ? ownerView.data : guestView.data;
    assert.equal(view.game.phase, "play", JSON.stringify(view.game.phase));
    const cardId = view.game.playableIds[0] || view.game.hand[0].id;
    const move = view.game.playableIds.length
      ? { type: "play", cardIds: [cardId] }
      : { type: "draw" };
    const [first, second] = await Promise.all([
      call("table.action", { code, action: "play", move }, actor),
      call("table.action", { code, action: "play", move }, actor),
    ]);
    const statuses = [first.status, second.status].sort((a, b) => a - b);
    assert.equal(statuses[0], 200, `${first.text} / ${second.text}`);
    assert.ok(statuses[1] === 200 || statuses[1] === 400 || statuses[1] === 409, `${first.text} / ${second.text}`);
    const after = await db.query("select game_state from cardtable.tables where code = $1", [code]);
    const hands = after.rows[0].game_state.players.flatMap((p: { hand: { id: string }[] }) => p.hand.map((c) => c.id));
    assert.equal(new Set(hands).size, hands.length);
  });

  it("advances a timed-out turn on the next locked table read", async () => {
    const owner = await register("timer-a@example.com", "Timer A");
    const guest = await register("timer-b@example.com", "Timer B");
    const created = await call("table.create", {
      mode: "duo",
      theme: "midnight",
      rules: { fastTimer: true, matchLimit: false },
    }, owner);
    const code = created.data.code as string;
    await call("table.join", { code }, guest);
    const started = await call("table.action", { code, action: "start" }, owner);
    assert.equal(started.status, 200, started.text);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const ready = await call("table.get", { code }, owner);
    const beforeTurn = ready.data.game.turnPlayerId;
    const beforeSeq = started.data.game.seq;
    await db.query(
      `update cardtable.tables
       set game_state = jsonb_set(game_state, '{turnDeadline}', to_jsonb((extract(epoch from now()) * 1000 - 1000)::bigint))
       where code = $1`,
      [code],
    );
    const ticked = await call("table.get", { code }, owner);
    assert.equal(ticked.status, 200, ticked.text);
    assert.ok(ticked.data.game.seq > beforeSeq || ticked.data.game.turnPlayerId !== beforeTurn, ticked.text);
  });

  it("keeps a match moving after a player leaves with the turn timer off", async () => {
    const owner = await register("away-a@example.com", "Away A");
    const guest = await register("away-b@example.com", "Away B");
    const created = await call("table.create", {
      mode: "duo",
      rules: { fastTimer: false, matchLimit: false },
    }, owner);
    const code = created.data.code as string;
    await call("table.join", { code }, guest);
    const started = await call("table.action", { code, action: "start" }, owner);
    assert.equal(started.status, 200, started.text);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const opened = await call("table.get", { code }, owner);
    if (opened.data.game.phase === "chooseColor") {
      const chooser = opened.data.game.turnPlayerId === opened.data.seats[0].id ? owner : guest;
      await call("table.action", { code, action: "play", move: { type: "chooseColor", color: "red" } }, chooser);
    }
    const before = await call("table.get", { code }, owner);
    const actorId = before.data.game.turnPlayerId as string;
    const actor = actorId === before.data.seats.find((seat: { id: string }) => seat.id === actorId)?.id && actorId === (await call("table.get", { code }, owner)).data.game.you
      ? owner
      : guest;
    const leaver = before.data.game.you === actorId ? owner : guest;
    const watcher = leaver === owner ? guest : owner;
    const left = await call("table.action", { code, action: "leave" }, leaver);
    assert.equal(left.status, 200, left.text);
    const moved = await call("table.get", { code }, watcher);
    assert.equal(moved.status, 200, moved.text);
    assert.ok(moved.data.game.seq > before.data.game.seq, moved.text);
    const returned = await call("table.get", { code }, leaver);
    assert.equal(returned.status, 200, returned.text);
  });

  it("starts a rematch after both players vote", async () => {
    const owner = await register("rematch-a@example.com", "Rematch A");
    const guest = await register("rematch-b@example.com", "Rematch B");
    const created = await call("table.create", { mode: "duo", rules: { fastTimer: false, matchLimit: false } }, owner);
    const code = created.data.code as string;
    await call("table.join", { code }, guest);
    const started = await call("table.action", { code, action: "start" }, owner);
    assert.equal(started.status, 200, started.text);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await db.query(
      `update cardtable.tables
       set status = 'finished',
           game_state = jsonb_set(jsonb_set(game_state, '{phase}', '"ended"'), '{winnerId}', to_jsonb(game_state->'players'->0->>'id'))
       where code = $1`,
      [code],
    );
    const first = await call("table.action", { code, action: "rematch" }, owner);
    assert.equal(first.status, 200, first.text);
    assert.equal(first.data.status, "finished");
    const second = await call("table.action", { code, action: "rematch" }, guest);
    assert.equal(second.status, 200, second.text);
    assert.equal(second.data.status, "playing");
    assert.equal(second.data.game.phase === "play" || second.data.game.phase === "chooseColor", true);
  });

  it("denies a browser role any read of the private schema", async () => {
    await db.query(`
      do $$
      begin
        if not exists (select 1 from pg_roles where rolname = 'cardtable_outsider') then
          create role cardtable_outsider login password 'outsider';
        end if;
      end $$;
    `);
    const outsider = new pg.Client({
      connectionString: "postgres://cardtable_outsider:outsider@127.0.0.1:5432/cardtable",
    });
    await outsider.connect();
    await assert.rejects(() => outsider.query("select * from cardtable.players"), /permission denied|does not exist/i);
    await outsider.end();
  });
});
