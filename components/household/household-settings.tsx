"use client";

import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  OUTCOME_LABEL,
  PROPOSAL_COLUMNS,
  PROPOSAL_VOTE_COLUMNS,
  removalCandidates,
  voteActionError,
  voteProgress,
  votesFromRows,
  voteTitle,
  type ProposalRow,
  type ProposalVoteRow,
  type VoteView,
} from "@/lib/household/votes";
import { HOUSEHOLDS_PATH } from "@/lib/auth/routes";
import { hasErrorCode } from "@/lib/errors/codes";
import { householdActionError } from "@/lib/household/errors";
import { timeZoneList } from "@/lib/household/today";
import { PRO_PRICE_LABEL } from "@/lib/pro/offer";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Avatar } from "@/components/ui/avatar";
import { Field, FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Section } from "@/components/ui/section";
import { button } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import { useActingMember } from "./acting-member";
import { useLiveData } from "./live-updates";

interface ActiveMember {
  id: string;
  displayName: string;
  colour: string;
}

interface SettingsData {
  name: string;
  timeZone: string | null;
  /** When it was archived; null while active. */
  archivedAt: string | null;
  members: ActiveMember[];
  proposals: ProposalRow[];
  ballots: ProposalVoteRow[];
  /** When it was loaded: an open vote past its seven days by then shows as expired. */
  loadedAt: Date;
}

// Past votes shown below the open ones (open ones are always all shown).
const HISTORY = 20;

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * The Household screen (real Households): rename, the time zone and its vote,
 * removal votes, and every open vote with Yes / No. Votes follow the one
 * approval process in the database (docs/specs/01-database-design.md, "Spec 4
 * decisions: rename and votes").
 */
export function HouseholdSettings() {
  const { household, member, dataVersion } = useActingMember();
  const actorId = member?.id ?? null;

  const load = useCallback(async (): Promise<SettingsData> => {
    const supabase = createClient();
    const [householdRow, memberRows, openRows, pastRows] = await Promise.all([
      supabase.from("households").select("name, time_zone, archived_at").eq("id", household.id).single(),
      supabase
        .from("members")
        .select("id, display_name, colour")
        .eq("household_id", household.id)
        .is("left_at", null)
        .order("created_at")
        .order("colour"),
      // Every open vote, however many closed ones came after it.
      supabase
        .from("proposals")
        .select(PROPOSAL_COLUMNS)
        .eq("household_id", household.id)
        .eq("status", "open")
        .order("created_at", { ascending: false }),
      supabase
        .from("proposals")
        .select(PROPOSAL_COLUMNS)
        .eq("household_id", household.id)
        .neq("status", "open")
        .order("created_at", { ascending: false })
        .limit(HISTORY),
    ]);
    if (householdRow.error) throw householdRow.error;
    if (memberRows.error) throw memberRows.error;
    if (openRows.error) throw openRows.error;
    if (pastRows.error) throw pastRows.error;
    const proposals = [...openRows.data, ...pastRows.data];
    const ids = proposals.map((p) => p.id);
    const ballots = ids.length
      ? await supabase.from("proposal_votes").select(PROPOSAL_VOTE_COLUMNS).in("proposal_id", ids)
      : { data: [], error: null };
    if (ballots.error) throw ballots.error;
    return {
      name: householdRow.data.name,
      timeZone: householdRow.data.time_zone,
      archivedAt: householdRow.data.archived_at,
      members: memberRows.data.map((m) => ({ id: m.id, displayName: m.display_name, colour: m.colour })),
      proposals,
      ballots: ballots.data ?? [],
      loadedAt: new Date(),
    };
  }, [household.id]);
  const { status, data, refetch } = useLiveData(load, dataVersion);

  const votes = useMemo(
    () => (data && actorId ? votesFromRows(data.proposals, data.ballots, actorId, data.loadedAt) : []),
    [data, actorId],
  );

  // An open vote past its seven days: have the database record the expiry (log and notices).
  const lapsed = votes.some((v) => v.status === "expired" && data?.proposals.find((p) => p.id === v.id)?.status === "open");
  useEffect(() => {
    if (!lapsed || !actorId) return;
    void createClient()
      .rpc("close_expired_votes", { p_actor: actorId })
      .then(() => refetch());
  }, [lapsed, actorId, refetch]);

  return (
    <main id="main" className="mx-auto w-full max-w-[864px] flex-1 px-4 pt-[18px] pb-28 md:px-8 md:pt-8 md:pb-12">
      <h1 className="text-2xl font-bold md:text-3xl">Household</h1>
      <p className="text-muted">Changes that belong to everyone: the name right away, the rest by vote.</p>

      {household.isDemo ? (
        <p className="mt-6 text-muted">A Demo household has no name changes or votes.</p>
      ) : status === "loading" ? (
        <p role="status" className="mt-6 text-muted">
          Loading…
        </p>
      ) : !data || !actorId ? (
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <p className="text-muted">Couldn&apos;t load the Household.</p>
          <button type="button" className={button.ghost} onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <div className="mt-6 flex flex-col gap-8">
          {data.archivedAt && (
            <p role="status" className="rounded-lg bg-subtle p-4 font-semibold">
              This Household is archived. Its history stays; new work, Invites, expenses and other votes are paused
              until everyone agrees to restore it.
            </p>
          )}
          <VotesSection votes={votes} data={data} actorId={actorId} onChanged={refetch} />
          {!data.archivedAt && (
            <>
              <RenameSection key={data.name} name={data.name} actorId={actorId} onChanged={refetch} />
              <TimeZoneSection
                timeZone={data.timeZone}
                actorId={actorId}
                hasOpenVote={votes.some((v) => v.kind === "time_zone" && v.status === "open")}
                onChanged={refetch}
              />
            </>
          )}
          <ProSection householdId={household.id} pro={household.pro ?? false} archived={data.archivedAt !== null} />
          <MembersSection data={data} votes={votes} actorId={actorId} onChanged={refetch} />
          <ArchiveSection data={data} votes={votes} actorId={actorId} onChanged={refetch} />
          <LeaveSection householdName={data.name} memberCount={data.members.length} actorId={actorId} />
        </div>
      )}
    </main>
  );
}

function ProSection({ householdId, pro, archived }: { householdId: string; pro: boolean; archived: boolean }) {
  return (
    <Section title="Household Pro">
      <p className="text-muted">
        {pro
          ? "This Household has Household Pro. Everyone in it can use the Pro features, including anyone who joins later."
          : archived
            ? "Household Pro can't be bought while the Household is archived."
            : `Any Member can upgrade the whole Household once, for ${PRO_PRICE_LABEL}. Nobody else is charged.`}
      </p>
      <Link href={`/h/${householdId}/pro`} className={`${button.secondary} self-start`}>
        {pro ? "What's included" : "Compare Free and Pro"}
      </Link>
    </Section>
  );
}

function RenameSection({ name, actorId, onChanged }: { name: string; actorId: string; onChanged: () => void }) {
  const router = useRouter();
  const { show } = useToast();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  async function rename(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next = String(new FormData(e.currentTarget).get("name") ?? "").trim();
    setError(undefined);
    if (!next || next.length > 60) {
      setError("Give the Household a name of up to 60 characters.");
      return;
    }
    if (next === name) return;
    setSaving(true);
    const { error: failed } = await createClient().rpc("rename_household", { p_actor: actorId, p_name: next });
    setSaving(false);
    if (failed) {
      setError(voteActionError(failed));
      return;
    }
    show({ text: `Renamed to ${next}. Everyone sees it in the Activity log.` });
    onChanged();
    router.refresh();
  }

  return (
    <Section title="Name">
      <form noValidate onSubmit={rename} className="flex flex-col gap-3 md:flex-row md:items-end">
        <div className="flex-1">
          <Field id="household-name" name="name" label="Household name" defaultValue={name} maxLength={60} error={error} />
        </div>
        <button type="submit" className={button.secondary} disabled={saving}>
          {saving ? "Saving…" : "Rename"}
        </button>
      </form>
    </Section>
  );
}

function TimeZoneSection({
  timeZone,
  actorId,
  hasOpenVote,
  onChanged,
}: {
  timeZone: string | null;
  actorId: string;
  hasOpenVote: boolean;
  onChanged: () => void;
}) {
  const router = useRouter();
  const { show } = useToast();
  const zones = useMemo(() => timeZoneList(), []);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const selectId = useId();

  async function propose(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const zone = String(new FormData(e.currentTarget).get("zone") ?? "");
    setError(undefined);
    setSaving(true);
    if (!timeZone) {
      // The first zone is chosen directly; only later changes are voted on.
      const { error: failed } = await createClient().rpc("set_household_time_zone", { p_actor: actorId, p_time_zone: zone });
      setSaving(false);
      if (failed && !hasErrorCode(failed, "time_zone_already_set")) {
        setError(householdActionError(failed));
        return;
      }
      show({ text: failed ? "Another Member chose the time zone just now." : `Time zone set to ${zone}.` });
      onChanged();
      router.refresh();
      return;
    }
    const { data, error: failed } = await createClient().rpc("propose_time_zone", { p_actor: actorId, p_time_zone: zone });
    setSaving(false);
    if (failed) {
      setError(voteActionError(failed));
      return;
    }
    const passed = (data as { status: string }).status === "passed";
    show({ text: passed ? `Time zone changed to ${zone}.` : `Vote started on changing the time zone to ${zone}.` });
    onChanged();
  }

  return (
    <Section title="Time zone">
      <p className="text-muted">
        {timeZone ? (
          <>
            The Household uses <strong className="text-ink">{timeZone}</strong>.
          </>
        ) : (
          <>Not chosen yet: weeks follow UTC until it is. Any Member can choose the first one.</>
        )}{" "}
        {timeZone && "Changing it needs a yes from more than half of the Members."}
      </p>
      {hasOpenVote && timeZone ? (
        <p className="text-sm text-muted">A time zone vote is open above.</p>
      ) : (
        <form noValidate onSubmit={propose} className="flex flex-col gap-3 md:flex-row md:items-end">
          <div className="flex-1">
            <label htmlFor={selectId} className="mb-2 block text-sm font-semibold">
              {timeZone ? "New time zone" : "Time zone"}
            </label>
            <select
              id={selectId}
              name="zone"
              defaultValue={timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}
              aria-invalid={error ? true : undefined}
              className="block min-h-12 w-full rounded-sm border border-line-strong bg-surface px-3 text-md"
            >
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
            {error && <p className="mt-2 text-sm font-semibold text-danger">{error}</p>}
          </div>
          <button type="submit" className={button.secondary} disabled={saving}>
            {saving ? "Saving…" : timeZone ? "Propose change" : "Set time zone"}
          </button>
        </form>
      )}
    </Section>
  );
}

function MembersSection({
  data,
  votes,
  actorId,
  onChanged,
}: {
  data: SettingsData;
  votes: VoteView[];
  actorId: string;
  onChanged: () => void;
}) {
  const { show } = useToast();
  const candidates = data.archivedAt ? [] : removalCandidates(data.members, actorId);
  const [proposing, setProposing] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  async function propose(e: FormEvent<HTMLFormElement>, subject: ActiveMember) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
    setError(undefined);
    if (!reason || reason.length > 200) {
      setError("Give a reason of up to 200 characters.");
      document.getElementById(`reason-${subject.id}`)?.focus();
      return;
    }
    setSaving(true);
    const { error: failed } = await createClient().rpc("propose_removal", {
      p_actor: actorId,
      p_subject: subject.id,
      p_reason: reason,
    });
    setSaving(false);
    if (failed) {
      setError(voteActionError(failed));
      return;
    }
    setProposing(null);
    show({ text: `Vote started on removing ${subject.displayName}. They've been told.` });
    onChanged();
  }

  return (
    <Section title="Members">
      <p className="text-muted">
        {data.archivedAt
          ? "Removal votes are paused while the Household is archived."
          : candidates.length
          ? "Removing a Member needs a reason and a yes from more than half of the other Members. The Member concerned can't vote and is told."
          : "In a Household of two, neither Member can remove the other."}
      </p>
      <ul className="divide-y divide-line rounded-lg bg-surface inset-shadow-ring">
        {data.members.map((m) => {
          const openRemoval = votes.some((v) => v.kind === "removal" && v.subjectId === m.id && v.status === "open");
          const canPropose = candidates.some((c) => c.id === m.id) && !openRemoval;
          return (
            <li key={m.id} className="flex flex-col gap-3 py-2.5 pr-2 pl-4">
              <div className="flex items-center gap-3">
                <Avatar name={m.displayName} colour={m.colour} />
                <p className="flex-1 font-semibold">
                  {m.displayName}
                  {m.id === actorId && <span className="font-normal text-muted"> (you)</span>}
                </p>
                {openRemoval && <span className="text-sm text-muted">Removal vote open</span>}
                {canPropose && proposing !== m.id && (
                  <button
                    type="button"
                    className={`${button.ghost} text-danger hover:bg-danger-tint`}
                    onClick={() => {
                      setError(undefined);
                      setProposing(m.id);
                    }}
                  >
                    Propose removal
                  </button>
                )}
              </div>
              {proposing === m.id && (
                <form noValidate onSubmit={(e) => void propose(e, m)} className="flex flex-col gap-3 pb-2">
                  <Field
                    id={`reason-${m.id}`}
                    name="reason"
                    label={`Why remove ${m.displayName}?`}
                    hint="Everyone, including them, sees the reason."
                    maxLength={200}
                    autoFocus
                    error={error}
                  />
                  <div className="flex gap-2">
                    <button type="submit" className={button.danger} disabled={saving}>
                      {saving ? "Starting…" : "Start removal vote"}
                    </button>
                    <button type="button" className={button.secondary} onClick={() => setProposing(null)} disabled={saving}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function VotesSection({
  votes,
  data,
  actorId,
  onChanged,
}: {
  votes: VoteView[];
  data: SettingsData;
  actorId: string;
  onChanged: () => void;
}) {
  const { household, members } = useActingMember();
  const { show } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string>();
  const open = votes.filter((v) => v.status === "open");
  const past = votes.filter((v) => v.status !== "open");
  const name = (id: string | null) => members.find((m) => m.id === id)?.displayName ?? "A former Member";

  async function act(vote: VoteView, action: "yes" | "no" | "withdraw") {
    setBusy(vote.id);
    setFailure(undefined);
    const supabase = createClient();
    const { data: result, error } =
      action === "withdraw"
        ? await supabase.rpc("withdraw_proposal", { p_actor: actorId, p_proposal: vote.id })
        : await supabase.rpc("cast_vote", { p_actor: actorId, p_proposal: vote.id, p_yes: action === "yes" });
    setBusy(null);
    if (error) {
      setFailure(voteActionError(error));
      return;
    }
    const status = (result as { status?: string; closed?: boolean } | null)?.status;
    const title = voteTitle(vote, members, data.name);
    show({
      text:
        action === "withdraw"
          ? `Withdrew: ${title}.`
          : status === "passed"
            ? `Vote passed: ${title}.`
            : status === "rejected"
              ? `Vote rejected: ${title}.`
              : status && status !== "open"
                ? `This vote had already closed (${OUTCOME_LABEL[status as keyof typeof OUTCOME_LABEL] ?? status}).`
                : "Your vote is in.",
    });
    onChanged();
  }

  return (
    <Section title="Votes">
      {failure && <FormAlert>{failure}</FormAlert>}
      {open.length === 0 ? (
        <p className="text-muted">No open votes. Each vote lasts 7 days; not voting never counts as yes.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {open.map((vote) => (
            <li key={vote.id} className="flex flex-col gap-2 rounded-lg bg-surface p-4 inset-shadow-ring">
              <p className="font-bold">{voteTitle(vote, members, household.name)}</p>
              <p className="text-sm text-muted">
                Proposed by {name(vote.proposedBy)} · closes{" "}
                <time dateTime={vote.expiresAt}>{dateFormat.format(new Date(vote.expiresAt))}</time>
              </p>
              {vote.reason && <p className="text-sm">Reason: {vote.reason}</p>}
              <p className="text-sm">{voteProgress(vote)}</p>
              <div className="flex flex-wrap items-center gap-2">
                {vote.ballot === "pending" ? (
                  <>
                    <button type="button" className={button.primary} disabled={busy !== null} onClick={() => void act(vote, "yes")}>
                      <Icon name="check" />
                      Yes
                    </button>
                    <button type="button" className={button.secondary} disabled={busy !== null} onClick={() => void act(vote, "no")}>
                      <Icon name="x" />
                      No
                    </button>
                  </>
                ) : (
                  <p className="text-sm font-semibold">
                    {vote.ballot === "not_eligible"
                      ? vote.subjectId === actorId
                        ? "This vote is about you, so you can't vote on it."
                        : "You weren't a Member when this vote started, so you can't vote on it."
                      : `You voted ${vote.ballot}.`}
                  </p>
                )}
                {vote.proposedBy === actorId && (
                  <button type="button" className={button.ghost} disabled={busy !== null} onClick={() => void act(vote, "withdraw")}>
                    Withdraw
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {past.length > 0 && (
        <details className="rounded-lg bg-surface p-4 inset-shadow-ring">
          <summary className="cursor-pointer font-semibold">Past votes</summary>
          <ul className="mt-3 flex flex-col gap-2">
            {past.map((vote) => (
              <li key={vote.id} className="text-sm">
                <strong>{voteTitle(vote, members, household.name)}</strong> ·{" "}
                {OUTCOME_LABEL[vote.status as keyof typeof OUTCOME_LABEL]}
                {vote.reason && <span className="text-muted"> · Reason: {vote.reason}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  );
}

function ArchiveSection({
  data,
  votes,
  actorId,
  onChanged,
}: {
  data: SettingsData;
  votes: VoteView[];
  actorId: string;
  onChanged: () => void;
}) {
  const router = useRouter();
  const { show } = useToast();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const kind = data.archivedAt ? "restore" : "archive";
  const open = votes.some((v) => v.kind === kind && v.status === "open");
  const sole = data.members.length === 1;

  async function propose() {
    setError(undefined);
    setSaving(true);
    const { data: result, error: failed } = await createClient().rpc(
      kind === "archive" ? "propose_archive" : "propose_restore",
      { p_actor: actorId },
    );
    setSaving(false);
    if (failed) {
      setError(voteActionError(failed));
      return;
    }
    const passed = (result as { status: string }).status === "passed";
    show({
      text: passed
        ? `${data.name} is ${kind === "archive" ? "archived" : "restored"}.`
        : `Vote started on ${kind === "archive" ? "archiving" : "restoring"} ${data.name}.`,
    });
    onChanged();
    if (passed) router.refresh();
  }

  return (
    <Section title={data.archivedAt ? "Restore" : "Archive"}>
      <p className="text-muted">
        {data.archivedAt
          ? "Restoring brings back new work, Invites and expenses, starting from the current week."
          : "Archiving pauses the Household: its history stays, pending requests and Invites close, and nothing new can be added. Repayments and Disputes carry on."}{" "}
        {sole ? "As the only Member, you decide alone." : "Every current Member has to vote yes."}
      </p>
      {error && <FormAlert>{error}</FormAlert>}
      {open ? (
        <p className="text-sm text-muted">A vote on this is open above.</p>
      ) : (
        <div>
          <button type="button" className={button.secondary} disabled={saving} onClick={() => void propose()}>
            <Icon name={data.archivedAt ? "undo" : "household"} />
            {saving
              ? "Starting…"
              : data.archivedAt
                ? sole
                  ? "Restore the Household"
                  : "Propose restoring"
                : sole
                  ? "Archive the Household"
                  : "Propose archiving"}
          </button>
        </div>
      )}
    </Section>
  );
}

function LeaveSection({ householdName, memberCount, actorId }: { householdName: string; memberCount: number; actorId: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const last = memberCount === 1;

  async function leave() {
    setBusy(true);
    setError(undefined);
    const { error: failed } = await createClient().rpc("leave_household", { p_actor: actorId });
    if (failed) {
      setBusy(false);
      setConfirming(false);
      setError(voteActionError(failed));
      return;
    }
    // This Account can no longer read the Household: leave its screens behind.
    router.replace(HOUSEHOLDS_PATH);
    router.refresh();
  }

  return (
    <Section title="Leave">
      <p className="text-muted">
        You can leave at any time, even with money still owed either way. Your unfinished Chores go back to Unassigned,
        your pending requests and Invites are cancelled, and your history stays.{" "}
        {last
          ? "You're the last Member, so the Household will be archived. Only you can restore it, from your Households."
          : "A Member can invite you back later."}
      </p>
      {error && <FormAlert>{error}</FormAlert>}
      <div>
        <button
          type="button"
          className={`${button.ghost} text-danger hover:bg-danger-tint`}
          onClick={() => setConfirming(true)}
          disabled={busy}
        >
          Leave {householdName}
        </button>
      </div>
      <AlertDialog
        open={confirming}
        title={`Leave ${householdName}?`}
        cancelLabel="Stay"
        confirmLabel={busy ? "Leaving…" : "Leave"}
        busy={busy}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void leave()}
      >
        {last
          ? "You're the last Member: the Household will be archived, and only you can restore it."
          : "You'll lose access right away. Unfinished Chores go back to Unassigned."}
      </AlertDialog>
    </Section>
  );
}
