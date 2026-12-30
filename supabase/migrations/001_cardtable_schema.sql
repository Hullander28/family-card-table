-- Family Card Table schema. Safe to re-run.
-- Does not read or change public, auth, storage, or any other existing schema.

create schema if not exists cardtable;

revoke all on schema cardtable from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on schema cardtable from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on schema cardtable from authenticated;
  end if;
end $$;

create table if not exists cardtable.players (
  id uuid primary key,
  username text not null unique,
  display_name text not null,
  password_hash text not null,
  is_owner boolean not null default false,
  avatar_color text not null default '#087cba',
  created_at timestamptz not null default now()
);

create unique index if not exists cardtable_players_one_owner
  on cardtable.players (is_owner)
  where is_owner;

create table if not exists cardtable.sessions (
  token_hash text primary key,
  player_id uuid not null references cardtable.players(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists cardtable.owner_setup (
  id integer primary key default 1 check (id = 1),
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists cardtable.invites (
  code text primary key,
  created_by uuid not null references cardtable.players(id),
  used_by uuid references cardtable.players(id),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists cardtable.tables (
  id uuid primary key,
  code text not null unique,
  host_id uuid not null references cardtable.players(id),
  mode text not null,
  max_players integer not null,
  rules jsonb not null,
  theme text not null default 'classic',
  status text not null,
  game_state jsonb,
  version integer not null default 0,
  rematch_votes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists cardtable.table_seats (
  table_id uuid not null references cardtable.tables(id) on delete cascade,
  player_id uuid not null references cardtable.players(id),
  seat integer not null,
  last_seen timestamptz not null default now(),
  primary key (table_id, player_id)
);

create table if not exists cardtable.table_events (
  id bigserial primary key,
  table_id uuid not null references cardtable.tables(id) on delete cascade,
  player_id uuid references cardtable.players(id),
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists cardtable.matches (
  id uuid primary key,
  table_code text not null,
  mode text not null,
  player_count integer not null,
  winner_id uuid references cardtable.players(id),
  ended_by text not null,
  finished_at timestamptz not null default now()
);

create table if not exists cardtable.match_players (
  match_id uuid not null references cardtable.matches(id) on delete cascade,
  player_id uuid not null references cardtable.players(id),
  display_name text not null,
  seat integer not null,
  won boolean not null,
  points_left integer not null,
  primary key (match_id, player_id)
);

create table if not exists cardtable.login_attempts (
  id bigserial primary key,
  username text not null,
  ip_hash text not null,
  succeeded boolean not null,
  attempted_at timestamptz not null default now()
);

create index if not exists cardtable_sessions_player_idx on cardtable.sessions (player_id);
create index if not exists cardtable_sessions_expires_idx on cardtable.sessions (expires_at);
create index if not exists cardtable_table_events_table_idx on cardtable.table_events (table_id, id);
create index if not exists cardtable_match_players_player_idx on cardtable.match_players (player_id);
create index if not exists cardtable_matches_finished_idx on cardtable.matches (finished_at desc);
create index if not exists cardtable_login_attempts_user_idx on cardtable.login_attempts (username, attempted_at desc);
create index if not exists cardtable_login_attempts_ip_idx on cardtable.login_attempts (ip_hash, attempted_at desc);
create index if not exists cardtable_tables_updated_idx on cardtable.tables (updated_at desc);
