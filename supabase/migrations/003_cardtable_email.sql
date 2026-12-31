-- Open sign-up uses email. Safe to re-run.
-- Existing players keep their password. Email stays empty until they add one.
-- Does not read or change public, auth, or any Iron Theater object.

alter table cardtable.players
  add column if not exists email text;

update cardtable.players
set email = lower(btrim(email))
where email is not null
  and email <> lower(btrim(email));

create unique index if not exists cardtable_players_email_lower
  on cardtable.players (lower(email))
  where email is not null;
