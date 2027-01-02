import {
  applyAction,
  createMatch,
  DEFAULT_RULES,
  handPoints,
  playForAway,
  tick,
  viewFor,
  assertNoHiddenCards,
  type Action,
  type GameState,
  type Rules,
} from "./engine.ts";

export type Row = Record<string, unknown>;

export type Sql = {
  query<T extends Row = Row>(text: string, params?: unknown[]): Promise<T[]>;
};

type Player = {
  id: string;
  username: string;
  email: string | null;
  display_name: string;
  is_owner: boolean;
  avatar_color: string;
  avatar: string | null;
};

const AVATAR_IDS = new Set([
  "steven", "britt", "hunter", "hoodie", "fox", "bulldog", "raccoon",
  "owl", "deer", "bear", "gi-man", "sunhat", "lion", "tiger",
]);

type TableRow = {
  id: string;
  code: string;
  host_id: string;
  mode: "duo" | "multi";
  max_players: number;
  rules: Rules;
  game_state: GameState | null;
  theme: string;
  status: "waiting" | "playing" | "finished";
  version: number;
  rematch_votes: string[];
};

const AVATARS = ["#087cba", "#d94d86", "#f17b16", "#62ad21", "#7b5cff", "#d64545"];
const ALLOWED_ORIGINS = new Set([
  "https://hullander28.github.io",
  "http://127.0.0.1:4173",
  "http://localhost:4173",
  "http://127.0.0.1:4174",
  "http://localhost:4174",
]);

class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function corsHeaders(origin: string | null) {
  const allow = origin && (ALLOWED_ORIGINS.has(origin) || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
    ? origin
    : "https://hullander28.github.io";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-cardtable-session, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
    "Cache-Control": "no-store",
  };
}

function json(data: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

function hex(bytes: ArrayBuffer | Uint8Array) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return [...view].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return hex(digest);
}

async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 120000 }, key, 256);
  return `pbkdf2$120000$${hex(salt)}$${hex(bits)}`;
}

async function verifyPassword(password: string, stored: string) {
  const [kind, iter, saltHex, hashHex] = stored.split("$");
  if (kind !== "pbkdf2" || !iter || !saltHex || !hashHex) return false;
  const salt = Uint8Array.from(saltHex.match(/.{2}/g)!.map((part) => parseInt(part, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: Number(iter) }, key, 256);
  const actual = hex(bits);
  if (actual.length !== hashHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ hashHex.charCodeAt(i);
  return diff === 0;
}

function newCode(length: number) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

function cleanUsername(value: string) {
  return value.trim().toLowerCase();
}

function validUsername(value: string) {
  return /^[a-z0-9_]{3,20}$/.test(value);
}

function cleanEmail(value: string) {
  return value.trim().toLowerCase();
}

function validEmail(value: string) {
  return value.length >= 6 && value.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function usernameFromEmail(email: string) {
  const local = email.split("@")[0]?.replace(/[^a-z0-9_]/g, "") ?? "";
  const base = (local.length >= 3 ? local : `player${local}`).slice(0, 16);
  return base;
}

function validPassword(value: string) {
  const password = value.trim();
  return password.length >= 6 && password.length <= 72;
}

async function passwordMatches(password: string, stored: string) {
  if (await verifyPassword(password, stored)) return true;
  const trimmed = password.trim();
  return trimmed !== password && await verifyPassword(trimmed, stored);
}

function validDisplayName(value: string) {
  const name = value.trim();
  return name.length >= 1 && name.length <= 18;
}

function normalizeRules(input: Partial<Rules> | null | undefined): Rules {
  const merged = { ...DEFAULT_RULES, ...(input ?? {}) };
  const allowed = new Set([0, 5, 10, 15, 30]);
  if (input && allowed.has(Number(input.turnSeconds))) merged.turnSeconds = Number(input.turnSeconds) as Rules["turnSeconds"];
  else if (input && input.fastTimer === false) merged.turnSeconds = 0;
  else if (input && input.fastTimer === true && input.turnSeconds == null) merged.turnSeconds = 5;
  else if (!allowed.has(merged.turnSeconds)) merged.turnSeconds = 30;
  merged.fastTimer = merged.turnSeconds > 0;
  merged.discardAll = merged.discardAll !== false;
  merged.mustPlayDrawn = merged.mustPlayDrawn !== false;
  return merged;
}

function asJson<T>(value: T | string | null): T | null {
  if (value == null) return null;
  if (typeof value === "string") return JSON.parse(value) as T;
  return value;
}

function clientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  return forwarded.split(",")[0]?.trim() || request.headers.get("cf-connecting-ip") || "unknown";
}

async function currentPlayer(sql: Sql, request: Request): Promise<Player | null> {
  const token = request.headers.get("x-cardtable-session") ?? "";
  if (!token) return null;
  const rows = await sql.query<Player>(
    `select p.id, p.username, p.email, p.display_name, p.is_owner, p.avatar_color, p.avatar
     from cardtable.sessions s
     join cardtable.players p on p.id = s.player_id
     where s.token_hash = $1 and s.expires_at > now()`,
    [await sha256(token)],
  );
  return rows[0] ?? null;
}

async function requirePlayer(sql: Sql, request: Request) {
  const player = await currentPlayer(sql, request);
  if (!player) throw new HttpError("Sign in required", 401);
  return player;
}

async function createSession(sql: Sql, playerId: string) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await sql.query(
    "insert into cardtable.sessions (token_hash, player_id, expires_at) values ($1, $2, now() + interval '30 days')",
    [await sha256(token), playerId],
  );
  return token;
}

async function rateLimited(sql: Sql, username: string, ipHash: string) {
  const rows = await sql.query<{ user_fails: string; ip_fails: string }>(
    `select
       count(*) filter (where username = $1 and not succeeded and attempted_at > now() - interval '15 minutes')::text as user_fails,
       count(*) filter (where ip_hash = $2 and not succeeded and attempted_at > now() - interval '15 minutes')::text as ip_fails
     from cardtable.login_attempts
     where attempted_at > now() - interval '15 minutes'`,
    [username, ipHash],
  );
  return Number(rows[0]?.user_fails ?? 0) >= 8 || Number(rows[0]?.ip_fails ?? 0) >= 20;
}

async function recordAttempt(sql: Sql, username: string, ipHash: string, succeeded: boolean) {
  await sql.query(
    "insert into cardtable.login_attempts (username, ip_hash, succeeded) values ($1, $2, $3)",
    [username, ipHash, succeeded],
  );
}

async function loadTable(sql: Sql, code: string, lock = false) {
  const rows = await sql.query<TableRow>(
    `select id, code, host_id, mode, max_players, rules, theme, status, game_state, version, rematch_votes
     from cardtable.tables where code = $1 ${lock ? "for update" : ""}`,
    [code.toUpperCase()],
  );
  const table = rows[0];
  if (!table) throw new HttpError("Table not found", 404);
  table.rules = normalizeRules(asJson<Rules>(table.rules as unknown as Rules));
  table.game_state = asJson<GameState>(table.game_state as unknown as GameState);
  if (table.game_state) table.game_state.rules = normalizeRules(table.game_state.rules);
  table.rematch_votes = asJson<string[]>(table.rematch_votes as unknown as string[]) ?? [];
  table.version = Number(table.version);
  table.max_players = Number(table.max_players);
  return table;
}

async function seatsFor(sql: Sql, tableId: string) {
  return sql.query<{ player_id: string; seat: number; display_name: string; avatar_color: string; avatar: string | null; last_seen: string }>(
    `select s.player_id, s.seat, p.display_name, p.avatar_color, p.avatar, s.last_seen
     from cardtable.table_seats s
     join cardtable.players p on p.id = s.player_id
     where s.table_id = $1
     order by s.seat`,
    [tableId],
  );
}

async function saveState(sql: Sql, table: TableRow, state: GameState | null, status: TableRow["status"], votes = table.rematch_votes) {
  const rows = await sql.query<{ version: number }>(
    `update cardtable.tables
     set game_state = $2::jsonb, status = $3, version = version + 1, rematch_votes = $4::jsonb, updated_at = now()
     where id = $1 and version = $5
     returning version`,
    [table.id, state ? JSON.stringify(state) : null, status, JSON.stringify(votes), table.version],
  );
  if (!rows[0]) throw new HttpError("Table changed, try again", 409);
  table.version = Number(rows[0].version);
  table.game_state = state;
  table.status = status;
  table.rematch_votes = votes;
}

async function recordMatch(sql: Sql, table: TableRow, state: GameState) {
  if (state.phase !== "ended") return;
  const existing = await sql.query(
    "select 1 from cardtable.matches where table_code = $1 and finished_at >= to_timestamp($2 / 1000.0)",
    [table.code, state.startedAt],
  );
  if (existing.length) return;
  const id = crypto.randomUUID();
  const winner = state.winnerIds.length === 1 ? state.winnerIds[0] : null;
  await sql.query(
    `insert into cardtable.matches (id, table_code, mode, player_count, winner_id, ended_by)
     values ($1, $2, $3, $4, $5, $6)`,
    [id, table.code, table.mode, state.players.length, winner, state.endReason ?? "empty"],
  );
  for (let seat = 0; seat < state.players.length; seat++) {
    const player = state.players[seat];
    await sql.query(
      `insert into cardtable.match_players (match_id, player_id, display_name, seat, won, points_left)
       values ($1, $2, $3, $4, $5, $6)`,
      [id, player.id, player.name, seat, state.winnerIds.includes(player.id), handPoints(player.hand)],
    );
  }
}

function actingPlayerId(state: GameState) {
  if (state.phase === "chooseColor" && state.wildPlayerId) return state.wildPlayerId;
  if (state.phase === "chooseSwap" && state.swapPlayerId) return state.swapPlayerId;
  if (state.phase === "challenge" && state.challenge) return state.challenge.victimId;
  return state.players[state.turnIndex]?.id ?? null;
}

async function refresh(sql: Sql, table: TableRow) {
  if (!table.game_state || table.status !== "playing") return table;
  const state = table.game_state;
  let changed = tick(state, Date.now());
  if (!state.rules.turnSeconds) {
    const seats = await seatsFor(sql, table.id);
    let guard = 0;
    while (state.phase !== "ended" && guard++ < 4) {
      const actorId = actingPlayerId(state);
      const seat = seats.find((item) => item.player_id === actorId);
      if (!seat || Date.now() - new Date(seat.last_seen).getTime() < 30000) break;
      playForAway(state, Date.now());
      changed = true;
    }
  }
  if (!changed) return table;
  const status = state.phase === "ended" ? "finished" : "playing";
  await saveState(sql, table, state, status, status === "finished" ? [] : table.rematch_votes);
  if (status === "finished") await recordMatch(sql, table, state);
  return table;
}

async function tableView(sql: Sql, player: Player, code: string, after = 0) {
  let table = await loadTable(sql, code, true);
  const seats = await seatsFor(sql, table.id);
  if (!seats.some((seat) => seat.player_id === player.id)) throw new HttpError("You are not at this table", 403);
  await sql.query(
    `update cardtable.table_seats set last_seen = now()
     where table_id = $1 and player_id = $2 and last_seen < now() - interval '2 seconds'`,
    [table.id, player.id],
  );
  table = await refresh(sql, table);
  const events = await sql.query<{ id: string; player_id: string; kind: string; payload: { text: string } }>(
    `select id::text, player_id, kind, payload
     from cardtable.table_events
     where table_id = $1 and id > $2
     order by id desc limit 12`,
    [table.id, after],
  );
  const now = Date.now();
  const game = table.game_state ? viewFor(table.game_state, player.id) : null;
  if (game) assertNoHiddenCards(game, player.id);
  return {
    code: table.code,
    hostId: table.host_id,
    mode: table.mode,
    maxPlayers: table.max_players,
    rules: table.rules,
    theme: table.theme,
    status: table.status,
    version: table.version,
    rematchVotes: table.rematch_votes,
    seats: seats.map((seat) => ({
      id: seat.player_id,
      name: seat.display_name,
      color: seat.avatar_color,
      avatar: seat.avatar,
      seat: Number(seat.seat),
      connected: now - new Date(seat.last_seen).getTime() < 8000,
    })),
    game,
    events: events.reverse(),
  };
}

async function activeSeat(sql: Sql, playerId: string, exceptTableId: string | null = null) {
  const rows = await sql.query<{ code: string; status: string }>(
    `select t.code, t.status
     from cardtable.table_seats s
     join cardtable.tables t on t.id = s.table_id
     where s.player_id = $1 and t.status in ('waiting', 'playing')
       and ($2::uuid is null or t.id <> $2::uuid)
     order by t.updated_at desc limit 1`,
    [playerId, exceptTableId],
  );
  return rows[0] ?? null;
}

function seatBlockMessage(seat: { code: string; status: string }) {
  return seat.status === "playing"
    ? `Return to table ${seat.code} before joining another`
    : `Leave table ${seat.code} before joining another`;
}

async function lobbyFor(sql: Sql, player: Player) {
  const active = await sql.query<{ code: string; status: string }>(
    `select t.code, t.status
     from cardtable.tables t
     join cardtable.table_seats s on s.table_id = t.id
     where s.player_id = $1 and t.status in ('waiting', 'playing', 'finished')
     order by t.updated_at desc limit 1`,
    [player.id],
  );
  const totals = await sql.query<{ wins: string; losses: string }>(
    `select
       count(*) filter (where won)::text as wins,
       count(*) filter (where not won)::text as losses
     from cardtable.match_players where player_id = $1`,
    [player.id],
  );
  const recent = await sql.query<{ id: string; player_count: number; winner_name: string | null; won: boolean; finished_at: string }>(
    `select m.id, m.player_count, w.display_name as winner_name, mp.won, m.finished_at
     from cardtable.match_players mp
     join cardtable.matches m on m.id = mp.match_id
     left join cardtable.players w on w.id = m.winner_id
     where mp.player_id = $1
     order by m.finished_at desc limit 6`,
    [player.id],
  );
  const opponents = await sql.query<{ id: string; display_name: string; avatar_color: string; avatar: string | null; wins: string; losses: string }>(
    `select p.id, p.display_name, p.avatar_color, p.avatar,
            count(*) filter (where mine.won and not theirs.won)::text as wins,
            count(*) filter (where theirs.won and not mine.won)::text as losses
     from cardtable.match_players mine
     join cardtable.match_players theirs on theirs.match_id = mine.match_id and theirs.player_id <> mine.player_id
     join cardtable.matches m on m.id = mine.match_id
     join cardtable.players p on p.id = theirs.player_id
     where mine.player_id = $1
     group by p.id, p.display_name, p.avatar_color, p.avatar
     order by count(*) desc, max(m.finished_at) desc`,
    [player.id],
  );
  return {
    activeCode: active[0]?.code ?? null,
    activeStatus: active[0]?.status ?? null,
    wins: Number(totals[0]?.wins ?? 0),
    losses: Number(totals[0]?.losses ?? 0),
    recent: recent.map((row) => ({
      id: row.id,
      players: Number(row.player_count),
      won: row.won,
      winner: row.winner_name,
      at: row.finished_at,
    })),
    opponents: opponents.map((row) => ({
      id: row.id,
      name: row.display_name,
      color: row.avatar_color,
      avatar: row.avatar,
      wins: Number(row.wins),
      losses: Number(row.losses),
    })),
  };
}

export async function handle(request: Request, sql: Sql) {
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (request.method !== "POST") return json({ error: "Use POST" }, 405, origin);
  const clientKey = request.headers.get("apikey") ?? "";
  const expectedKey = (typeof process !== "undefined" && process.env?.CARDTABLE_CLIENT_KEY)
    || "sb_publishable_f8G6BI43nblKDUOrMIIFGQ_dqG_Upl3";
  if (clientKey !== expectedKey) return json({ error: "Missing client key" }, 401, origin);

  try {
    const body = await request.json().catch(() => ({}));
    const op = String(body.op ?? "");

    if (op === "auth.status") {
      const player = await currentPlayer(sql, request);
      return json({ player }, 200, origin);
    }

    if (op === "auth.logout") {
      const token = request.headers.get("x-cardtable-session") ?? "";
      if (token) await sql.query("delete from cardtable.sessions where token_hash = $1", [await sha256(token)]);
      return json({ ok: true }, 200, origin);
    }

    if (op === "auth.setup" || op === "invite.create") {
      throw new HttpError("Accounts now use email and password. Refresh the page and create an account.", 410);
    }

    if (op === "auth.login" || op === "auth.register") {
      const password = String(body.password ?? "");
      const ipHash = await sha256(clientIp(request));

      if (op === "auth.login") {
        const identifier = cleanEmail(String(body.email ?? body.username ?? ""));
        if (!identifier || !validPassword(password)) {
          throw new HttpError("Enter your email or username and a password of at least 6 characters.");
        }
        if (await rateLimited(sql, identifier, ipHash)) {
          throw new HttpError("Too many sign-in attempts. Try again in a few minutes.", 429);
        }
        const rows = identifier.includes("@")
          ? await sql.query<{ id: string; password_hash: string; email: string | null }>(
            "select id, password_hash, email from cardtable.players where lower(email) = $1",
            [identifier],
          )
          : await sql.query<{ id: string; password_hash: string; email: string | null }>(
            "select id, password_hash, email from cardtable.players where username = $1",
            [identifier],
          );
        const ok = !!rows[0] && await passwordMatches(password, rows[0].password_hash);
        if (!ok) {
          const duplicate = await sql.query(
            `select 1 from cardtable.login_attempts
             where username = $1 and ip_hash = $2 and not succeeded
               and attempted_at > now() - interval '1 second'
             limit 1`,
            [identifier, ipHash],
          );
          if (!duplicate.length) await recordAttempt(sql, identifier, ipHash, false);
        } else {
          await recordAttempt(sql, identifier, ipHash, true);
        }
        if (!ok || !rows[0]) throw new HttpError("Email, username, or password is wrong.", 401);
        return json({ ok: true, session: await createSession(sql, rows[0].id) }, 200, origin);
      }

      const email = cleanEmail(String(body.email ?? ""));
      const displayName = String(body.displayName ?? "").trim();
      const storedPassword = password.trim();
      if (!validEmail(email)) throw new HttpError("Enter a valid email address.");
      if (!validPassword(storedPassword)) throw new HttpError("Use a password of at least 6 characters.");
      if (!validDisplayName(displayName)) throw new HttpError("Enter a display name, up to 18 characters.");
      if (await rateLimited(sql, email, ipHash)) {
        throw new HttpError("Too many sign-in attempts. Try again in a few minutes.", 429);
      }
      const taken = await sql.query("select 1 from cardtable.players where lower(email) = $1", [email]);
      if (taken.length) throw new HttpError("That email already has an account. Sign in instead.", 409);

      let username = usernameFromEmail(email);
      for (let i = 0; i < 6; i++) {
        const used = await sql.query("select 1 from cardtable.players where username = $1", [username]);
        if (!used.length && validUsername(username)) break;
        username = `${usernameFromEmail(email).slice(0, 12)}${newCode(4).toLowerCase()}`;
      }
      const id = crypto.randomUUID();
      const color = AVATARS[Math.floor(Math.random() * AVATARS.length)];
      try {
        await sql.query(
          `insert into cardtable.players (id, username, email, display_name, password_hash, is_owner, avatar_color)
           values ($1, $2, $3, $4, $5, false, $6)`,
          [id, username, email, displayName, await hashPassword(storedPassword), color],
        );
      } catch {
        throw new HttpError("That email already has an account. Sign in instead.", 409);
      }
      await recordAttempt(sql, email, ipHash, true);
      return json({ ok: true, session: await createSession(sql, id) }, 200, origin);
    }

    if (op === "auth.setEmail") {
      const player = await requirePlayer(sql, request);
      if (player.email) throw new HttpError("This account already has an email.");
      const email = cleanEmail(String(body.email ?? ""));
      if (!validEmail(email)) throw new HttpError("Enter a valid email address.");
      const taken = await sql.query("select 1 from cardtable.players where lower(email) = $1", [email]);
      if (taken.length) throw new HttpError("That email already has an account. Sign in instead.", 409);
      await sql.query("update cardtable.players set email = $2 where id = $1 and email is null", [player.id, email]);
      return json({ ok: true }, 200, origin);
    }

    if (op === "auth.changePassword") {
      const player = await requirePlayer(sql, request);
      const currentPassword = String(body.currentPassword ?? "");
      const newPassword = String(body.newPassword ?? "").trim();
      if (!validPassword(newPassword)) throw new HttpError("Use a password of at least 6 characters.");
      const rows = await sql.query<{ password_hash: string }>(
        "select password_hash from cardtable.players where id = $1",
        [player.id],
      );
      if (!rows[0] || !(await passwordMatches(currentPassword, rows[0].password_hash))) {
        throw new HttpError("Current password is wrong.", 401);
      }
      await sql.query("update cardtable.players set password_hash = $2 where id = $1", [player.id, await hashPassword(newPassword)]);
      return json({ ok: true }, 200, origin);
    }

    const player = await requirePlayer(sql, request);
    if (!player.email) throw new HttpError("Add your email to keep this account.", 403);

    if (op === "auth.avatar") {
      const avatar = String(body.avatar ?? "");
      if (!AVATAR_IDS.has(avatar)) throw new HttpError("Pick one of the table icons.");
      await sql.query("update cardtable.players set avatar = $2 where id = $1", [player.id, avatar]);
      return json({ ok: true, avatar }, 200, origin);
    }

    if (op === "lobby") return json(await lobbyFor(sql, player), 200, origin);

    if (op === "table.create") {
      const seated = await activeSeat(sql, player.id);
      if (seated) throw new HttpError(seatBlockMessage(seated));
      const mode = body.mode === "duo" ? "duo" : "multi";
      const maxPlayers = mode === "duo" ? 2 : Math.min(6, Math.max(3, Number(body.maxPlayers) || 4));
      const theme = ["classic", "midnight", "sunset", "wood", "holiday", "gamenight"].includes(String(body.theme ?? "")) ? String(body.theme) : "wood";
      const id = crypto.randomUUID();
      let code = newCode(6);
      for (let i = 0; i < 5; i++) {
        const existing = await sql.query("select 1 from cardtable.tables where code = $1", [code]);
        if (!existing.length) break;
        code = newCode(6);
      }
      await sql.query(
        `insert into cardtable.tables (id, code, host_id, mode, max_players, rules, theme, status)
         values ($1, $2, $3, $4, $5, $6::jsonb, $7, 'waiting')`,
        [id, code, player.id, mode, maxPlayers, JSON.stringify(normalizeRules(body.rules)), theme],
      );
      await sql.query("insert into cardtable.table_seats (table_id, player_id, seat) values ($1, $2, 0)", [id, player.id]);
      return json({ code }, 200, origin);
    }

    if (op === "table.join") {
      const code = String(body.code ?? "").toUpperCase();
      const table = await loadTable(sql, code, true);
      const seats = await seatsFor(sql, table.id);
      if (!seats.some((seat) => seat.player_id === player.id)) {
        const elsewhere = await activeSeat(sql, player.id, table.id);
        if (elsewhere) throw new HttpError(seatBlockMessage(elsewhere));
        if (table.status !== "waiting") throw new HttpError("That table already started");
        if (seats.length >= table.max_players) throw new HttpError("That table is full");
        await sql.query(
          "insert into cardtable.table_seats (table_id, player_id, seat) values ($1, $2, $3)",
          [table.id, player.id, seats.length],
        );
        await sql.query("update cardtable.tables set version = version + 1, updated_at = now() where id = $1", [table.id]);
      } else {
        await sql.query(
          "update cardtable.table_seats set last_seen = now() where table_id = $1 and player_id = $2",
          [table.id, player.id],
        );
      }
      return json({ code: table.code }, 200, origin);
    }

    if (op === "table.get") {
      const after = Number(body.after ?? 0);
      return json(await tableView(sql, player, String(body.code ?? ""), after), 200, origin);
    }

    if (op === "table.action") {
      const code = String(body.code ?? "");
      const action = String(body.action ?? "");
      const table = await loadTable(sql, code, true);
      if (action === "leave") {
        if (table.status === "playing") {
          await sql.query(
            "update cardtable.table_seats set last_seen = now() - interval '31 seconds' where table_id = $1 and player_id = $2",
            [table.id, player.id],
          );
        } else {
          await sql.query("delete from cardtable.table_seats where table_id = $1 and player_id = $2", [table.id, player.id]);
          const seats = await seatsFor(sql, table.id);
          if (!seats.length) {
            await sql.query("update cardtable.tables set status = 'finished', updated_at = now() where id = $1", [table.id]);
          } else if (table.host_id === player.id) {
            await sql.query(
              "update cardtable.tables set host_id = $2, version = version + 1, updated_at = now() where id = $1",
              [table.id, seats[0].player_id],
            );
          }
        }
        return json({ ok: true }, 200, origin);
      }
      if (action === "start") {
        if (table.host_id !== player.id) throw new HttpError("Only the host can start");
        if (table.status === "playing") throw new HttpError("Already started");
        const seats = await seatsFor(sql, table.id);
        const minimum = table.mode === "duo" ? 2 : 3;
        if (seats.length < minimum) throw new HttpError(`Need at least ${minimum} players`);
        if (table.mode === "duo" && seats.length !== 2) throw new HttpError("A 2-player table needs exactly 2 players");
        const state = createMatch(seats.map((seat) => ({ id: seat.player_id, name: seat.display_name })), table.rules, Date.now(), Date.now() >>> 0, 2800);
        await saveState(sql, table, state, "playing", []);
        return json(await tableView(sql, player, code), 200, origin);
      }
      if (action === "play") {
        await sql.query(
          "update cardtable.table_seats set last_seen = now() where table_id = $1 and player_id = $2",
          [table.id, player.id],
        );
        await refresh(sql, table);
        if (table.status !== "playing" || !table.game_state) throw new HttpError("No match in progress");
        const seats = await seatsFor(sql, table.id);
        if (!seats.some((seat) => seat.player_id === player.id)) throw new HttpError("You are not at this table", 403);
        try {
          applyAction(table.game_state, player.id, body.move as Action, Date.now());
        } catch (error) {
          throw new HttpError(error instanceof Error ? error.message : "Move failed", 400);
        }
        const status = table.game_state.phase === "ended" ? "finished" : "playing";
        await saveState(sql, table, table.game_state, status, status === "finished" ? [] : table.rematch_votes);
        if (status === "finished") await recordMatch(sql, table, table.game_state);
        return json(await tableView(sql, player, code), 200, origin);
      }
      if (action === "rematch") {
        await refresh(sql, table);
        if (table.status !== "finished") throw new HttpError("The match is still going");
        const seats = await seatsFor(sql, table.id);
        if (!seats.some((seat) => seat.player_id === player.id)) throw new HttpError("You are not at this table", 403);
        const votes = Array.from(new Set([...(table.rematch_votes ?? []), player.id]));
        if (votes.length >= seats.length && seats.length >= (table.mode === "duo" ? 2 : 3)) {
          const state = createMatch(seats.map((seat) => ({ id: seat.player_id, name: seat.display_name })), table.rules, Date.now(), Date.now() >>> 0, 2800);
          await saveState(sql, table, state, "playing", []);
        } else {
          await saveState(sql, table, table.game_state, "finished", votes);
        }
        return json(await tableView(sql, player, code), 200, origin);
      }
      if (action === "theme") {
        const theme = String(body.theme ?? "");
        if (!["classic", "midnight", "sunset", "wood", "holiday", "gamenight"].includes(theme)) throw new HttpError("Unknown theme");
        if (table.host_id !== player.id) throw new HttpError("Only the host can change the table theme");
        await sql.query(
          "update cardtable.tables set theme = $2, version = version + 1, updated_at = now() where id = $1",
          [table.id, theme],
        );
        return json(await tableView(sql, player, code), 200, origin);
      }
      if (action === "emote" || action === "chat") {
        const seats = await seatsFor(sql, table.id);
        if (!seats.some((seat) => seat.player_id === player.id)) throw new HttpError("You are not at this table", 403);
        const recent = await sql.query(
          "select 1 from cardtable.table_events where table_id = $1 and player_id = $2 and kind in ('emote', 'chat') and created_at > now() - interval '1200 milliseconds' limit 1",
          [table.id, player.id],
        );
        if (recent.length) throw new HttpError("Slow down a sec!", 429);
        const text = String(body.text ?? "").trim().slice(0, 80);
        if (!text) throw new HttpError("Empty message");
        await sql.query(
          "insert into cardtable.table_events (table_id, player_id, kind, payload) values ($1, $2, $3, $4::jsonb)",
          [table.id, player.id, action, JSON.stringify({ text })],
        );
        await sql.query("update cardtable.tables set version = version + 1, updated_at = now() where id = $1", [table.id]);
        return json(await tableView(sql, player, code), 200, origin);
      }
      throw new HttpError("Unknown action");
    }

    throw new HttpError("Unknown operation");
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return json({ error: error.message }, error.status, origin);
  }
}
