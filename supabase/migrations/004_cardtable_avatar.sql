-- Character avatar ids for card table players. Safe to re-run.
-- Initial defaults were set once out of band.
alter table cardtable.players
  add column if not exists avatar text;
