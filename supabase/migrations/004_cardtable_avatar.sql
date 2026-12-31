-- Character avatar ids for card table players. Safe to re-run.
-- Does not read or change public, auth, storage, or any other existing schema.

alter table cardtable.players
  add column if not exists avatar text;

update cardtable.players
set avatar = 'steven'
where lower(email) = 'owner-email-redacted'
  and avatar is null;

update cardtable.players
set avatar = 'britt'
where lower(email) = 'owner-email-redacted'
  and avatar is null;
