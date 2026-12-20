"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { hasErrorCode } from "@/lib/errors/codes";
import { householdPath } from "@/lib/auth/routes";
import { FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";

export interface RestorableHousehold {
  id: string;
  name: string;
}

/**
 * Households the person archived by leaving last. Only they may restore one,
 * which makes them its Member again (the same Member, history and colour).
 */
export function RestorableHouseholds({ households }: { households: RestorableHousehold[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  if (households.length === 0) return null;

  async function restore(h: RestorableHousehold) {
    setBusy(h.id);
    setFailed(null);
    const { error } = await createClient().rpc("restore_household", { p_household: h.id });
    if (error) {
      setBusy(null);
      setFailed(
        hasErrorCode(error, "not_allowed")
          ? `${h.name} can no longer be restored by you.`
          : "We couldn't restore it. Check your connection and try again.",
      );
      router.refresh();
      return;
    }
    router.push(householdPath(h.id));
  }

  return (
    <section aria-labelledby="restorable-title" className="flex flex-col gap-3 rounded-xl bg-surface p-5 shadow-card">
      <div className="flex flex-col gap-1">
        <h2 id="restorable-title" className="text-lg leading-[26px] font-bold">
          Archived when you left
        </h2>
        <p className="text-muted">
          You were the last Member, so it was archived with its history. Restore it to become its Member again.
        </p>
      </div>
      {failed && <FormAlert>{failed}</FormAlert>}
      <ul className="flex flex-col gap-2">
        {households.map((h) => (
          <li key={h.id} className="flex flex-wrap items-center gap-3">
            <span className="flex-1 font-semibold [overflow-wrap:anywhere]">{h.name}</span>
            <button type="button" className={button.secondary} disabled={busy !== null} onClick={() => void restore(h)}>
              <Icon name="undo" />
              {busy === h.id ? "Restoring…" : "Restore"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
