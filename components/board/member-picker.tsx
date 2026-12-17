"use client";

import { Avatar } from "@/components/ui/avatar";
import { Icon } from "@/components/ui/icons";
import { points, type AssigneeHint } from "@/lib/board";

export const UNASSIGNED = "unassigned";

/**
 * "Who will do it?": every Member with their Weekly total for the Chore's
 * week, the lightest marked, plus the lightest-load tip. Nobody is preselected.
 */
export function MemberPicker({
  id,
  hint,
  value,
  onChange,
  actingMemberId,
  allowUnassigned,
  error,
}: {
  id: string;
  hint: AssigneeHint;
  value: string | null;
  onChange: (value: string) => void;
  actingMemberId: string | null;
  allowUnassigned?: boolean;
  error?: string;
}) {
  const choice = (selected: boolean) =>
    `flex min-h-15 items-center gap-3 rounded-md px-3 py-2 text-left transition-[background,box-shadow] duration-(--duration-select) ${
      selected ? "bg-primary-tint inset-shadow-ring-selected" : "bg-surface inset-shadow-ring hover:bg-subtle"
    }`;
  return (
    <div role="group" aria-labelledby={`${id}-label`} aria-describedby={error ? `${id}-error` : undefined}>
      <p id={`${id}-label`} className="mb-2 text-sm font-semibold">
        Who will do it?
      </p>
      <div className="grid grid-cols-2 gap-2">
        {hint.options.map(({ member, total, lightest }) => (
          <button
            key={member.id}
            type="button"
            className={choice(value === member.id)}
            aria-pressed={value === member.id}
            onClick={() => onChange(member.id)}
          >
            <Avatar name={member.displayName} colour={member.colour} />
            <span className="min-w-0">
              <span className="block truncate font-semibold">
                {member.displayName}
                {member.id === actingMemberId ? " (you)" : ""}
              </span>
              <span className="block text-sm text-muted">
                {points(total)}
                {lightest ? " · lightest" : ""}
              </span>
            </span>
          </button>
        ))}
        {allowUnassigned && (
          <button
            type="button"
            className={`${choice(value === UNASSIGNED)} col-span-2`}
            aria-pressed={value === UNASSIGNED}
            onClick={() => onChange(UNASSIGNED)}
          >
            <span
              className="inline-flex size-8 items-center justify-center rounded-full bg-subtle text-muted"
              aria-hidden="true"
            >
              <Icon name="user" small />
            </span>
            <span className="font-semibold">Leave unassigned</span>
          </button>
        )}
      </div>
      {error && (
        <p id={`${id}-error`} className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-danger">
          <Icon name="alert" small />
          {error}
        </p>
      )}
      <p aria-live="polite" className="mt-3 flex gap-2.5 rounded-md bg-primary-tint px-4 py-3 text-sm text-primary">
        <Icon name="bulb" className="mt-px" />
        <span>{hint.tip}</span>
      </p>
    </div>
  );
}
