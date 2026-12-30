import pg from "npm:pg@8.16.3";
import { corsHeaders, handle, type Sql } from "./handler.ts";

const connectionString = Deno.env.get("SUPABASE_DB_URL") ?? Deno.env.get("DATABASE_URL") ?? "";
const pool = new pg.Pool({
  connectionString,
  max: 2,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 5_000,
});

function sqlFor(client: pg.PoolClient): Sql {
  return {
    async query(text, params = []) {
      const result = await client.query(text, params);
      return result.rows;
    },
  };
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  if (!connectionString) {
    return new Response(JSON.stringify({ error: "Database is not configured" }), {
      status: 500,
      headers: { "content-type": "application/json", ...corsHeaders(origin) },
    });
  }
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role cardtable_api");
    await client.query("set local statement_timeout = '7s'");
    const response = await handle(request, sqlFor(client));
    if (response.status >= 500) await client.query("rollback");
    else await client.query("commit");
    return response;
  } catch (error) {
    try { await client.query("rollback"); } catch { /* connection may already be closed */ }
    const message = error instanceof Error ? error.message : "Something went wrong";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { "content-type": "application/json", ...corsHeaders(origin) },
    });
  } finally {
    client.release();
  }
});
