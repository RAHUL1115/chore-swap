"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useActingMember } from "@/components/household/acting-member";
import { SplitForm } from "@/components/pro/pro-purchase";
import { FormAlert } from "@/components/ui/field";
import { button } from "@/components/ui/styles";
import { householdToday } from "@/lib/household/today";
import { formatMoney } from "@/lib/money";
import { demoPracticeError, demoPracticeText, type DemoCheckoutStatus } from "@/lib/pro/demo-practice";
import type { StatusTone } from "@/lib/pro/purchase";
import { createClient } from "@/lib/supabase/client";

const TONE_CLASS: Record<StatusTone, string> = {
  pending: "bg-primary-tint",
  done: "bg-primary-tint",
  problem: "bg-danger-tint",
  neutral: "bg-subtle",
};

type Outcome = "success" | "cancel" | "fail";

const OUTCOMES: readonly { outcome: Outcome; label: string; primary: boolean }[] = [
  { outcome: "success", label: "Payment succeeds", primary: true },
  { outcome: "cancel", label: "Cancel checkout", primary: false },
  { outcome: "fail", label: "Payment fails", primary: false },
];

/**
 * Checkout practice in the Demo household (S5-T11, story 25): confirm a split
 * as any Demo member, then choose whether the simulated payment succeeds, is
 * cancelled or fails. A pending practice is still here after closing the
 * browser. Everything happens in the database; nothing here talks to the
 * payment service, and the Demo's Pro access never depends on it.
 */
export function DemoCheckout({ status, householdId, householdName }: { status: DemoCheckoutStatus; householdId: string; householdName: string }) {
  const { household, members, member } = useActingMember();
  const router = useRouter();
  const [busy, setBusy] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const named = members.map((m) => ({ id: m.id, name: m.id === member?.id ? "You" : m.displayName }));
  const practice = status.practice;
  const text = practice ? demoPracticeText(practice, named, member?.id ?? null) : null;
  const canStart = practice === null || practice.status === "cancelled" || practice.status === "failed";

  async function finish(outcome: Outcome) {
    if (!member) return;
    setBusy(outcome);
    setError(null);
    if (!practice) return;
    const { error: rpcError } = await createClient().rpc("finish_demo_checkout", {
      p_actor: member.id,
      p_practice: practice.id,
      p_outcome: outcome,
      p_today: householdToday(household),
    });
    setBusy(null);
    if (rpcError) setError(demoPracticeError(rpcError));
    // practice_changed too: show the practice that is current now.
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      {practice && text && (
        <div className={`flex flex-col gap-3 rounded-lg p-4 ${TONE_CLASS[text.tone]}`}>
          <div role="status">
            <p className="font-bold">{text.title}</p>
            <p className="text-sm">{text.detail}</p>
          </div>
          <ul className="text-sm">
            {practice.shares.map((s) => (
              <li key={s.memberId} className="flex justify-between gap-3 tabular-nums">
                <span>{named.find((m) => m.id === s.memberId)?.name ?? "A Demo member"}</span>
                <span>{formatMoney(s.amount, practice.currency)}</span>
              </li>
            ))}
          </ul>
          {error && <FormAlert>{error}</FormAlert>}
          {practice.status === "pending" && practice.purchaserId === member?.id && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="What the practice payment does">
              {OUTCOMES.map(({ outcome, label, primary }) => (
                <button
                  key={outcome}
                  type="button"
                  className={primary ? button.primary : button.secondary}
                  disabled={busy !== null}
                  onClick={() => finish(outcome)}
                >
                  {busy === outcome ? "Working…" : label}
                </button>
              ))}
            </div>
          )}
          {practice.status === "succeeded" && (
            <p className="text-sm">
              <Link href={`/h/${householdId}/money`} className="font-semibold text-primary underline underline-offset-2">
                See the practice expense under Money
              </Link>
            </p>
          )}
        </div>
      )}

      {canStart && status.preview && member && (
        <SplitForm key={`${status.preview.rosterVersion}:${practice?.status ?? "none"}`} initial={status.preview} householdName={householdName} practice />
      )}
    </div>
  );
}
