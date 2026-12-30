-- Lock the private schema down. Safe to re-run.
-- Browser roles get no access. The edge function connects as the database owner,
-- then SET ROLE cardtable_api so row security applies.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'cardtable_api') then
    create role cardtable_api nologin nosuperuser nocreatedb nocreaterole noinherit;
  end if;
end $$;

do $$
begin
  execute format('grant cardtable_api to %I', current_user);
exception
  when insufficient_privilege then
    null;
end $$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'postgres') then
    grant cardtable_api to postgres;
  end if;
exception
  when insufficient_privilege then
    null;
end $$;

grant usage on schema cardtable to cardtable_api;

grant select, insert, update, delete on
  cardtable.players,
  cardtable.sessions,
  cardtable.owner_setup,
  cardtable.invites,
  cardtable.tables,
  cardtable.table_seats,
  cardtable.table_events,
  cardtable.matches,
  cardtable.match_players,
  cardtable.login_attempts
to cardtable_api;

grant usage, select on all sequences in schema cardtable to cardtable_api;

revoke all on all tables in schema cardtable from public;
revoke all on all sequences in schema cardtable from public;
revoke all on schema cardtable from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on all tables in schema cardtable from anon;
    revoke all on all sequences in schema cardtable from anon;
    revoke all on schema cardtable from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on all tables in schema cardtable from authenticated;
    revoke all on all sequences in schema cardtable from authenticated;
    revoke all on schema cardtable from authenticated;
  end if;
end $$;

alter table cardtable.players enable row level security;
alter table cardtable.sessions enable row level security;
alter table cardtable.owner_setup enable row level security;
alter table cardtable.invites enable row level security;
alter table cardtable.tables enable row level security;
alter table cardtable.table_seats enable row level security;
alter table cardtable.table_events enable row level security;
alter table cardtable.matches enable row level security;
alter table cardtable.match_players enable row level security;
alter table cardtable.login_attempts enable row level security;

alter table cardtable.players force row level security;
alter table cardtable.sessions force row level security;
alter table cardtable.owner_setup force row level security;
alter table cardtable.invites force row level security;
alter table cardtable.tables force row level security;
alter table cardtable.table_seats force row level security;
alter table cardtable.table_events force row level security;
alter table cardtable.matches force row level security;
alter table cardtable.match_players force row level security;
alter table cardtable.login_attempts force row level security;

drop policy if exists cardtable_api_players on cardtable.players;
drop policy if exists cardtable_api_sessions on cardtable.sessions;
drop policy if exists cardtable_api_owner_setup on cardtable.owner_setup;
drop policy if exists cardtable_api_invites on cardtable.invites;
drop policy if exists cardtable_api_tables on cardtable.tables;
drop policy if exists cardtable_api_table_seats on cardtable.table_seats;
drop policy if exists cardtable_api_table_events on cardtable.table_events;
drop policy if exists cardtable_api_matches on cardtable.matches;
drop policy if exists cardtable_api_match_players on cardtable.match_players;
drop policy if exists cardtable_api_login_attempts on cardtable.login_attempts;

-- The API role is used only inside the edge function, never by a browser.
-- Policies still require that role, so a leaked anon grant cannot read rows.
create policy cardtable_api_players on cardtable.players
  for all to cardtable_api using (true) with check (true);
create policy cardtable_api_sessions on cardtable.sessions
  for all to cardtable_api using (true) with check (true);
create policy cardtable_api_owner_setup on cardtable.owner_setup
  for all to cardtable_api using (true) with check (true);
create policy cardtable_api_invites on cardtable.invites
  for all to cardtable_api using (true) with check (true);
create policy cardtable_api_tables on cardtable.tables
  for all to cardtable_api using (true) with check (true);
create policy cardtable_api_table_seats on cardtable.table_seats
  for all to cardtable_api using (true) with check (true);
create policy cardtable_api_table_events on cardtable.table_events
  for all to cardtable_api using (true) with check (true);
create policy cardtable_api_matches on cardtable.matches
  for all to cardtable_api using (true) with check (true);
create policy cardtable_api_match_players on cardtable.match_players
  for all to cardtable_api using (true) with check (true);
create policy cardtable_api_login_attempts on cardtable.login_attempts
  for all to cardtable_api using (true) with check (true);

-- No policies for anon or authenticated. With RLS forced, those roles see nothing
-- even if a future grant is added by mistake.
