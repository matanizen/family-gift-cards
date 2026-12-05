/**
 * Centralizes reading Supabase public environment variables.
 *
 * Supports all official Supabase public key naming conventions:
 * - NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (current Supabase dashboard / Connect)
 * - NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY (Supabase Connect Next.js snippet)
 * - NEXT_PUBLIC_SUPABASE_ANON_KEY (classic Supabase anon key name)
 *
 * Next.js bundler note: each `process.env.NEXT_PUBLIC_*` must be accessed using
 * literal dot notation (never dynamic indexing) so Turbopack inlines the value
 * into the client bundle at build time.
 */
export function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    "";
  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  const { url, anonKey } = getSupabaseConfig();
  return Boolean(url && anonKey);
}
