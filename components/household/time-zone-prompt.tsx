"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useActingMember } from "@/components/household/acting-member";
import { hasErrorCode } from "@/lib/errors/codes";
import { householdActionError } from "@/lib/household/errors";
import { browserTimeZone, FALLBACK_TIME_ZONE } from "@/lib/household/today";
import { FormAlert } from "@/components/ui/field";
import { button } from "@/components/ui/styles";

// The browser's zone list and own zone are known only after hydration; the
// server renders the prompt without them.
const noSubscribe = () => () => {};
let zoneList: readonly string[] | undefined;
const NO_ZONES: readonly string[] = [];
function allZones(): readonly string[] {
  zoneList ??= Intl.supportedValuesOf("timeZone");
  return zoneList;
}

/**
 * The prompt a real Household shows until its Members choose a shared time
 * zone: its weeks follow UTC meanwhile. Any Member picks the first zone
 * directly (their browser's zone is suggested); later changes are voted on.
 */
export function TimeZonePrompt() {
  const { household, member } = useActingMember();
  const router = useRouter();
  const ownZone = useSyncExternalStore(noSubscribe, browserTimeZone, () => null);
  const zones = useSyncExternalStore(noSubscribe, allZones, () => NO_ZONES);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  if (household.isDemo || household.timeZone !== null || !member) return null;
  const zone = picked ?? ownZone ?? FALLBACK_TIME_ZONE;
  const options = zones.includes(zone) ? zones : [zone, ...zones];

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !member) return;
    setBusy(true);
    setFailed(null);
    const { error } = await createClient().rpc("set_household_time_zone", {
      p_actor: member.id,
      p_time_zone: zone,
    });
    setBusy(false);
    if (error && !hasErrorCode(error, "time_zone_already_set")) return setFailed(householdActionError(error));
    // Set (by this Member or, just before, by another): show the Household's zone.
    router.refresh();
  }

  return (
    <section
      aria-labelledby="time-zone-prompt-title"
      className="flex flex-col gap-3 rounded-xl bg-surface p-5 shadow-card md:col-span-full"
    >
      <div className="flex flex-col gap-1">
        <h2 id="time-zone-prompt-title" className="text-md font-bold">
          Choose your Household&apos;s time zone
        </h2>
        <p className="text-muted">
          Weeks run Monday to Sunday in UTC until a time zone is chosen. Choose the one you share so This week starts
          at your midnight. After that, changing it needs a vote.
        </p>
      </div>
      {failed && <FormAlert>{failed}</FormAlert>}
      <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <label htmlFor="household-time-zone" className="mb-2 block text-sm font-semibold">
            Time zone
          </label>
          <select
            id="household-time-zone"
            value={zone}
            onChange={(e) => setPicked(e.target.value)}
            className="block min-h-12 w-full rounded-sm border border-line-strong bg-surface px-3.5 py-[11px] text-md"
          >
            {options.map((z) => (
              <option key={z} value={z}>
                {z.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={button.primary} disabled={busy}>
          {busy ? "Saving…" : "Use this time zone"}
        </button>
      </form>
    </section>
  );
}
