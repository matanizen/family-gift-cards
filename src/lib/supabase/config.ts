/**
 * Centralizes reading Supabase public environment variables.
 *
 * Security note: NEXT_PUBLIC_SUPABASE_ANON_KEY is intentionally safe to ship
 * to the browser ONLY because our PostgreSQL tables enforce Row-Level Security
 * (RLS) — anonymous requests receive zero rows and cannot mutate any data.
 */
export function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? "";
  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  const { url, anonKey } = getSupabaseConfig();
  return Boolean(url && anonKey);
}
