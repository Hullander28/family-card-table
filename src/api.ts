import { API_URL, SUPABASE_KEY } from "./config";

const SESSION_KEY = "cardtable-session";

export function readSession() {
  return localStorage.getItem(SESSION_KEY) ?? "";
}

export function writeSession(token: string) {
  if (token) localStorage.setItem(SESSION_KEY, token);
  else localStorage.removeItem(SESSION_KEY);
}

export async function api(op: string, body: Record<string, unknown> = {}) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    apikey: SUPABASE_KEY,
    authorization: `Bearer ${SUPABASE_KEY}`,
  };
  const session = readSession();
  if (session) headers["x-cardtable-session"] = session;
  const res = await fetch(API_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({ op, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  if (typeof data.session === "string") writeSession(data.session);
  return data;
}
