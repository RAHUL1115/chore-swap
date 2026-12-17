"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { householdPath, SIGN_IN_PATH } from "@/lib/auth/routes";
import { localToday } from "@/lib/household/today";
import { FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";

/** Shown when the person has no Demo household: creates one (with this browser's date) and opens it. */
export function CreateDemo() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setFailed(null);
    const { data, error } = await createClient().rpc("create_my_demo", { p_today: localToday() });
    if (error || !data) {
      setBusy(false);
      if (error?.message === "not_allowed") return router.replace(SIGN_IN_PATH);
      return setFailed(
        error?.message === "invalid_today"
          ? "Your device's date doesn't match today's date. Check its date and time, then try again."
          : "We couldn't create your Demo household. Check your connection and try again.",
      );
    }
    router.push(householdPath(data));
  }

  return (
    <section aria-labelledby="create-demo-title" className="flex flex-col gap-4 rounded-xl bg-surface p-5 shadow-card">
      <div className="flex flex-col gap-1">
        <h2 id="create-demo-title" className="text-lg leading-[26px] font-bold">
          You don&apos;t have a Demo household
        </h2>
        <p className="text-muted">
          Create one to try Chore Swap with sample chores and housemates. You can switch between people to try every
          side of a swap.
        </p>
      </div>
      {failed && <FormAlert>{failed}</FormAlert>}
      <div>
        <button type="button" className={button.primary} disabled={busy} onClick={() => void create()}>
          <Icon name="plus" />
          {busy ? "Creating your Demo household…" : failed ? "Try again" : "Create my Demo household"}
        </button>
      </div>
    </section>
  );
}
