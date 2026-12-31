#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PGPASSWORD="${PGPASSWORD:-cardtable}"
PSQL=(psql -h 127.0.0.1 -U cardtable -d cardtable -v ON_ERROR_STOP=1)
"${PSQL[@]}" -f "$ROOT/supabase/migrations/001_cardtable_schema.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/002_cardtable_security.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/003_cardtable_email.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/004_cardtable_avatar.sql"
