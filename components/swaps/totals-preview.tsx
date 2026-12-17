import { Avatar } from "@/components/ui/avatar";
import { Icon } from "@/components/ui/icons";
import { points, shortDate } from "@/lib/board";
import type { SwapSnapshot } from "@/lib/requests";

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

export interface TotalsRow {
  name: string;
  colour: string;
  before: number;
  after: number;
}

function difference(before: number, after: number): string {
  const d = after - before;
  if (d === 0) return "No change";
  return `${d > 0 ? "+" : "\u2212"}${points(Math.abs(d))}`;
}

/** Before → after Weekly totals for the two people in a swap, on one fixed scale. */
export function TotalsPreview({ rows, ringed }: { rows: TotalsRow[]; ringed?: boolean }) {
  const top = Math.max(10, ...rows.flatMap((r) => [r.before, r.after]));
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {rows.map((r) => (
        <li
          key={r.name}
          className={`rounded-md p-4 ${ringed ? "inset-shadow-ring-subtle" : "bg-canvas"}`}
        >
          <div className="flex items-center gap-2.5">
            <Avatar name={r.name} colour={r.colour} />
            <span className="min-w-0 flex-1 truncate font-semibold">{r.name}</span>
            <span className="rounded-full bg-surface px-2 text-pill font-semibold inset-shadow-ring-subtle">
              {difference(r.before, r.after)}
            </span>
          </div>
          <p className="mt-2 text-lg font-bold tabular-nums">
            <span className="text-muted">{r.before}</span>{" "}
            <Icon name="arrow" small className="inline align-[-2px]" />
            <span className="sr-only">to</span> {points(r.after)}
          </p>
          <div className="mt-2 flex flex-col gap-1.5" aria-hidden="true">
            <div className="flex items-center gap-2 text-xs text-muted">
              <span className="w-10">Before</span>
              <span className="h-2 flex-1 rounded-full bg-subtle">
                <span
                  className={`block h-full rounded-full ${BG[r.colour] ?? "bg-line"}`}
                  style={{ width: `${(r.before / top) * 100}%` }}
                />
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted">
              <span className="w-10">After</span>
              <span className="h-3 flex-1 rounded-full bg-subtle">
                <span
                  className={`block h-full rounded-full transition-[width] duration-(--duration-bar) ${FG[r.colour] ?? "bg-line-strong"}`}
                  style={{ width: `${(r.after / top) * 100}%` }}
                />
              </span>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** "Clean bathroom", "Sat 19 Dec · 3 pts" on a canvas tile. */
export function ChoreTile({ label, chore, sub }: { label: string; chore: Pick<SwapSnapshot, "name" | "dueDate" | "effort">; sub?: string }) {
  return (
    <div className="min-w-0 flex-1 rounded-md bg-canvas p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 text-md font-bold break-words">{chore.name}</p>
      <p className="text-sm text-muted">
        {sub ? `${sub} · ` : ""}
        {shortDate(chore.dueDate)} · {points(chore.effort)}
      </p>
    </div>
  );
}

/** The lime swap circle between two sides. */
export function SwapCircle({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex size-11 flex-none items-center justify-center self-center rounded-full bg-accent text-ink ${className}`}
      aria-hidden="true"
    >
      <Icon name="swap" />
    </span>
  );
}
