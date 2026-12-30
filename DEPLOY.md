# Deploy Family Card Table

Public site: `https://hullander28.github.io/family-card-table/`

Backend stays in the existing Supabase project `iron-theater-1942`. Do not change that project's Auth settings, Data API settings, `auth.users`, or any Iron Theater tables and functions. This app uses only the private `cardtable` schema and the `cardtable_api` edge function.

## 1. Apply the SQL migrations

In the Supabase SQL editor, or with `apply_migration`, run these files in order:

1. `supabase/migrations/001_cardtable_schema.sql`
2. `supabase/migrations/002_cardtable_security.sql`

Both files are safe to run again. They do not insert the owner setup code.

## 2. Store the owner setup code hash

Choose a long random code. Keep the code itself offline. Store only its SHA-256 hex digest.

```bash
node -e 'const c = process.argv[1]; crypto.subtle.digest("SHA-256", new TextEncoder().encode(c)).then((b) => console.log([...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("")))' 'PASTE-THE-CODE-HERE'
```

Then insert the hash. Do this before anyone opens the site. The first visitor cannot become the owner.

```sql
insert into cardtable.owner_setup (id, code_hash)
values (1, 'PASTE-THE-SHA256-HEX-HERE')
on conflict (id) do update
set code_hash = excluded.code_hash,
    used_at = null
where cardtable.owner_setup.used_at is null
  and not exists (select 1 from cardtable.players where is_owner);
```

Give the plaintext code only to the owner. After the owner account is created, the hash row is marked used and the code cannot be reused.

## 3. Deploy the edge function

Deploy `supabase/functions/cardtable_api` as the function name `cardtable_api`.

- `verify_jwt`: `false`
- The function checks the public publishable key and its own session token. It does not use Supabase Auth.
- Supabase provides `SUPABASE_DB_URL` to the function. No extra secret is required for the database URL.
- Optional: set `CARDTABLE_CLIENT_KEY` only if the publishable key changes.

The function connects to Postgres, starts a transaction, and `SET LOCAL ROLE cardtable_api` so row security applies.

## 4. Publish the static site

Push this repository to `Hullander28/family-card-table` with `main` as the default branch.

In the repository settings, set Pages to deploy from GitHub Actions. The workflow `.github/workflows/pages.yml` builds the Vite app with base path `/family-card-table/` and publishes `dist`.

Invite links look like `https://hullander28.github.io/family-card-table/?invite=CODE`.
Table links look like `https://hullander28.github.io/family-card-table/?table=CODE`.
Those query links work on Pages without server rewrites.

## 5. Smoke test

1. Open `https://hullander28.github.io/family-card-table/`. Before the hash is stored, the page should say owner setup is not open. After the hash is stored, it should ask for the owner setup code.
2. Create the owner account with that code. A second setup attempt must fail.
3. Create an invite. Open the invite link in a private window and create one guest account. The same invite must not create a second account.
4. Start a 2-player table from the `?table=` link and confirm each player sees only their own cards.
5. Confirm the browser network log never returns `game_state` or another player's hand.
6. Confirm `https://hullander28.github.io/family-card-table/robots.txt` disallows crawling, and the page source includes `noindex`.
