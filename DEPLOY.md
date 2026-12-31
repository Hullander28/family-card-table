# Deploy Family Card Table

Public site: `https://hullander28.github.io/family-card-table/`

Backend stays in the existing Supabase project `iron-theater-1942`. Do not change that project's Auth settings, Data API settings, `auth.users`, or any Iron Theater tables and functions. This app uses only the private `cardtable` schema and the `cardtable_api` edge function.

## 1. Apply the new SQL migration

Migrations `001`, `002`, and `003` are already applied. Run only:

`supabase/migrations/004_cardtable_avatar.sql`

The file is safe to run again. It adds a nullable `avatar` column on `cardtable.players` and sets the default icons for `owner-email-redacted` and `owner-email-redacted` when those rows still have no icon. It does not change any other schema.

Older accounts, including an owner account created with the old setup code, keep their password and start with no email. That player signs in once with the old username and password, then the app asks for an email. After that, sign-in uses the email. If that older account is not needed, leave it and create a new email account instead.

## 2. Redeploy the edge function

Deploy `supabase/functions/cardtable_api` as the function name `cardtable_api`.

- `verify_jwt`: `false`
- The function checks the public publishable key and its own session token. It does not use Supabase Auth.
- Supabase provides `SUPABASE_DB_URL` to the function.
- Optional: set `CARDTABLE_CLIENT_KEY` only if the publishable key changes.

Deploy the function after migration `004`, because the lobby and table now read `cardtable.players.avatar`.

## 3. Publish the static site

Push this repository to `Hullander28/family-card-table` with `main` as the default branch. The workflow `.github/workflows/pages.yml` builds the Vite app with base path `/family-card-table/`.

Anyone can create an account with email, password, and a display name. There is no setup code and no single-use invite.

Table links look like `https://hullander28.github.io/family-card-table/?table=CODE`.
Opening that link asks the person to sign up or sign in, then seats them at the table.

## 4. Smoke test

1. Open `https://hullander28.github.io/family-card-table/` and create an account with email and password.
2. Reload the page and confirm the same phone stays signed in.
3. Create a table, tap Share invite, and open that link in a private window. Create a second account and confirm it lands in the waiting room.
4. Join the same kind of table from the lobby with the short table code.
5. If an older username account exists, sign in with that username once, add an email, and confirm later sign-in uses the email.
6. Confirm the browser network log never returns `game_state` or another player's hand.
7. Confirm `robots.txt` disallows crawling and the page source includes `noindex`.
