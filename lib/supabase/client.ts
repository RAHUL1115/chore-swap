import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/lib/database.types";

// Realtime closes and reopens the socket when a heartbeat goes unanswered
// until the next one, so a shorter interval notices a dead socket sooner
// (about 20s instead of 50s with the 25s default).
const HEARTBEAT_INTERVAL_MS = 10_000;

/** Supabase client for Client Components (reads, rpc calls, Realtime). One per browser tab. */
export function createClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { realtime: { heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS } },
  );
}
