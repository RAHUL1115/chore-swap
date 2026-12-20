"use client";

import { useCallback, useEffect, useState } from "react";
import { useActingMember } from "@/components/household/acting-member";
import { useLiveData } from "@/components/household/live-updates";
import { UpgradePrompt } from "@/components/pro/upgrade-prompt";
import { Burst, usePrefersReducedMotion } from "@/components/ui/celebration";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";
import { claimBadgeMoments, loadBadgeData } from "@/lib/badges/load";
import { createClient } from "@/lib/supabase/client";
import { badgeLines, badgeMoment, badgeMomentText, type Badge, type CelebrationMoment } from "@/lib/rules";

/**
 * Badges (story 23, Household Pro): a thank-you for taking accepted cover and
 * completing recurring Chores. Each Member sees only their own, as counts:
 * no rankings, streaks or comparisons. A newly earned badge is shown once
 * (claimed on any device), honouring the Member's celebration settings and
 * reduced motion. Free Households see a dismissible upgrade note instead.
 */
export function Badges() {
  const { household, member } = useActingMember();
  if (!household.pro) {
    return (
      <UpgradePrompt id="badges">
        Household Pro adds badges that thank Members for covering for each other and keeping up with recurring chores.
      </UpgradePrompt>
    );
  }
  if (!member) return null;
  return <MyBadges key={member.id} householdId={household.id} memberId={member.id} />;
}

function MyBadges({ householdId, memberId }: { householdId: string; memberId: string }) {
  const { dataVersion } = useActingMember();
  const { data } = useLiveData(
    useCallback(() => loadBadgeData(createClient(), householdId, memberId), [householdId, memberId]),
    dataVersion,
  );
  const prefersReducedMotion = usePrefersReducedMotion();
  const [showing, setShowing] = useState<{ earned: Badge[]; moment: Exclude<CelebrationMoment, null> } | null>(null);
  // The last claim: retried after a failure once live data moves on, never repeated after success.
  const [claimed, setClaimed] = useState<{ key: string; version: number; ok: boolean } | null>(null);

  // Claim unseen badges once; a claim made while celebrations are off just uses them up.
  // Another device or tab that claims first leaves nothing here, so it is shown once.
  const unseenKey = data?.unseenIds.join(",") || null;
  useEffect(() => {
    if (!data || !unseenKey) return;
    if (claimed?.key === unseenKey && (claimed.ok || claimed.version === dataVersion)) return;
    void (async () => {
      setClaimed({ key: unseenKey, version: dataVersion, ok: true });
      const earned = await claimBadgeMoments(createClient(), memberId);
      if (!earned) return setClaimed({ key: unseenKey, version: dataVersion, ok: false });
      const moment = badgeMoment({
        earned: earned.length > 0,
        showCelebrations: data.preferences.showCelebrations,
        reduceMotion: data.preferences.reduceMotion,
        prefersReducedMotion,
      });
      if (moment) setShowing({ earned, moment });
    })();
  }, [data, unseenKey, claimed, dataVersion, memberId, prefersReducedMotion]);

  if (!data) return null;
  const lines = badgeLines(data.counts);
  // A badge undone or deleted while its moment is open drops out of it.
  const earned = showing?.earned.filter((b) => data.standingIds.includes(b.id)) ?? [];

  return (
    <section aria-labelledby="badges-heading" className="rounded-lg bg-surface p-4 shadow-card md:p-5">
      <h2 id="badges-heading" className="text-md font-bold">
        Your badges
      </h2>
      {showing && earned.length > 0 && (
        <div
          role="status"
          className={`relative mt-3 flex items-start gap-3 overflow-hidden rounded-xl bg-accent px-4 py-3 ${
            showing.moment === "animated" ? "animate-pop-late" : ""
          }`}
        >
          {showing.moment === "animated" && <Burst />}
          <Icon name="done" />
          <div className="flex-1">
            <p className="font-bold">{earned.length === 1 ? "New badge!" : "New badges!"}</p>
            <p className="text-sm">{badgeMomentText(earned)}</p>
          </div>
          <button type="button" className={button.ghost} onClick={() => setShowing(null)}>
            Close
          </button>
        </div>
      )}
      {lines.length ? (
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {lines.map((l) => (
            <li key={l.kind}>{l.text}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted">
          Take a chore someone asked you to cover, or finish a recurring chore, and a thank-you badge appears here. Only
          you see your badges.
        </p>
      )}
    </section>
  );
}
