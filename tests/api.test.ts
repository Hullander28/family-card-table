import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import pg from "pg";

const API = process.env.API_URL || "http://127.0.0.1:8787";
const KEY = process.env.CARDTABLE_CLIENT_KEY || "sb_publishable_f8G6BI43nblKDUOrMIIFGQ_dqG_Upl3";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://cardtable:cardtable@127.0.0.1:5432/cardtable";
const SETUP = `local-${randomBytes(12).toString("hex")}`;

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

async function openSetup() {
  await db.query("insert into cardtable.owner_setup (id, code_hash) values (1, $1)", [sha256(SETUP)]);
}

async function ownerSession() {
  const setup = await call("auth.setup", {
    username: "steven",
    password: "table1",
    displayName: "Steven",
    setupCode: SETUP,
  });
  assert.equal(setup.status, 200, setup.text);
  return setup.data.session as string;
}

async function invitePlayer(owner: string, username: string, displayName: string) {
  const invite = await call("invite.create", {}, owner);
  assert.equal(invite.status, 200, invite.text);
  const registered = await call("auth.register", {
    username,
    password: "table1",
    displayName,
    invite: invite.data.code,
  });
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
  it("rejects a missing client key and a first visitor without the setup code", async () => {
    const missing = await call("auth.status", {}, "", "");
    assert.equal(missing.status, 401);

    const status = await call("auth.status");
    assert.equal(status.status, 200);
    assert.equal(status.data.setupRequired, true);
    assert.equal(status.data.setupReady, false);

    const claim = await call("auth.setup", {
      username: "intruder",
      password: "table1",
      displayName: "Intruder",
      setupCode: "guess",
    });
    assert.equal(claim.status, 403);
    const owners = await db.query("select count(*)::int as n from cardtable.players where is_owner");
    assert.equal(owners.rows[0].n, 0);
  });

  it("creates the owner only with the stored setup hash, then single-use invites", async () => {
    await openSetup();
    const ready = await call("auth.status");
    assert.equal(ready.data.setupReady, true);

    const wrong = await call("auth.setup", {
      username: "steven",
      password: "table1",
      displayName: "Steven",
      setupCode: "wrong-code",
    });
    assert.equal(wrong.status, 403);

    const owner = await ownerSession();
    const stored = await db.query("select password_hash, is_owner from cardtable.players where username = 'steven'");
    assert.equal(stored.rows[0].is_owner, true);
    assert.match(stored.rows[0].password_hash, /^pbkdf2\$120000\$/);
    assert.equal(stored.rows[0].password_hash.includes("table1"), false);

    const sessions = await db.query("select token_hash from cardtable.sessions");
    assert.equal(sessions.rows.length, 1);
    assert.equal(sessions.rows[0].token_hash, sha256(owner));
    assert.notEqual(sessions.rows[0].token_hash, owner);

    const used = await db.query("select used_at from cardtable.owner_setup where id = 1");
    assert.ok(used.rows[0].used_at);

    const again = await call("auth.setup", {
      username: "other",
      password: "table1",
      displayName: "Other",
      setupCode: SETUP,
    });
    assert.equal(again.status, 403);

    const guest = await invitePlayer(owner, "britt", "Britt");
    const invite = await call("invite.create", {}, owner);
    const reuse = await call("auth.register", {
      username: "copycat",
      password: "table1",
      displayName: "Copy",
      invite: invite.data.code,
    });
    assert.equal(reuse.status, 200);
    const second = await call("auth.register", {
      username: "late",
      password: "table1",
      displayName: "Late",
      invite: invite.data.code,
    });
    assert.equal(second.status, 403);

    const guestInvite = await call("invite.create", {}, guest);
    assert.equal(guestInvite.status, 403);
  });

  it("rate limits repeated failed logins", async () => {
    await db.query("delete from cardtable.login_attempts");
    for (let i = 0; i < 8; i++) {
      const failed = await call("auth.login", { username: "steven", password: "nope!!" });
      assert.equal(failed.status, 401);
    }
    const blocked = await call("auth.login", { username: "steven", password: "table1" });
    assert.equal(blocked.status, 429);
    await db.query("delete from cardtable.login_attempts");
    const ok = await call("auth.login", { username: "steven", password: "table1" });
    assert.equal(ok.status, 200, ok.text);
  });

  it("keeps hidden hands off the wire and serializes concurrent moves", async () => {
    const ownerLogin = await call("auth.login", { username: "steven", password: "table1" });
    const guestLogin = await call("auth.login", { username: "britt", password: "table1" });
    const owner = ownerLogin.data.session as string;
    const guest = guestLogin.data.session as string;

    const created = await call("table.create", {
      mode: "duo",
      maxPlayers: 2,
      theme: "classic",
      rules: { fastTimer: false, matchLimit: false },
    }, owner);
    assert.equal(created.status, 200, created.text);
    const code = created.data.code as string;
    const joined = await call("table.join", { code }, guest);
    assert.equal(joined.status, 200, joined.text);
    const started = await call("table.action", { code, action: "start" }, owner);
    assert.equal(started.status, 200, started.text);
    assert.equal(started.text.includes("game_state"), false);
    assert.ok(started.data.game?.hand?.length > 0);

    const raw = await db.query("select game_state from cardtable.tables where code = $1", [code]);
    const state = raw.rows[0].game_state;
    const ownerId = state.players[0].id;
    const guestId = state.players[1].id;
    const ownerView = await call("table.get", { code }, owner);
    const guestView = await call("table.get", { code }, guest);
    const ownerCards = new Set(state.players.find((p: { id: string }) => p.id === ownerId).hand.map((c: { id: string }) => c.id));
    const guestCards = state.players.find((p: { id: string }) => p.id === guestId).hand.map((c: { id: string }) => c.id);
    for (const id of guestCards) assert.equal(ownerView.text.includes(`"id":"${id}"`), false, `owner saw ${id}`);
    for (const id of ownerCards) assert.equal(guestView.text.includes(`"id":"${id}"`), false, `guest saw ${id}`);
    for (const player of ownerView.data.game.players) {
      if (player.id !== ownerView.data.game.you) assert.equal(player.hand, undefined);
    }

    const turnId = started.data.game.turnPlayerId as string;
    const actor = turnId === ownerId ? owner : guest;
    const view = turnId === ownerId ? ownerView.data : guestView.data;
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
    const after = await db.query("select game_state, version from cardtable.tables where code = $1", [code]);
    const hands = after.rows[0].game_state.players.flatMap((p: { hand: { id: string }[] }) => p.hand.map((c) => c.id));
    assert.equal(new Set(hands).size, hands.length);
  });

  it("advances a timed-out turn on the next locked table read", async () => {
    const ownerLogin = await call("auth.login", { username: "steven", password: "table1" });
    const guestLogin = await call("auth.login", { username: "britt", password: "table1" });
    const owner = ownerLogin.data.session as string;
    const guest = guestLogin.data.session as string;
    const created = await call("table.create", {
      mode: "duo",
      theme: "midnight",
      rules: { fastTimer: true, matchLimit: false },
    }, owner);
    const code = created.data.code as string;
    await call("table.join", { code }, guest);
    const started = await call("table.action", { code, action: "start" }, owner);
    assert.equal(started.status, 200, started.text);
    const beforeTurn = started.data.game.turnPlayerId;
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

    const forced = await db.query(`
      select relname, relrowsecurity, relforcerowsecurity
      from pg_class
      join pg_namespace on pg_namespace.oid = pg_class.relnamespace
      where nspname = 'cardtable' and relkind = 'r'
      order by relname
    `);
    assert.ok(forced.rows.length >= 10);
    for (const row of forced.rows) {
      assert.equal(row.relrowsecurity, true, row.relname);
      assert.equal(row.relforcerowsecurity, true, row.relname);
    }
  });
});
