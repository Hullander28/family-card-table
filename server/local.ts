import { createServer } from "node:http";
import pg from "pg";
import { handle, type Sql } from "../supabase/functions/cardtable_api/handler.ts";

const port = Number(process.env.PORT || 8787);
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || "postgres://cardtable:cardtable@127.0.0.1:5432/cardtable",
  max: 8,
});

function sqlFor(client: pg.PoolClient): Sql {
  return {
    async query(text, params = []) {
      const result = await client.query(text, params);
      return result.rows;
    },
  };
}

const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value);
  }
  const request = new Request(`http://127.0.0.1:${port}${req.url ?? "/"}`, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
  });
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role cardtable_api");
    await client.query("set local statement_timeout = '7s'");
    const response = await handle(request, sqlFor(client));
    if (response.status >= 500) await client.query("rollback");
    else await client.query("commit");
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    try { await client.query("rollback"); } catch { /* ignore */ }
    res.statusCode = 500;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : "Something went wrong" }));
  } finally {
    client.release();
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`cardtable api http://127.0.0.1:${port}`);
});
