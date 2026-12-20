"use client";

import { createContext, use, useCallback, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { hasErrorCode } from "@/lib/errors/codes";
import { householdActionError } from "@/lib/household/errors";
import { canInvite as canInviteIn } from "@/lib/household/households";
import { expiresLabel, INVITE_LIST_COLUMNS, inviteLink, pendingInvites, type PendingInvite } from "@/lib/household/invites";
import { Field, FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";
import { button } from "@/components/ui/styles";
import { useActingMember } from "./acting-member";
import { useLiveData } from "./live-updates";

interface Invites {
  /** True for any Member of a real Household: a Demo household has no Invites UI. */
  canInvite: boolean;
  /** Opens the Invites panel. Focus goes back to `returnFocusTo` when it closes. */
  open: (returnFocusTo: HTMLElement | null) => void;
}

const InvitesContext = createContext<Invites | null>(null);

/** The Invites panel and who may open it. Anything inside can open it with `useInvites().open`. */
export function useInvites(): Invites {
  const invites = use(InvitesContext);
  if (!invites) throw new Error("useInvites must be used inside InvitesProvider");
  return invites;
}

/**
 * The Invites panel: invite by email, copy the link once, and see and cancel
 * your own pending Invites. Every Member of a real Household gets it; each
 * sees only the Invites they created. A Demo household has none of it.
 */
export function InvitesProvider({ children }: { children: ReactNode }) {
  const { household, member } = useActingMember();
  const canInvite = canInviteIn(household, member);
  const [isOpen, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);

  const open = useCallback((from: HTMLElement | null) => {
    returnFocus.current = from;
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    returnFocus.current?.focus();
  }, []);

  const value = useMemo(() => ({ canInvite, open }), [canInvite, open]);
  return (
    <InvitesContext value={value}>
      {children}
      {canInvite && member && (
        <Panel
          open={isOpen}
          title="Invites"
          busy={busy}
          onClose={close}
          footer={
            <button type="button" className={button.secondary} onClick={close} disabled={busy}>
              Done
            </button>
          }
        >
          <InvitesBody householdId={household.id} actorId={member.id} onBusy={setBusy} />
        </Panel>
      )}
    </InvitesContext>
  );
}

/** The header's Invite button, for any Member of a real Household. */
export function InvitesButton() {
  const { canInvite, open } = useInvites();
  const ref = useRef<HTMLButtonElement>(null);
  if (!canInvite) return null;
  return (
    <button
      ref={ref}
      type="button"
      className={`${button.secondary} flex-none max-md:size-11 max-md:px-0 max-md:inset-shadow-none`}
      title="Invite"
      onClick={() => open(ref.current)}
    >
      <Icon name="invite" />
      <span className="max-md:sr-only">Invite</span>
    </button>
  );
}

interface InviteList {
  invites: PendingInvite[];
  /** When the list was loaded, for "Expires in …". */
  loadedAt: Date;
}

interface CreatedInvite {
  email: string;
  link: string;
}

function InvitesBody({
  householdId,
  actorId,
  onBusy,
}: {
  householdId: string;
  actorId: string;
  onBusy: (busy: boolean) => void;
}) {
  const { dataVersion } = useActingMember();
  const form = useRef<HTMLFormElement>(null);
  const [emailError, setEmailError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const listHeading = useId();

  const load = useCallback(async (): Promise<InviteList> => {
    const { data, error } = await createClient()
      .from("invites")
      .select(INVITE_LIST_COLUMNS)
      .eq("household_id", householdId)
      .is("used_at", null)
      .is("cancelled_at", null);
    if (error) throw error;
    const loadedAt = new Date();
    return { invites: pendingInvites(data, loadedAt), loadedAt };
  }, [householdId]);
  const list = useLiveData(load, dataVersion);
  const loadedAt = list.data?.loadedAt ?? new Date(0);

  const focusEmail = () => form.current?.querySelector<HTMLInputElement>('[name="email"]')?.focus();

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setEmailError(undefined);
    setFormError(undefined);
    setNotice(null);
    if (!email) {
      setEmailError("Enter the email to send the Invite to.");
      focusEmail();
      return;
    }
    setCreating(true);
    onBusy(true);
    const { data, error } = await createClient().rpc("create_invite", { p_actor: actorId, p_email: email });
    setCreating(false);
    onBusy(false);
    if (error || !data) {
      const message = householdActionError(error);
      if (hasErrorCode(error, "invalid_email", "already_member")) {
        setEmailError(message);
        focusEmail();
      } else {
        setFormError(message);
      }
      return;
    }
    const { token } = data as { id: string; token: string };
    setCreated({ email: email.toLowerCase(), link: inviteLink(window.location.origin, token) });
    form.current?.reset();
    void list.refetch();
  }

  async function cancel(invite: PendingInvite) {
    setCancelling(invite.id);
    setNotice(null);
    const { error } = await createClient().rpc("cancel_invite", { p_actor: actorId, p_invite: invite.id });
    setCancelling(null);
    if (error) {
      setNotice({ tone: "error", text: `Couldn't cancel the Invite for ${invite.email}. ${householdActionError(error)}` });
      return;
    }
    if (created?.email === invite.email) setCreated(null);
    setNotice({ tone: "info", text: `Invite for ${invite.email} cancelled. Its link no longer works.` });
    void list.refetch();
  }

  return (
    <div className="flex flex-col gap-6">
      <form ref={form} noValidate onSubmit={create} className="flex flex-col gap-4">
        <p className="text-muted">
          Invite someone by email. You&apos;ll get a personal link to send them yourself: the app doesn&apos;t send
          email, and only that email can join with it.
        </p>
        {formError && <FormAlert>{formError}</FormAlert>}
        <Field
          id="invite-email"
          name="email"
          type="email"
          label="Email"
          autoComplete="off"
          inputMode="email"
          spellCheck={false}
          placeholder="name@example.com"
          data-autofocus=""
          error={emailError}
        />
        <button type="submit" className={`${button.primary} self-start max-md:w-full`} disabled={creating}>
          <Icon name="invite" />
          {creating ? "Creating link…" : "Create Invite link"}
        </button>
      </form>

      {created && <NewLink invite={created} />}

      <section aria-labelledby={listHeading} className="flex flex-col gap-3">
        <h3 id={listHeading} className="text-lg font-bold">
          Your pending Invites
        </h3>
        <div role="status">
          {notice && (
            <p
              className={`flex gap-2.5 rounded-md px-4 py-3 text-sm font-semibold ${
                notice.tone === "error" ? "bg-danger-tint text-danger" : "bg-primary-tint text-primary"
              }`}
            >
              <Icon name={notice.tone === "error" ? "alert" : "check"} className="mt-px" />
              {notice.text}
            </p>
          )}
        </div>
        {list.status === "loading" ? (
          <p className="text-muted">Loading Invites…</p>
        ) : !list.data ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-muted">Couldn&apos;t load the Invites.</p>
            <button type="button" className={button.ghost} onClick={() => void list.refetch()}>
              Try again
            </button>
          </div>
        ) : list.data.invites.length === 0 ? (
          <p className="text-muted">No pending Invites from you. Only you see the Invites you create; used, cancelled and expired ones drop off this list.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg bg-surface inset-shadow-ring">
            {list.data.invites.map((invite) => (
              <li key={invite.id} className="flex items-center gap-3 py-2.5 pr-2 pl-4">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold" title={invite.email}>
                    {invite.email}
                  </p>
                  <p className="text-sm text-muted">
                    <time dateTime={invite.expiresAt} title={new Date(invite.expiresAt).toLocaleString()}>
                      {expiresLabel(invite.expiresAt, loadedAt)}
                    </time>
                  </p>
                </div>
                <button
                  type="button"
                  className={`${button.ghost} text-danger hover:bg-danger-tint`}
                  aria-label={`Cancel the Invite for ${invite.email}`}
                  disabled={cancelling !== null}
                  onClick={() => void cancel(invite)}
                >
                  {cancelling === invite.id ? "Cancelling…" : "Cancel"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** The new Invite's link, shown once, with Copy link. */
function NewLink({ invite }: { invite: CreatedInvite }) {
  const input = useRef<HTMLInputElement>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const id = useId();

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(invite.link);
      setCopy("copied");
    } catch {
      input.current?.select();
      setCopy("failed");
    }
  }

  return (
    <div className="flex animate-up flex-col gap-3 rounded-lg bg-primary-tint p-4">
      <label htmlFor={id} className="text-sm font-semibold">
        Invite link for <span className="break-all">{invite.email}</span>
      </label>
      <div className="flex gap-2 max-md:flex-col">
        <input
          ref={input}
          id={id}
          readOnly
          value={invite.link}
          onFocus={(e) => e.currentTarget.select()}
          className="block min-h-11 w-full min-w-0 flex-1 rounded-sm border border-line-strong bg-surface px-3 font-mono text-sm"
        />
        <button type="button" className={button.primary} onClick={() => void copyLink()}>
          <Icon name={copy === "copied" ? "check" : "copy"} />
          {copy === "copied" ? "Copied" : "Copy link"}
        </button>
      </div>
      <p role="status" className="text-sm">
        {copy === "copied"
          ? "Link copied. Send it to them yourself."
          : copy === "failed"
            ? "Couldn't copy automatically: the link is selected, so copy it from there."
            : null}
      </p>
      <p className="text-sm text-muted">
        This link is shown only once, so copy it now. It works for 7 days. If it gets lost, cancel the Invite and
        create a new one.
      </p>
    </div>
  );
}
