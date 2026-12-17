"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { FormAlert } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { button } from "@/components/ui/styles";
import { assigneeHint, choreSaveError, points, shortDate, type BoardChore, type BoardMember } from "@/lib/board";
import type { IsoDate } from "@/lib/rules";
import { MemberPicker } from "./member-picker";

/** Give an Unassigned chore to a Member, with the lightest-load hint. */
export function AssignForm({
  chore,
  today,
  chores,
  members,
  actingMemberId,
  onClose,
  onSaved,
  onFailed,
}: {
  chore: BoardChore;
  today: IsoDate;
  chores: readonly BoardChore[];
  members: readonly BoardMember[];
  actingMemberId: string;
  onClose: () => void;
  onSaved: (assigneeName: string) => Promise<void>;
  onFailed: () => void;
}) {
  const [assignee, setAssignee] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hint = assigneeHint({ chores, members, today, dueDate: chore.dueDate, effort: chore.effort });

  async function save() {
    if (busy) return;
    if (!assignee) {
      setError("Choose who'll do it.");
      return;
    }
    setBusy(true);
    setError(undefined);
    setFailure(null);
    const { error: saveError } = await createClient().rpc("assign_chore", {
      p_actor: actingMemberId,
      p_chore: chore.id,
      p_assignee: assignee,
    });
    if (saveError) {
      setBusy(false);
      const why = choreSaveError(saveError);
      if (why.field === "assignee") setError(why.message);
      else setFailure(why.message);
      onFailed();
      return;
    }
    await onSaved(members.find((m) => m.id === assignee)?.displayName ?? "");
    setBusy(false);
  }

  return (
    <Panel
      open
      title={`Assign ${chore.name}`}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={button.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={button.primary} onClick={save} disabled={busy} aria-busy={busy}>
            {busy ? "Assigning…" : failure ? "Try again" : "Assign"}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {failure && <FormAlert>Unable to assign. {failure}</FormAlert>}
        <p className="text-muted">
          {shortDate(chore.dueDate)} · {points(chore.effort)}
          {chore.room ? ` · ${chore.room}` : ""}
        </p>
        <MemberPicker
          id="assign-picker"
          hint={hint}
          value={assignee}
          onChange={(id) => {
            setAssignee(id);
            setError(undefined);
          }}
          actingMemberId={actingMemberId}
          error={error}
        />
      </div>
    </Panel>
  );
}
