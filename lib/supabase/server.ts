import { createServerClient } from "@supabase/ssr";
import type { Database } from "@/lib/database.types";
import { io } from "next/cache";
import { cookies } from "next/headers";

/**
 * Supabase client for Server Components, Server Actions and Route Handlers.
 * Create one per request; never keep it in a module-level variable.
 */
export async function createClient() {
  const cookieStore = await cookies();
  // supabase-js reads the clock (token expiry). With Cache Components that
  // must happen at request time, never while prerendering.
  await io();

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Called from a Server Component, which can't set cookies.
            // Safe to ignore: proxy.ts refreshes the session.
          }
        },
      },
    },
  );
}
