import { cache } from "react";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabaseConfig } from "@/lib/supabase/config";

/**
 * Creates a request-scoped Supabase client for Server Components,
 * Server Actions, and Route Handlers. Wrapped in React `cache()` so multiple
 * helpers within the same request (e.g., `getAuthorizedFamilyMember` + a Server
 * Action query) share a single client instance and `cookies()` read.
 */
export const createSupabaseServerClient = cache(async () => {
  const { url, anonKey } = getSupabaseConfig();
  if (!url || !anonKey) {
    throw new Error("Supabase environment variables are not configured.");
  }

  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Server Components cannot mutate response cookies directly;
          // `src/proxy.ts` handles token refresh cookie writes on every request.
        }
      },
    },
  });
});
