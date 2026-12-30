export const API_URL = import.meta.env.VITE_API_URL
  || "https://iwyckyiuoedgbnxknzjk.supabase.co/functions/v1/cardtable_api";

export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_KEY
  || "sb_publishable_f8G6BI43nblKDUOrMIIFGQ_dqG_Upl3";

export function asset(path: string) {
  return `${import.meta.env.BASE_URL}${path.replace(/^\//, "")}`;
}

export function pageUrl(query = "") {
  const base = `${location.origin}${import.meta.env.BASE_URL}`;
  return query ? `${base}?${query}` : base;
}
