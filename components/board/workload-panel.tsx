"use client";

import { useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { button } from "@/components/ui/styles";
import { points, type Board } from "@/lib/board";
import { TOUR_HOOK } from "@/lib/tour";

const FG: Record<string, string> = {
  m1: "bg-m1-fg",
  m2: "bg-m2-fg",
  m3: "bg-m3-fg",
  m4: "bg-m4-fg",
  m5: "bg-m5-fg",
  m6: "bg-m6-fg",
  m7: "bg-m7-fg",
  m8: "bg-m8-fg",
};
const BG: Record<string, string> = {
  m1: "bg-m1-bg inset-shadow-[0_0_0_1.5px_var(--color-m1-fg)]",
  m2: "bg-m2-bg inset-shadow-[0_0_0_1.5px_var(--color-m2-fg)]",
  m3: "bg-m3-bg inset-shadow-[0_0_0_1.5px_var(--color-m3-fg)]",
  m4: "bg-m4-bg inset-shadow-[0_0_0_1.5px_var(--color-m4-fg)]",
  m5: "bg-m5-bg inset-shadow-[0_0_0_1.5px_var(--color-m5-fg)]",
  m6: "bg-m6-bg inset-shadow-[0_0_0_1.5px_var(--color-m6-fg)]",
  m7: "bg-m7-bg inset-shadow-[0_0_0_1.5px_var(--color-m7-fg)]",
  m8: "bg-m8-bg inset-shadow-[0_0_0_1.5px_var(--color-m8-fg)]",
};

/**
 * "Effort this week": every Member's Weekly total, split into done (solid)
 * and to do (outlined), on one shared scale, in Household order: no ranking.
 * On phone it starts collapsed behind "Compare".
 */
export function WorkloadPanel({
  workload,
  unassignedEffort,
  actingMemberId,
  weekLabel,
}: {
  workload: Board["workload"];
  unassignedEffort: number;
  actingMemberId: string | null;
  weekLabel: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const top = Math.max(10, ...workload.map((w) => w.total));
  const heading = `Effort ${weekLabel.toLowerCase()}`;

  return (
    <section aria-label={heading} data-tour={TOUR_HOOK.weeklyTotals} className="rounded-lg bg-surface p-5 shadow-card">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{heading}</h2>
        <button
          type="button"
          className={`${button.ghost} md:hidden`}
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
        >
          {expanded ? "Hide details" : "Compare"}
        </button>
      </div>

      {/* Phone, collapsed: one line of totals. */}
      <ul className={`mt-3 flex flex-wrap gap-x-4 gap-y-2 md:hidden ${expanded ? "hidden" : ""}`}>
        {workload.map(({ member, total }) => (
          <li key={member.id} className="inline-flex items-center gap-1.5">
            <Avatar name={member.displayName} colour={member.colour} size={24} />
            <span className="sr-only">{member.displayName}:</span>
            <span className="font-bold tabular-nums">{total}</span>
            <span className="sr-only">points</span>
          </li>
        ))}
      </ul>

      <ul className={`mt-4 flex flex-col gap-4 ${expanded ? "" : "max-md:hidden"}`}>
        {workload.map(({ member, total, done, toDo }) => (
          <li key={member.id}>
            <div className="flex items-center gap-3">
              <Avatar name={member.displayName} colour={member.colour} />
              <span className="flex-1 font-semibold">
                {member.displayName}
                {member.id === actingMemberId ? " (you)" : ""}
              </span>
              <span className="text-lg font-bold tabular-nums">{points(total)}</span>
            </div>
            <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-subtle" aria-hidden="true">
              <span
                className={`h-full transition-[width] duration-(--duration-bar) ${FG[member.colour] ?? "bg-line-strong"}`}
                style={{ width: `${(done / top) * 100}%` }}
              />
              <span
                className={`h-full rounded-r-full transition-[width] duration-(--duration-bar) ${BG[member.colour] ?? "bg-subtle"}`}
                style={{ width: `${(toDo / top) * 100}%` }}
              />
            </div>
            <p className="mt-1.5 text-sm text-muted">
              {done} done, {toDo} to do
            </p>
          </li>
        ))}
        <li className="flex items-center justify-between gap-3 text-muted">
          <span className="font-semibold">Unassigned</span>
          <span className="font-bold tabular-nums">{points(unassignedEffort)}</span>
        </li>
      </ul>
      <p className={`mt-4 border-t border-line pt-3 text-sm text-muted ${expanded ? "" : "max-md:hidden"}`}>
        Solid is done, outlined is still to do. Totals cover every chore due {weekLabel.toLowerCase()}; unassigned
        effort isn&apos;t in anyone&apos;s total.
      </p>
    </section>
  );
}
