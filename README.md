# Family Card Table

Invite-only card table for GitHub Pages, with a private Supabase backend.

- Site: `https://hullander28.github.io/family-card-table/`
- Frontend: static Vite app, base path `/family-card-table/`
- Backend: Supabase edge function `cardtable_api` and private schema `cardtable`

See [DEPLOY.md](DEPLOY.md) for the migration order, owner setup hash, function settings, and smoke test.

## Local check

```bash
npm install
npm run build
```

A local API can run against Postgres with `npm run api` after the SQL files in `supabase/migrations` are applied.
