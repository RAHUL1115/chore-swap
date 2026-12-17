"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { householdPath, SIGN_IN_PATH } from "@/lib/auth/routes";
import { localToday } from "@/lib/household/today";
import { browserStore, lastHousehold } from "@/lib/household/last-used";
import { FormAlert } from "@/components/ui/field";
import { Logo } from "@/components/ui/logo";
import { button } from "@/components/ui/styles";

/**
 * Where sign-in lands: the Household this Account used last in this browser,
 * if the person can still see it; otherwise their Demo household.
 * `create_my_demo` creates the Demo household on first use (with this
 * browser's date) and returns the existing one after that, so this is safe
 * to run on every sign-in.
 */
export function OpenMyHousehold() {
  const router = useRouter();
  const [failed, setFailed] = useState<string | null>(null);

  const open = useCallback(async () => {
    setFailed(null);
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getClaims();
    const accountId = auth?.claims?.sub;
    const last = accountId ? lastHousehold(browserStore, accountId) : null;
    if (last) {
      // Row-level security returns nothing for a Household they've left or can't see.
      const { data: visible } = await supabase.from("households").select("id").eq("id", last).maybeSingle();
      if (visible) return router.replace(householdPath(visible.id));
    }
    const { data, error } = await supabase.rpc("create_my_demo", { p_today: localToday() });
    if (error || !data) {
      if (error?.message === "not_allowed") return router.replace(SIGN_IN_PATH);
      return setFailed(
        error?.message === "invalid_today"
          ? "Your device's date doesn't match today's date. Check its date and time, then try again."
          : "We couldn't open your Demo household. Check your connection and try again.",
      );
    }
    router.replace(householdPath(data));
  }, [router]);

  useEffect(() => {
    // Runs once on arrival; the state updates happen after the network call.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void open();
  }, [open]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4">
      <Logo />
      {failed ? (
        <div className="flex w-full max-w-[440px] flex-col gap-4">
          <FormAlert>{failed}</FormAlert>
          <button type="button" className={button.primary} onClick={() => void open()}>
            Try again
          </button>
        </div>
      ) : (
        <p role="status" className="text-muted">
          Opening your Household…
        </p>
      )}
    </main>
  );
}
