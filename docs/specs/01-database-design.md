# Spec 1: database design

Agreed with the product owner on 17 Dec 2026. It refines the "Implementation Decisions" in `01-core-and-demo.md`; where they differ, this file wins. Vocabulary follows `GLOSSARY.md`.

## Tables

**households**: `id` (uuid), `name`, `is_demo`, `owner` (auth user; demo only), `created_at`.
- A Demo household must have an owner.
- At most one Demo household per owner (partial unique index).

**members**: `id` (uuid), `household_id`, `account_id` (auth user; empty for Demo members), `display_name`, `colour`, `is_admin` (unused until spec 2), `created_at`.
- `(household_id, account_id)` unique.
- `(household_id, id)` unique, so other tables can reference "a Member of the same Household" with a two-column foreign key.

**chores**: `id` (uuid), `household_id`, `name`, `room`, `notes`, `due_date` (date), `effort` (1–3), `assignee_id` (empty = Unassigned), `done`, `deleted_at`, `created_at`, `updated_at`.
- Assignee is a Member of the same Household (two-column foreign key).
- A done Chore has an Assignee. Room is one of the list.

**swap_requests**: `id` (uuid), `household_id`, `sender_id`, `recipient_id`, `offered_chore_id`, `requested_chore_id`, `offered_snapshot`, `requested_snapshot`, `note`, `status`, `cancel_reason`, `changed_fields`, `totals`, `created_at`, `resolved_at`, `resolved_by`.
- Members and Chores belong to the same Household (two-column foreign keys). Sender ≠ recipient; the two Chores differ.

**activity**: `id` (identity, so order is exact), `household_id`, `actor_member_id` (empty for a demo reset), `actor_account_id`, `kind`, `chore_id`, `request_id`, `summary`, `changes`, `snapshot`, `created_at`.

## Decisions

1. **Acting Member only.** Every writing function takes the acting Member (`p_actor`), not the Household. The exceptions take the Household (or nothing) because the caller has no current Member to act as: `reset_demo(p_household, p_today)` (the owner isn't a Member of their own demo; it checks that the caller owns it), `generate_schedule_chores(p_household, p_today)` (Spec 4: any current Member or the Demo owner; it only creates what the Schedules already say), `restore_household(p_household)` (Spec 4: the caller's Member has left; it checks they are the Household's restorer), and Account-level calls that aren't about one Household's Member (`create_household`, `accept_invite`, `create_my_demo`, `mark_notifications_read`). The Household is worked out from that Member, and every Chore or request named must be in the same Household. The acting-as helper from the spec decides whether the caller may act as that Member.
2. **"Today" from the browser.** `add_chore`, `edit_chore`, `create_my_demo` and `reset_demo` receive the browser's local date (`p_today`). It's accepted only if it is within one day of the server's `current_date`; otherwise the call is refused. Due dates must fall in This week or Next week relative to `p_today`. Weeks are Monday to Sunday, computed on plain dates.
3. **Errors.** Breaking a rule raises an exception whose message is a fixed code in snake_case (for example `not_assignee`, `not_recipient`, `not_sender`, `chore_in_pending_request`, `due_outside_range`, `not_allowed`, `invalid_today`, `already_assigned`), which the app maps to a readable message. A stale Accept is not an error: it returns `{ "status": "stale", "changed": … }`, and moves nothing. A repeated Accept returns the existing result and writes nothing.
4. **JSON for snapshots and totals.**
   - Snapshots: `{name, due_date, effort, assignee_id}`.
   - `changed_fields`: per Chore, the fields that differ, with the value when requested and the value now.
   - `totals`: `{sender: {before, after}, recipient: {before, after}}`.
   - Activity `changes`: `{field: {old, new}}`. `snapshot`: the full Chore row.
5. **One lock per Household.** Every writing function first runs `SELECT … FROM households WHERE id = … FOR UPDATE` on the Household, then reads and re-checks everything.
6. **One pending request per Chore.** Enforced three ways:
   - the Household lock
   - a check in `request_swap` that the Chore isn't in a pending request on either side
   - two partial unique indexes on `offered_chore_id` and `requested_chore_id` where `status = 'pending'`, as a backstop

   The race test proves it.
7. **Activity entries** store a readable `summary` written by the database (e.g. "Maya assigned Clean fridge to Priya") plus the structured data, so history reads correctly after renames. `reset_demo` clears the log, writes the sample history (timestamped a few minutes earlier) and then one "Demo reset" entry by the owner's Account.
8. **Limits and value lists.**
   - Text limits: Chore name 1–60 characters (trimmed), notes up to 200, swap note up to 200, display name 1–30.
   - `status` and `kind` are `text` with a check constraint listing the allowed values, not Postgres enums.
9. **Display name** of an Account lives in Supabase Auth user metadata (`display_name`), set at sign-up. There is no profiles table. Demo members have their own names. Spec 2 copies the person's name into their Member when they accept an Invite.

## Security

- **Reading:** a single SQL helper `can_see_household(h)` is true when the caller is a Member of `h` (their Account), or `h` is a Demo household they own. Every table has a select policy for `authenticated` built on it. `anon` reads nothing.
- **Writing:** no insert, update or delete policies. Those privileges are revoked from `anon` and `authenticated` on every table.
- **Functions:**
  - Every `public` function is `SECURITY DEFINER` with `set search_path = ''` and schema-qualified names. Pure helpers in the `private` schema may run as the caller, but they also fix `search_path` and nobody can execute them.
  - `EXECUTE` is revoked from `public` and `anon` and granted to `authenticated` only.
  - Internal helpers (seeding, the lock, the summary writer) aren't executable by users.
- **Realtime:** `chores`, `swap_requests`, `activity` and `members` are added to the `supabase_realtime` publication.

## Migrations

Plain SQL in `supabase/migrations/` (`<timestamp>_name.sql`), applied with `npm run db:push` after loading `.env.local` (`set -a; . ./.env.local; set +a`). They build everything from an empty project.

## Later decisions (17 Dec 2026)

**Chore functions (T4):**
- An edit that keeps a Chore's existing due date is allowed even if that date is outside This week and Next week. Only a new due date must be in range.
- An edit that changes nothing, or a repeated `set_done`, writes no log entry.
- Deleting an already deleted Chore raises `chore_deleted`.

**Swap functions (T5):**
- `cancel_reason` is one of these codes, and the app supplies the wording: `chore_edited` (`changed_fields` says what changed), `chore_completed`, `chore_deleted`, `sender_cancelled`.
- `request_swap(p_actor, p_offered_chore, p_requested_chore, p_note)` returns the request id. The recipient is the requested Chore's Assignee.
- `accept_swap(p_actor, p_request)` always returns a result, never an error, except `not_recipient`:
  - `{status: 'accepted', totals}`
  - `{status: 'stale', changed}`: nothing moves
  - `{status: 'already_accepted'}`: no second log entry
  - `{status: 'cancelled' | 'declined', reason}`: the earlier outcome stands
- `decline_swap(p_actor, p_request)`: recipient only. `cancel_swap(p_actor, p_request)`: sender only. On a request that's no longer pending, both do nothing.
- A stale Accept leaves the request pending. The recipient can still decline it.
- Cancelled requests keep `changed_fields` for completions and deletions as well as edits. A repeated Accept returns the totals again.
- The `swap_cancelled` log entry names who caused the cancellation ("Sam's swap was cancelled because Dev completed Wash towels: …"). The details are in the request's `changed_fields`.

**Restore (T10, stretch goal):**
- `restore_chore(p_actor, p_chore)`: any Member may restore. It clears `deleted_at`, putting the Chore back exactly as it was, even if its due date is now in a past week. Later edits follow the normal date rules.
- It writes a `chore_restored` log entry. It never brings back a request that the deletion cancelled. Restoring a Chore that isn't deleted does nothing.

## Spec 3 decisions (17 Dec 2026)

- **`members.demo_slot`** is text: one of `you`, `dev`, `priya` or `sam`, and empty for real Members. It must be set for every Member of a Demo household and empty everywhere else. Each slot appears at most once per Household (unique per Household where not null).
- Seeding and `reset_demo` find Demo members by slot, never by display name.
- The `you` Demo member's display name is the owner's `display_name` from user metadata (trimmed to 30 characters; "You" if missing).
- A migration fills `demo_slot` for existing demos: Maya → `you` (renamed to the owner's display name), then Dev, Priya and Sam.
- On-screen wording says "Households", never "homes" (glossary).

## Spec 2 decisions (17 Dec 2026)

- **`create_household(p_name)`** is the second exception to "acting Member only" (no Member exists yet). It creates a real Household (name 1–60, trimmed), makes the caller its only Member with `is_admin = true` and their display name (user metadata, trimmed to 30), writes `household_created` and returns the Household id.
- **`invites`**: `id`, `household_id`, `email` (lower-cased, trimmed), `token_hash` (SHA-256 of 32 random bytes, unique), `created_by` (Member), `created_at`, `expires_at` (7 days), `used_at`, `used_by` (Account), `cancelled_at`.
  - Only the Admin of the Household can read its Invites. Nobody can read `token_hash` (column privileges exclude it).
  - The raw token appears only in `create_invite`'s return value; the link is `/invite/<token>`.
- **`create_invite(p_actor, p_email)`**: Admin only, real Households only. A new Invite cancels any earlier pending Invite for the same email in that Household. Inviting an email that already belongs to a Member raises `already_member`. Returns the Invite id and the token.
- **`cancel_invite(p_actor, p_invite)`**: Admin only. Cancelling an Invite that is no longer pending does nothing.
- **`invite_preview(p_token)`**: callable by anyone, including signed-out visitors. Returns the status (`valid`, `used`, `cancelled`, `expired`, `unknown`), the Household name, the email and the inviter's name. Nothing for `unknown`.
- **`accept_invite(p_token)`**: under the Household lock, checks the Invite and that the signed-in Account's email matches. Errors: `invite_not_found`, `invite_used`, `invite_cancelled`, `invite_expired`, `wrong_email`. Adds the caller as a Member with their display name, marks the Invite used, writes `member_joined` and returns the Household id. If the caller is already a Member, it marks the Invite used and adds nothing.
- **Member colours**: four more palette colours (m5–m8) matched to the design. Real Members get them in joining order, starting again at m1 after the 8th. No limit on Members.
- **Activity kinds** added: `household_created`, `invite_created`, `invite_cancelled`, `member_joined`. Summaries may name the invited email ("Rahul invited sam@example.com"); tokens never appear.
- **Realtime**: `invites` is added to the publication.
- **Landing (not database)**: after sign-in, open the Household used last in this browser; otherwise the Demo household. `/` still redirects to the Households page.
- **Follow-ups (agreed after S2-T1):**
  - A person must have a name: if the Account has no display name, `create_household` and `accept_invite` raise `name_required`. There is no fallback.
  - The person who used an Invite can open it again: `accept_invite` returns the Household id and writes nothing. Anyone else gets `invite_used`.
  - A new Invite that replaces a pending one logs `invite_cancelled` for the old one, then `invite_created`.
  - Error codes: `not_admin` (not the Admin, or a Demo household), `invalid_email`, `invalid_name`, plus `not_allowed` for signed-out callers.
  - Summaries: "Rahul created Flat 5", "Rahul invited x@y", "Rahul cancelled the Invite for x@y", "Sam joined Flat 5".
  - `invite_preview` also returns `household_id`, but only when the signed-in Account is the Invite's `used_by` and is still a Member of that Household. Nobody else, and no signed-out visitor, gets it. The Invite page uses it to offer "Open <Household>" without calling `accept_invite` while it renders.

## Spec 4 decisions: equal membership (S4-T2, 19 Dec 2026)

Supersedes the Admin rules in "Spec 2 decisions" (ADR 0001). Migration `20261219171646_equal_membership.sql`.

- **No Admin.** `members.is_admin` stays on record for history but grants nothing and is no longer set; nothing reads it. `is_household_admin` and `private.act_as_admin` are dropped, and `not_admin` is no longer raised.
- **Active and former memberships**: `members.left_at` (null = active) and `members.left_reason` (`left` or `removed`), set together. Partial indexes cover active memberships by Account and by Household.
  - `can_see_household` and `can_act_as` count only active memberships, so a Former Member reads nothing of the Household (tables and Realtime) and can't act in it. Current Members still read Former Members' rows, so names stay in the Activity log.
  - Rejoining: `accept_invite` for an Account with a former membership reactivates that same Member (same id, colour, name and history), writes `member_rejoined` ("Priya rejoined Flat 5") and never creates a second Member.
- **Invites**: any active Member of a real Household creates them (`private.act_as_real_member`; a Demo household raises `not_allowed`). Row-level security shows an Invite only to its creator while they are an active Member; `cancel_invite` on anyone else's Invite raises `invite_not_found`. A new Invite replaces only the creator's own pending Invite for that email; other Members' Invites are untouched. When someone joins, other pending Invites for their email in that Household are cancelled (no log entry). The Households page counts the person's own pending Invites and active Members only.
- **Activity kinds** live in `public.activity_kinds` (foreign key from `activity.kind` and `notifications.kind`) instead of a check constraint. Add a kind with `insert into public.activity_kinds (kind) values ('…') on conflict do nothing;`.
- **Notifications**: `public.notifications` (`household_id`, recipient `account_id`, `kind`, `summary`, optional `activity_id` and `data`, `created_at`, `read_at`). Each Account reads only its own, whatever its membership; nobody writes directly. Written by `private.notify(household, account, kind, summary, activity, data)` and `private.notify_members(household, kind, summary, activity, except_member, data)` (every active Member with an Account). `mark_notifications_read(p_ids bigint[] default null)` marks the caller's (all when null). In Realtime. Joins and rejoins notify the other active Members.

## Spec 4 decisions: Cover requests (S4-T7, 19 Dec 2026)

Migration `20261219173606_cover_requests.sql`. Rules mirrored in `lib/rules/cover.ts`.

- **One table, two kinds.** A Cover request is a `swap_requests` row with `kind = 'cover'` (`'swap'` is the default for every earlier row). It has no requested Chore: `requested_chore_id` and `requested_snapshot` are null exactly when `kind = 'cover'` (check `swap_requests_kind_shape`). So both kinds share the one-pending-request rule (partial unique index on `offered_chore_id` plus the explicit check under the Household lock), `activity.request_id`, row-level security and the Realtime channel.
- **`request_cover(p_actor, p_chore, p_recipient, p_note)`**: only the Chore's Assignee (`not_assignee`), for unfinished work (`chore_done`), of another (`same_member`) active Member of the Household (`invalid_recipient`, also for Former Members), for a Chore in no pending request of either kind (`chore_in_pending_request`), note up to 200 (`invalid_note`). Overdue Chores are allowed. `request_swap` refuses a Chore in a pending Cover request the same way.
- **`accept_cover` / `decline_cover` / `cancel_cover(p_actor, p_request)`**: same shape and results as the Swap functions (`not_recipient`, `not_sender`; accept returns `accepted | stale | already_accepted | cancelled | declined`). Acceptance re-reads the Chore under the lock, changes only its Assignee and records `{sender, recipient}` Weekly totals. The Swap functions and the Cover functions each raise `request_not_found` for the other kind (`private.household_request_of`).
- **Automatic cancellation** (`private.after_chore_change`) applies to both kinds with the existing rules: deletion, completion or a change to name, due date or Effort cancels; Room, notes and undo don't. A Cover request logs `cover_cancelled` ("Rahul's cover request was cancelled because Sam edited Bins: Bins").
- **Activity kinds**: `cover_requested` ("Rahul asked Maya to cover Bins"), `cover_accepted` ("Maya accepted Rahul's cover request: Bins", changes `{assignee_id: {old, new}}`), `cover_declined`, `cover_cancelled`.
- **Notifications** (`private.notify_member`, Account-backed active Members only, `data = {request_id}`): the recipient on a new request and on the sender's withdrawal; the sender on acceptance and decline; on automatic cancellation, the sender and recipient except whoever made the change. Swap requests still write none.

## Spec 4 decisions: rename and votes (S4-T3, 19 Dec 2026)

Migration `20261219173743_rename_and_votes.sql`.

- **Rename**: `rename_household(p_actor, p_name)`: any current Member of a real Household (a Demo household raises `not_allowed`). Name 1–60, trimmed (`invalid_name`). The same name writes nothing. Logs `household_renamed` ("Maya renamed Old flat to New flat") and notifies the other Members.
- **One approval process**: `proposals` (`kind` `time_zone` | `removal` | `archive` | `restore`, `proposed_by`, `subject_id` + `reason` for removals, `time_zone` for zone changes, `voters`, `needed`, `status` `open` | `passed` | `rejected` | `expired` | `invalidated` | `withdrawn`, `created_at`, `expires_at` = +7 days, `resolved_at`) and `proposal_votes` (`proposal_id`, `member_id`, `vote` null = not voted). Current Members read both; nobody writes directly. Both are in Realtime.
  - The voter snapshot is taken when proposing: every current Member with an Account, minus a removal's subject. `needed` is fixed then: more than half for `time_zone` and `removal`, everyone for `archive`/`restore` (`private.votes_needed`, mirrored by `lib/rules/votes.ts`).
  - The proposer's yes is recorded at once, so a sole voter passes it immediately. One open proposal per kind (per subject for removals): `vote_already_open`.
  - `cast_vote(p_actor, p_proposal, p_yes)` → `{status}`. One vote each (`already_voted`); someone outside the snapshot gets `not_eligible`. A proposal that's already closed records nothing and returns `{status, closed: true}`. It passes when yes votes reach `needed`; it's rejected once the votes left can't reach it. Not voting never counts.
  - Expiry is recorded lazily under the Household lock by every vote function (`private.expire_proposals`) and by `close_expired_votes(p_actor)`, which the screen calls when it shows an open vote past its seven days.
  - Any membership change (a Member row inserted, or `left_at` changing) closes every open proposal in that Household as `invalidated` (trigger on `members`).
  - Applying rechecks: the yes votes still come from current Members, a removal's subject is still a current Member of a Household of three or more, the zone exists. Otherwise the proposal is closed as `invalidated`.
  - `withdraw_proposal(p_actor, p_proposal)`: proposer only (`not_proposer`); a closed one is left alone.
- **Time zone**: `propose_time_zone(p_actor, p_time_zone)` (`invalid_time_zone` if not in `pg_timezone_names`, `same_time_zone`). Passing sets `households.time_zone` (null = UTC fallback; S4-T5 owns first selection) and logs `time_zone_changed`.
- **Removal**: `propose_removal(p_actor, p_subject, p_reason)` (`invalid_subject` for yourself or a non-Member, `invalid_reason` for empty or over 200, `removal_needs_three` in a Household of two). Passing calls `private.end_membership(member, 'removed')` (S4-T4 replaces it with the full departure), logs `member_removed` and notifies the removed Account directly, with the reason.
- **Archive / restore**: kinds and thresholds only. S4-T4 adds the public proposing functions (via `private.open_proposal(actor, kind)`) and replaces `private.apply_archive_vote(proposal)`, which does nothing yet.
- **Activity kinds** added: `household_renamed`, `vote_proposed` (reason included for removals), `vote_passed`, `vote_rejected`, `vote_expired`, `vote_invalidated`, `vote_withdrawn`, `time_zone_changed`, `member_removed`. Outcome entries have no actor for expiry and membership changes, otherwise the deciding voter.
- **Notifications**: proposals notify every current Member except the proposer (the subject included); outcomes notify every current Member except the deciding voter, plus a removal's subject even once they've left. `data` = `{proposal_id}`.

## Spec 4 decisions: shared expenses (S4-T8, 19 Dec 2026)

Migrations `20261219173914_shared_expenses.sql`, `20261219174416_expense_member_fks_deferred.sql`.

- **Currency**: `public.currencies(code, symbol, minor_digits)` (readable by any signed-in Account; INR, USD, EUR, GBP, AUD, CAD, SGD, AED, JPY). `households.currency` defaults to INR. `set_household_currency(p_actor, p_currency)`: any current Member, until the first expense or pending proposal (`currency_locked`; `invalid_currency`). Logs `currency_set`. Mirrored in `lib/money#CURRENCIES`.
- **Amounts** are integer minor units (`bigint`). Totals are 1 … 10^11; Shares are ≥ 0 and sum to the total.
- **Tables**: `expenses` (payer, currency, `total_minor`, category, description 1–80, `spent_on`, `split` equal|exact, `version`, `reversed_at` + `reversal_reason`), `expense_shares` (member, `amount_minor`, `position` in joining order), `expense_revisions` (every version: `recorded`, `edited`, `reversed`, with reason and a snapshot), `expense_proposals` + `expense_consents` (changes held for a later joiner's consent). Categories: groceries, rent, utilities, household, food, transport, other.
- **Equal split**: participants in joining order (`members.created_at, colour, id`); everyone gets `total / n`, and the first `total % n` get one more minor unit (₹100 / 3 → 33.34, 33.33, 33.33). Same as `lib/rules#equalSplit`; the form previews it with `lib/money#sharePreview`.
- **Actions** (all take `p_actor`, the Payer acting as themselves or a Demo member):
  - `record_expense(p_actor, p_total, p_category, p_description, p_spent_on, p_today, p_split, p_participants, p_amounts default null)` → `{status: 'recorded', expense_id}` or `{status: 'awaiting_consent', proposal_id}`.
  - `edit_expense(p_actor, p_expense, p_version, …same fields…, p_today, p_reason)` → `{status: 'edited', version}`, `{status: 'unchanged'}` (no log) or `{status: 'awaiting_consent', proposal_id}`. Supersedes the expense's pending proposals.
  - `reverse_expense(p_actor, p_expense, p_version, p_reason)`: stays on record, counts for nothing. Can't be undone or edited afterwards.
  - `respond_expense_proposal(p_actor, p_proposal, p_accept)` → `{status: 'waiting' | 'applied' | 'declined' | 'stale' | 'superseded' | 'withdrawn'}`. Only a Member asked for consent; anyone else gets `proposal_not_found`.
  - `withdraw_expense_proposal(p_actor, p_proposal)`: the Payer; repeat does nothing.
  - Error codes: `invalid_amount`, `invalid_category`, `invalid_description`, `invalid_date` (after today or over 10 years back), `invalid_today`, `invalid_split`, `invalid_participant` (not a distinct current Member), `invalid_share`, `shares_mismatch`, `not_payer`, `expense_not_found`, `expense_reversed`, `stale_expense` (version moved on: never a silent overwrite), `reason_required` (1–200), `proposal_not_found`, `invalid_currency`, `currency_locked`. Readable text: `lib/money#expenseActionError`.
- **Historical visibility, no inherited liability**: current Members read every expense, revision, proposal and consent (`can_see_household`). A **later joiner** for an expense is a Member whose current membership began (`private.member_since`: `created_at`, or their latest `member_rejoined`) after the expense's date, or after it was recorded. Recording a backdated expense that includes one, or an edit that adds one or raises their Share, is held as an `expense_proposal` (the whole change, plus `base_version` for edits); each later joiner gets an `expense_consents` row and a notification. All agree → applied as the Payer (revision + Activity log); any decline → `declined`; the Payer changing the expense again (edit, new proposal, reversal) → `superseded`, so a changed proposal needs fresh consent. Applying rechecks under the lock: the expense's version, not reversed, Payer and participants still current; otherwise `stale` and nothing moves. Lowering a later joiner's Share needs no consent. Decided with Codex (gpt-6.3-astra).
- **Ledger**: view `public.ledger_entries` (`security_invoker`, so the reader's row-level security applies): one row per Share of a live expense that isn't the Payer's own: `source` 'expense', `source_id`, `debtor_id`, `creditor_id` (the Payer), `amount_minor`, `occurred_on`, `currency`, `disputed` (always false for now). Balances are netted pair by pair in `lib/rules#pairBalances` (with source items; disputed items kept apart) and `memberNets` (sums to zero).
- **Activity kinds**: `currency_set`, `expense_added`, `expense_edited` (summary carries the reason; `changes` has `{field: {old, new}}` for total, category, description, spent_on, split, shares), `expense_reversed`, `expense_proposed`, `expense_consent_given`, `expense_consent_declined`, `expense_proposal_withdrawn`. Notifications: `expense_proposed` to each later joiner, `expense_consent_declined` to the Payer.
- **Realtime**: `expenses`, `expense_proposals`, `expense_consents` are in the publication. The Money screen (`/h/<id>/money`) subscribes on its own channel, so finance changes don't re-fetch the board's screens (Activity log entries still do).
- Member foreign keys on the expense tables are `deferrable initially deferred`, so deleting a Household (e.g. a deleted Account's Demo household) cascades cleanly.

## Spec 4 decisions: repayments and Disputes (S4-T9, 19 Dec 2026)

Migration `20261219182125_repayments_and_disputes.sql`. Decided with Codex (gpt-6.3-astra) where the spec left room.

- **Tables**: `settlements` (a repayment: `payer_id` who paid it back, `recipient_id`, `currency`, `amount_minor` > 0, optional `note` ≤ 200, `status` pending|confirmed|rejected|cancelled, `reject_reason`, `resolved_at`, `last_reminded_at`) and `disputes` (`expense_id`, `member_id` the disputer, `reason` 1–200, `expense_version` when opened, the Payer's latest `response`, `status` open|resolved|withdrawn|voided). One open Dispute per (expense, Member) (`disputes_one_open`). Member foreign keys are deferrable, like the expense tables. Read by current Members (`can_see_household`); Former Members' narrow policies are S4-T10's.
- **Ledger**: `ledger_entries` gains a `source` 'settlement' arm: each confirmed Settlement, with `debtor_id` = recipient and `creditor_id` = payer (it flows the other way from the debt), `occurred_on` = the day it was recorded. An expense's rows are `disputed` while **any** Dispute on it is open (the whole expense, not only the disputer's Share): shown, but out of the actionable balance. This is deliberate (decided with Codex; kept after the Spec 4 review): a Dispute questions the expense itself (amount, date, split), so no part of it is suggested for repayment until it's settled. A confirmed Settlement counts once and is not spending (no expense, no Share).
- **Repayments** (all take `p_actor`):
  - `record_repayment(p_actor, p_recipient, p_amount, p_note default null)` → id. Pending until the recipient answers. Refused when the amount plus the payer's other pending repayments to that recipient exceeds their actionable (undisputed) net debt to them (`exceeds_balance`, `private.repayable`, mirrored by `lib/rules#repayable`), or when one of the same amount is already pending between the two (`duplicate_repayment`). Both are checked under the Household lock, so concurrent claims serialise and only one wins. Partial repayments are separate repayments. Recipient may be a Former Member (original counterparties are kept).
  - `confirm_repayment` / `reject_repayment(…, p_reason default null)`: the recipient only (`not_recipient`). Confirming is allowed even if the debt shrank since (e.g. the expense was corrected or reversed): the money was received, so the result shows as a credit.
  - `cancel_repayment`: the payer only (`not_payer`).
  - `remind_repayment`: the payer nudges the recipient, at most once a day (`reminded_recently`). Notification and Activity log only; the status never changes.
  - Confirm/reject/cancel/remind return `{status}`: the new one, or the final status if it is no longer pending (never an error). Other codes: `invalid_recipient`, `invalid_amount`, `invalid_note`, `repayment_not_found`.
- **Disputes**:
  - `open_dispute(p_actor, p_expense, p_reason)` → id: a participant with a positive Share who isn't the Payer (`not_participant`), on a live expense (`expense_reversed`, `expense_not_found`); `reason_required`, `already_disputed`.
  - `respond_dispute(p_actor, p_dispute, p_response)`: the expense's Payer (`not_payer`); replaces the earlier response; `response_required`, `dispute_closed`. The Payer can also correct the expense with `edit_expense`; the Dispute stays open either way.
  - `resolve_dispute` / `withdraw_dispute(p_actor, p_dispute)`: the disputer only (`not_disputer`) → `{status}`.
  - Reversing an expense **voids** its open Disputes (trigger `expenses_void_disputes`): kept on record, not counted as the disputer's resolution.
  - `dispute_not_found`. Readable text for every code: `lib/money#settlementActionError`.
- **Activity kinds**: `repayment_recorded`, `repayment_confirmed`, `repayment_rejected`, `repayment_cancelled`, `repayment_reminded`, `dispute_opened`, `dispute_responded`, `dispute_resolved`, `dispute_withdrawn` (snapshot carries `repayment_id` / `dispute_id`). Notifications (`private.notify_money`, any Member with an Account, Former Members included): recorded and reminded → recipient; confirmed and rejected → payer; opened, resolved and withdrawn → the expense's Payer; responded → the disputer.
- **Realtime**: `settlements` and `disputes` are in the publication; the Money screen's own channel listens to them.
- Not here: archive checks (S4-T4), Former Members' limited access (S4-T10), Demo reset clearing settlements and disputes (S4-T11; the household cascade already deletes them).

## Spec 4 decisions: Household time zone (S4-T5, 19 Dec 2026)

Refines decision 2 ("Today" from the browser) for real Households. Migration `20261219181805_household_time_zone.sql`.

- **`households.time_zone`** (text, IANA name; null = not chosen yet). While null, a real Household's calendar follows UTC and the app says so ("UTC time" beside the week, plus a prompt to choose one). Weeks are still Monday to Sunday on plain dates. Due dates are plain dates and never move when the zone is set or changed.
- **"Today" in a real Household** comes from the server: `private.household_today(h, at default now())` is the date at that instant in the Household's zone (UTC fallback). `add_chore` and `edit_chore` use it for the This week / Next week due-date range (`private.chore_today`); the browser's `p_today` is still required and must be within one day of it (`invalid_today`). `public.household_today(p_household, p_at default now())` exposes the same date to anyone who can see the Household (`not_allowed` otherwise); the app computes the same date in the browser (`lib/household/today.ts#householdToday`).
- **Demo households** are unchanged: `p_today` is the browser's date, checked against the server's `current_date` (`check_today`), so the sample week stays deterministic. Demo households never get a zone or the prompt.
- **New Households** start with the creator's browser zone: `create_household(p_name, p_time_zone)`. A zone Postgres doesn't know is dropped (the Household then prompts) rather than failing the creation. `create_household(p_name)` still exists and creates a Household without a zone.
- **First selection**: `set_household_time_zone(p_actor, p_time_zone)`: any active Member of a real Household, only while the zone is null. Codes `invalid_time_zone`, `time_zone_already_set` (later changes go through the time-zone vote, S4-T3), `not_allowed`. Logs `time_zone_set` ("Ada set the Household's time zone to Europe/Paris", `changes.time_zone` old → new).
- **Realtime**: `households` is in the publication; the frame re-renders when its row changes.

## Spec 4 decisions: leave, archive and restore (S4-T4, 19 Dec 2026)

Migration `20261219181248_leave_archive_restore.sql`.

- **Departure** is one Household transaction, `private.end_membership(member, reason)` → `{unassigned, cancelled, archived}`, used by `leave_household(p_actor)` (reason `left`; real Households only, otherwise `not_allowed`) and by a passed removal vote (`removed`). In order: pending Swap and Cover requests where the Member is sender or recipient are cancelled with `cancel_reason = 'member_left'` (logged as `swap_cancelled` / `cover_cancelled`, the other party notified); their unfinished, undeleted Chores become Unassigned (completed work keeps its Assignee); `left_at`/`left_reason` are set (reads, writes and Realtime end through `can_see_household` / `can_act_as`; open votes close by trigger); their outstanding Invites are cancelled; their pending expense consent proposals are `withdrawn`. Expenses, Shares and anything else in the ledger are untouched (ADR 0002). Rotations don't exist yet: S4-T6 must add "drop from Rotations" to `end_membership`.
- `leave_household` logs `member_left` ("Rahul left Flat"), notifies the other Members and the leaver's own Account ("You left Flat"); the latter closes the Household in the leaver's other open tabs (the live-updates channel refreshes the frame on `member_left` / `member_removed` / `household_archived` / `household_restored` notifications, and the frame then shows "This Household isn't available").
- **Former Members are never a new Assignee or recipient**: `private.household_member` now requires `left_at is null` (`invalid_assignee` from `add_chore`, `assign_chore`, `request_swap`); `request_cover` already refused them. The app keeps Former Members in the frame's Member list (`HouseholdMember.former`) for names in history and leaves them out of pickers and the workload (unless they have Chores in the week).
- **Archive state**: `households.archived_at` (null = active) and `households.restorer_id` (the last Member, when their departure archived it). Archiving (`private.archive_household`) cancels every pending request (`cancel_reason = 'household_archived'`), cancels every pending Invite, closes other open votes as `invalidated`, withdraws pending expense consent proposals, and logs `household_archived`. Restoring (`private.unarchive_household`) clears both columns and logs `household_restored`.
- **Archive and restore votes**: `propose_archive(p_actor)` (`already_archived`) and `propose_restore(p_actor)` (`not_archived`) open an `archive` / `restore` proposal through `private.open_proposal`: everyone must vote yes; a sole Member passes it at once. `private.apply_archive_vote` applies a passed one.
- **Paused while archived** (error `household_archived`), by triggers so every present and future writing function is covered: any insert or update of `chores` (scheduled generation included, so S4-T6 should skip archived Households rather than hit the error), new `swap_requests`, new `invites`, new `expenses` and expense edits (a reversal, `reversed_at` set, stays allowed), new `expense_proposals`, any proposal other than `restore`, and changes to a Household's `name`, `time_zone` or `currency`. Departure steps bypass it with the transaction-local setting `chore_swap.archive_bypass`. Settlements and Disputes (S4-T9) are deliberately not paused.
- **Last departure**: when nobody is left, the Household archives with `restorer_id` = that Member (if it was already archived, only `restorer_id` is set). `restorable_households()` lists the caller's restorable Households (id, name, archived_at); `restore_household(p_household)` lets only that Account restore it while nobody else is a Member, reactivating the same Member row (`not_allowed` otherwise). The right is used up on restore.
- **Rejoin**: unchanged from S4-T2 (`accept_invite` reactivates the same Member). Archived Households have no valid Invites, so the only way back into one is the restorer's right or a restore vote.
- **Activity kinds** added: `member_left`, `household_archived`, `household_restored`. Cancel reasons added: `member_left`, `household_archived` (`lib/requests/changes.ts#cancelReasonText`).
- `households` is in the Realtime publication (added if missing).

## Spec 4 decisions: weekly Schedules (S4-T6, 19 Dec 2026)

Migration `20261219184403_weekly_schedules.sql`. Decided with Codex (gpt-6.3-astra) where the spec left room.

- **Tables**: `schedules` (the Chore fields `name`, `room`, `notes`, `effort`; `starts_on`, whose weekday is the Schedule's; `generate_from`; `is_general`; `next_position`; `created_by`; `stopped_at`/`stopped_by`), `schedule_rotations` (`schedule_id`, `member_id`, `position`: grows only, never reused, so a joiner goes after every position held or last used) and `unavailability` (`member_id`, inclusive `starts_on`–`ends_on`, at most a year). Read by current Members (`can_see_household`); all three are in the Realtime publication and the board's live channel.
- **Occurrences** are ordinary Chores with `chores.schedule_id` and `chores.occurrence_on` (the original date; `due_date` may be edited later). The unique index `chores_one_per_occurrence (schedule_id, occurrence_on)` holds for deleted Chores too, so an edited or deleted occurrence is never recreated.
- **Generation is on demand** (no pg_cron): `generate_schedule_chores(p_household, p_today)` → `{created, more}`. Any current Member (or a Demo owner) may call it; the board and the Schedules screen call it on every load, and `create_schedule` runs it at once. There is deliberately no scheduler (pg_cron): missed runs are caught up on the next visit, within the window. "Today" is `private.chore_today` (the Household's date; the browser's in a Demo). It creates every due occurrence from the Monday of This week to the Sunday of Next week, never before `starts_on` or `generate_from`, nor on or before a date the Schedule already has a Chore for, oldest first, at most 50 a call (call again while `more`). It checks for due work before taking the Household lock, then generates under it, so concurrent calls and retries create each occurrence once. A missed day is created late, within the window.
- **Turns** (`private.rotation_pick`, mirrored by `lib/rules#rotationTurns`): start at the first current Member at or after `next_position` (wrapping round), skip those unavailable on the date, and set `next_position` to the chosen Member's position + 1. Nobody available (or an empty Rotation): the Chore is Unassigned and the turn stays. The turn moves only when a Chore is created; completion, swaps, cover, edits and deletion never rewrite it. Unavailability affects only Chores created afterwards.
- **Rotation membership**: `create_schedule(p_actor, p_today, p_name, p_starts_on, p_effort, p_room, p_notes, p_members default null)`. `p_members` null = everyone, a general Rotation (`is_general`); otherwise those current Members. Either way positions follow join order (`members.created_at, colour, id`, as the app lists Members). Trigger `members_rotations` appends anyone who joins or rejoins to every running general Rotation and drops a Member who leaves or is removed from every Rotation, inside the same transaction as `private.end_membership` (so S4-T4's function is unchanged).
- **Other functions** (all take `p_actor`, any current Member): `stop_schedule(p_actor, p_schedule)` (no-op if stopped; Chores stay), `add_unavailability(p_actor, p_today, p_starts_on, p_ends_on)` → id, for the acting Member only, ending today or later, and `remove_unavailability(p_actor, p_unavailability)`, own ranges only. Schedules can't be edited: stop one and set up another. Start date today to a year ahead.
- **Codes**: `invalid_start_date`, `invalid_rotation`, `invalid_dates`, `schedule_not_found`, `unavailability_not_found`, plus the Chore field codes and `invalid_assignee`. Readable text: `lib/schedules#scheduleActionError`.
- **Archive**: `generate_schedules` does nothing while archived, `schedules_paused_when_archived` refuses new Schedules, and restoring a Household (trigger `households_schedules_resume`) moves each running Schedule's `generate_from` to the Household's date then. Nothing is generated for the archived period and no turn is used for it.
- **Activity kinds**: `schedule_created`, `schedule_stopped`, `unavailability_added`, `unavailability_removed`, and `chore_scheduled` for each generated Chore (no actor; "Weekly schedule added Bins for Mon 21 Dec, Ada's turn").
- Not here: Demo fixtures and `reset_demo` clearing Schedules and unavailable dates (S4-T11).

## Spec 4 decisions: Former Member settlements (S4-T10, 20 Dec 2026)

Migration `20261219184449_former_member_settlements.sql` (needs S4-T4's `20261219181248_leave_archive_restore.sql` first). ADR 0002. Decided with Codex (gpt-6.3-astra) where the spec left room.

- **Departure keeps everything financial**: `end_membership` never touches expenses, Shares, repayments or Disputes (only pending expense consent proposals are withdrawn). Counterparties stay the original ones; nothing is forgiven, moved or simplified.
- **Open pair** (`private.pair_open(household, a, b)`): a and b's actionable (undisputed) net isn't zero, an item between them is disputed, a repayment between them is pending, or a Dispute by one of the other's expense is open. A Former Member's limited access is exactly their open pairs and ends when the last one closes. Rejoining (same Member, `accept_invite` or restore) brings back ordinary reads through `can_see_household`.
- **Narrow reads** (extra permissive select policies; `can_see_household` is unchanged, so no general membership): `expenses_former_select`, `expense_shares_former_select`, `settlements_former_select`, `disputes_former_select`, through `public.former_member(h)` (the caller's own Former Member, null for current Members) and `former_sees_share` / `former_sees_expense` / `former_sees_pair` / `former_sees_dispute`. They see the expenses that make debt between them and an open counterparty, only the Share rows that are that debt (their own Share of the counterparty's expense, the counterparty's Share of theirs; never third parties'), pending and confirmed repayments between the two (not rejected or cancelled ones), and Disputes they are a party to (disputer or the expense's Payer). A third party's Dispute shows only as the item being disputed: `ledger_entries.disputed` now comes from `public.expense_disputed(expense)` (security definer), same rows and columns otherwise. No Household, Member, Chore, Activity, revision or proposal rows; Realtime applies the same policies, so live updates carry nothing else.
- **Frame RPCs** (not RLS, so `households`/`members` Realtime leaks nothing): `former_households()` → `(id, name, currency, member_id, archived)` where the caller has open items; `former_household(p_household)` → `{id, name, currency, archived, member, counterparties: [{id, display_name, colour, former}]}` (open counterparties only), `not_allowed` once nothing is open.
- **Acting**: `private.act_as_party(p_actor)` = `act_as` for current Members, or the caller's own Former Member (same Household lock). Used only by `record_repayment`, `confirm_repayment`, `reject_repayment`, `cancel_repayment`, `remind_repayment`, `respond_dispute`, `resolve_dispute` / `withdraw_dispute` (redefined, bodies otherwise unchanged) and `reverse_expense` / `reduce_expense`. Everything else keeps `act_as`, so a Former Member can't record or edit expenses, open a Dispute (not in ADR 0002's list), or touch Chores. Confirming stays as S4-T9 has it (allowed even if the debt shrank: the money was received).
- **No increased liability**: `build_shares` already refuses Former Members as participants, so nobody can add them or raise their Share. A departed Payer may `reverse_expense` only when every participant owing part of it is still open with them (else `not_allowed`: a reversal mustn't reopen a settled pair), and `reduce_expense(p_actor, p_expense, p_version, p_participants, p_amounts, p_reason)` → `{status: 'reduced', version}` | `{status: 'unchanged'}`: same participants, own Share unchanged, others never higher and lower only for open counterparties (`not_a_reduction`), total = new sum, split becomes exact; `invalid_share`, `invalid_amount` (all zero: reverse instead), `reason_required`, `stale_expense`, `not_allowed` for current Payers (they use `edit_expense`). It bypasses the archive pause for its own write, and notifies each Member whose Share went down (`expense_edited`). TS mirror: `lib/rules#reductionPreview`.
- **App**: `/settle/<householdId>` (signed-in only, outside the Household frame): Balances, Repayments and "What it's made of" (expenses with Disputes; "Lower Shares" and "Reverse" on their own) from `loadMoney(client, id, {currency})`, live on its own channel (expenses, settlements, disputes, plus the Account's notifications, since a closing change is no longer readable). Listed under "Still to settle" on the Households page.

## Spec 4 decisions: Demo practice (S4-T11, 20 Dec 2026)

Migration `20261219231026_demo_practice.sql`. Story 31: the Demo household lets its owner practise recurring work, cover and expenses.

- **Fixtures** (`private.seed_demo`, still by slot, in the deterministic Demo week from `private.demo_week_start`):
  - Weekly Schedule "Take out recycling" every Monday, created by Priya, general Rotation in join order (you → Dev → Priya → Sam), `starts_on` two Mondays before the Demo week and `generate_from` the Demo week's Monday. The existing sample Take out recycling (Priya, Monday, done) is its occurrence, so the Demo week's Weekly totals are unchanged (you 7, Dev 7, Priya 5, Sam 6, Unassigned 3); `next_position` = Sam. Seeding then runs `private.generate_schedules`, so when the Demo week is This week (Mon–Thu) Next week's occurrence (Sam's turn) exists straight away and the board's on-demand generation has nothing to do.
  - Pending Cover request: Dev asked Priya to cover Wipe counters. It leaves your incoming requests (one swap from Priya) and Dev's (one swap from Sam) as the Guided tour expects; the tour ignores cover requests.
  - INR finance through `private.apply_expense` / `private.build_shares` (same rows, revisions and summaries as `record_expense`): Groceries for the week ₹2,400 (Priya, everyone), Internet bill ₹1,000 (you, everyone), Cleaning supplies ₹350 (Sam; you, Dev, Sam → 116.67 / 116.67 / 116.66). Dev's ₹600 repayment to Priya is confirmed (a Settlement); Sam's ₹133.33 repayment to you (note "UPI") is pending, exactly his net debt to you. Expense dates are within the last two days but never before the Demo members joined, so editing them never asks for later-joiner consent.
  - Activity entries are written then backdated (`private.demo_backdate`) to 40–20 minutes ago, before the swap history; the cover request is 1 minute ago and a generated occurrence 30 seconds ago, so ids follow times.
- **`reset_demo`** additionally deletes notifications, Disputes, Settlements, expense proposals, expenses (Shares, revisions, consents cascade), Schedules (Rotations cascade) and unavailability, resets the currency to INR, then seeds again: a reset Demo matches a new one. Codex (gpt-6.3-astra) agreed: reset wipes all Demo finance and restores the finance fixtures.
- No unavailability fixture (keeps the Rotation story simple); practised unavailability is cleared by reset.

## Spec 4 decisions: review fixes (20 Dec 2026)

Migrations `20261219233318_spec4_review_fixes.sql` and `20261219234746_time_zone_vote_archived_first.sql` (an archived Household answers `household_archived` before `time_zone_not_set`), after the Spec 4 review (Codex and the Standards and Spec reviews). Tests: `tests/db/spec4-review.integration.test.ts`.

- **Consent and departure**: a trigger on `members.left_at` marks every pending expense proposal that includes the leaver as a participant `stale` (the Payer's own are still `withdrawn` by `end_membership`). Rejoining never revives one, so nobody inherits a debt they didn't agree to after coming back.
- **Corrections keep Former Members' Shares**: `edit_expense` uses `private.build_shares(..., p_expense)`: a Former Member who already has a Share in that expense may stay, at the same Share or lower; raising it is `former_share_raised`, adding a Former Member anew stays `invalid_participant`. New expenses take current Members only. `respond_expense_proposal` treats such a kept Share as fine. Nothing is forgiven or reassigned automatically.
- **Currency race**: `record_expense(..., p_currency, p_amounts default null)` takes the currency the form showed and raises `currency_changed` if the Household's differs under the lock (the old 9-argument version is dropped).
- **Dispute status**: `public.expense_disputed(expense)` answers only for an expense the caller can read (a current Member, or a Former Member's open item; false otherwise). The database's own balance maths (`private.pair_open`, `private.repayable`) reads `private.ledger_entries` (no row-level security, `private.expense_disputed`), which avoids recursion through the Former Member policies. `public.ledger_entries` keeps its columns.
- **Realtime DELETE events**: Realtime sends a DELETE's old primary key to every subscriber of the table, without row-level security or filters. `schedule_rotations` (key: Schedule and Member) was the one published table deleted from in normal use, so it left the publication; the Schedules screen refreshes from `schedules` and `members` changes, which accompany every Rotation change. Other published tables are either never deleted from in normal use or have opaque uuid/bigint keys (Demo resets and Household deletion only).
- **Former Members**: `reduce_expense` takes only the Shares being lowered (sparse); the others keep theirs, including ones the departed Payer can no longer read. A departed Payer can `reverse_expense` only while someone else still owes part of it and every such participant is open with them (a self-only or settled expense is `not_allowed`). An open Dispute keeps its expense readable to the disputer and the Payer even after a correction removed the disputer's Share (`former_sees_expense`). `public.money_signals(account_id, household_id, signalled_at)` (RLS: own rows; surrogate key) is touched by triggers whenever an expense, Share, Dispute or repayment involving a Former Member changes; `/settle/<id>` listens to it, so a change that makes their items unreadable (a reversal, a third party's Dispute) still refreshes the view.
- **Restoring a Chore** whose unfinished assignment belonged to a Member who left while it was deleted brings it back Unassigned.
- **Time zone**: the first zone is chosen with `set_household_time_zone` (the Household screen uses it too while none is set); `propose_time_zone` raises `time_zone_not_set` until then, so no vote can overwrite a first choice.
- **Restoration**: `restore_household` checks the requested Household directly (archived, its restorer is the caller's Member, nobody active), not a capped listing; `restorable_households()` lists them all.
- **App**: the ledger is read in full, page by page (`lib/money/pages.ts#readAllPages`); the Money screen lists the latest 100 expenses with "Show older expenses", always including expenses with an open Dispute; open votes are read separately from the 20 most recent closed ones; Archived Households hide Add expense, corrections and the currency picker (reversals, repayments and Disputes stay); "Record repayment" sits beside the balance it pays; live updates recheck that the Household is still readable after reconnecting, on focus and when back online, and re-render the frame (which shows it's gone) if not.

## Spec 5 decisions: Household Pro entitlement (S5-T1, 20 Dec 2026)

Migration `20261220003121_household_pro_entitlement.sql`. Pro belongs to the Household; current membership decides who uses it.

- **`household_entitlements`**: one row per real Household with Pro (`household_id` primary key, `product` = `household_pro`, `source` = `purchase` or `test_fixture`, `purchase_id` for the checkout ticket to link, `granted_at`). Users can't write it; row-level security lets current Members read it. There is no revocation: no refunds, and expense corrections or Settlements never touch it. It survives the Payer leaving, archive, restore and a later currency change. In the Realtime publication (deletes happen only in tests, so the key leak described under "review fixes" doesn't arise in use).
- **Demo households** never hold a row (trigger, `demo_household`), and `households.is_demo` can no longer change (`demo_fixed`). They still count as Pro for feature access so the Demo can explore every Pro feature; the Demo's simulated checkout keeps its own state (S5-T11).
- **Gates** (agreed with Codex): `private.household_has_pro(h)` is effective access (an entitlement, or a Demo). Paid writes call `private.act_as_pro(p_actor)` instead of `private.act_as`: the usual acting check and lock, then `household_archived`, then `pro_required`. Paid reads call `private.require_pro_reader(h)`: `not_allowed` unless `can_see_household`, then `pro_required`; an archived Household's history stays readable. Former Members fail both because `can_act_as` and `can_see_household` count active memberships only.
- **Checkout eligibility**: `private.pro_checkout_status(h)` returns the first match of `demo`, `archived`, `already_pro`, `not_inr`, `available`. Only `available` may start checkout; currency is never converted or changed for it.
- **Public**: `household_pro_status(p_household)` → `{pro, granted_at, checkout}` (`not_allowed` for anyone who can't see the Household); `check_pro_access(p_actor)` → `{household_id}` with `act_as_pro`'s checks and errors but no lock, for server code (`lib/pro/server.ts#requireHouseholdPro`).
- **Error code**: `pro_required`.
- **Test fixture**: `tests/helpers/pro.ts` (`grantPro`, `revokePro`) writes and removes `test_fixture` rows with the secret key. The app has no equivalent.
- **App**: the frame loads the status (`HouseholdSummary.pro`, display only). `/h/<id>/pro` shows Free beside Pro, ₹300 once, the terms and why checkout can or can't start. Dismissible upgrade prompts on the Schedules and Money screens, remembered per Account, Household and prompt in the browser.

## Spec 5 decisions: simplified repayments (S5-T8, 20 Dec 2026)

Migration `20261220005630_simplified_repayments.sql`. A Household Pro feature (story 19). Decisions agreed with Codex (gpt-6.3-astra).

- **What can be netted**: `private.simplifiable_pairs(h)` nets each pair from `private.ledger_entries`: the actionable (undisputed) amount, the gross disputed amount, and why the pair is left out: `former_member` if either has left, else `pending` if a repayment (a leg included) waits for confirmation between them in either direction. A disputed expense leaves only its own amount out; the pair's other debts still count. Pending expense-consent proposals aren't obligations yet, so they don't matter.
- **Paid read**: `repayment_simplification(p_household)` → `{debts: [{debtor_id, creditor_id, amount}], left_out: [{debtor_id, creditor_id, amount, disputed, reason}]}` behind `private.require_pro_reader` (archived Households may read). The app works the suggestions out from it (`lib/rules/simplify.ts#simplifyDebts`): the shortest chains of debts from whoever owes most overall to someone owed overall, merged by endpoints, deterministic by joining order. Debts that only go round in a circle stay as ordinary repayments. A suggestion changes nothing, and it is worked out again on every Money refresh.
- **Recording** (`record_simplified_repayment(p_actor, p_recipient, p_amount, p_legs)`, paid write: `private.act_as_pro`): the payer says they paid someone they didn't owe directly. `p_legs` is the debts it settles: `[{debtor_id, creditor_id, amount}]`. The database checks the legs again under the Household lock. There must be at least two, with one per pair, carrying exactly `p_amount` from the payer to the recipient and with no circle among them, or it raises `invalid_legs`. Each leg must still be on a pair that can be netted and owe at least that much, and `p_amount` can't exceed what the payer owes overall or what the recipient is owed overall among the eligible debts, or it raises `suggestion_changed`. It writes one `simplified_repayments` row plus one ordinary pending `settlements` row per leg (`settlements.simplified_id`). Since the legs are pending repayments, the existing `repayable` and duplicate checks refuse a second repayment against the same amounts, and the pairs drop out of further suggestions.
- **Answering**: only the recipient confirms or rejects (`confirm_simplified_repayment`, `reject_simplified_repayment`), and only the payer withdraws (`cancel_simplified_repayment`). Each returns `{status}` and is idempotent. The parent and every leg change together (`private.resolve_simplified`), so a confirmation makes every leg a Settlement once: both original debts clear and no A→C row is added. A leg can't be confirmed, rejected, withdrawn or reminded alone: the trigger `settlements_leg_guard` raises `part_of_simplified_repayment` unless `chore_swap.simplified_legs` is on. These are settlement actions, like repayments: they aren't paid, and they work when archived and for a Former Member party (`private.act_as_party`).
- **Intermediaries aren't asked** (Codex, option a): B's net doesn't change, C confirms the money arrived, and B is notified with an audit trail. Remaining risk: B paid C without recording it.
- **Eligibility applies when recording.** If an expense changes before confirmation, confirming is still allowed, as with plain repayments: the money arrived, so a pair may show a credit.
- **Records**: `simplified_repayments` (payer, recipient, currency, amount, status, reject reason). Row-level security lets current Members read it, and a Former Member who can see one of its legs. It is in the Realtime publication. When its last leg is deleted it goes too (`settlements_simplified_orphaned`), so `reset_demo` needed no change. Activity kinds: `simplified_repayment_recorded`, `_confirmed`, `_rejected`, `_cancelled`. Everyone in the legs is notified.
- **Error codes**: `invalid_legs`, `suggestion_changed`, `part_of_simplified_repayment` (plus `pro_required`, `household_archived`, `invalid_recipient`, `invalid_amount`, `repayment_not_found`, `not_recipient`, `not_payer`).
- **App**: Money screen section "Simpler repayments" (Pro only; explanation, suggestions with their original debts, what's left out and why, "Record that I paid"), and recorded ones with Confirm received / Not received / Withdraw. Legs are left out of the plain Repayments list and labelled in the balance details.

## Spec 5 decisions: weekly goal (S5-T9, 20 Dec 2026)

Migration `20261220005644_weekly_goal.sql`. Codex (gpt-6.3-astra) agreed the model: explicit weekly opt-in, celebrations for the current week only, one immutable celebration record per Household and week.

- **`household_goals`**: one row per Household and week (`week_start` is a Monday; unique with the Household; opaque `id` key for Realtime). `target_percent` 1–100 (default 100), optional `reward` (≤ 80 characters, trimmed, no currency symbols ₹ $ € £ ¥), `active`, `set_by`, `celebrated_at`. Opting in is weekly: the app offers the latest earlier goal as the default (`lib/goal#goalDraft`). Goals can be set for This week or Next week only (`invalid_week`). In the Realtime publication.
- **Progress** is computed on read, never stored: completed Effort over all non-deleted Effort due that week, Unassigned chores included (`private.goal_progress`, mirrored by `lib/rules/goal.ts#goalProgress`). Reached means `done × 100 ≥ target × total` (integers); the shown percent is rounded down; zero planned Effort is an empty state and never reached. Weekly totals are untouched.
- **Pro**: the basic goal (100%, no reward) is free. A custom target or a reward needs Household Pro: `set_weekly_goal` raises `pro_required` (database), and the app's Server Action `lib/goal/actions.ts#saveWeeklyGoal` checks `requireHouseholdPro` first (server). Without Pro a stored custom goal counts as the basic goal (`private.goal_target`, `lib/rules#effectiveGoal`). Archived Households refuse goal writes (`household_archived`).
- **Celebration**: `private.try_celebrate(h, week)` sets `celebrated_at` once, writes the actorless `goal_reached` Activity entry and returns true only for that call. It runs from `set_weekly_goal` (this week) and `record_goal_reached(p_actor, p_today)`, which any Member's board calls when it sees this week's active goal reached; both hold the Household lock. Only the Household's current week (`private.chore_today`: the Household's date, or the browser's in a Demo) can be celebrated. Undo never clears `celebrated_at`, so redo, turning the goal off and on, or changing the target never celebrate twice. An archived Household records nothing.
- **Per Member**: `goal_celebrations_seen` (goal, Member; `mark_celebration_seen`) shows the moment once per Member on any device; `celebration_preferences` (`set_celebration_preferences`: `show_celebrations`, `reduce_motion`) is the personal opt-out and reduced motion. The device's `prefers-reduced-motion` is always honoured too: reduced motion shows a still celebration rather than none (`lib/rules#celebrationMoment`). Neither table is published.
- **Read**: `weekly_goal_progress(p_household, p_week_start)` → `{done, total, percent, reached, target_percent, active}` (`not_allowed` for anyone who can't see the Household).
- **Demo**: Demo households are Pro, so they can try a custom target and reward. Reset demo clears their goals through a trigger on the `demo_reset` Activity entry (`reset_demo` itself is unchanged).
- **Activity kinds**: `goal_set`, `goal_stopped`, `goal_reached`. Error codes: `invalid_week`, `invalid_goal_target`, `invalid_reward`, `goal_not_found`.

## Spec 5 decisions: spending reports (S5-T7, 20 Dec 2026)

Migration `20261220010036_spending_reports.sql`. Paid reads (`private.require_pro_reader`): current Members of a Pro or Demo Household; archived Households can still read; Former Members and other Households get `not_allowed`. Design agreed with Codex (gpt-6.3-astra).

- **Spending** is every expense that isn't reversed, as last corrected (amount, category, Shares and date as they stand now; an edit that moves the date moves the expense between months). Dated by `expenses.spent_on`, the Household-local expense date. Reversed expenses and repayments (settlements) are never spending. The Pro upgrade's expense is an ordinary Shared expense (one per order, `expenses.pro_order_id` unique), so it counts once with no special case.
- **Disputed** expenses (an open Dispute) count in every total, and every total carries its disputed part apart. Records and the CSV say whether each was disputed and whether it was corrected (`version > 1`).
- **Member summary**: paid = totals of the expenses they paid; allocated = their Shares; each with its disputed part. Former Members stay in it.
- **Filters**: first days of months `p_from`..`p_to` (inclusive, at most 24 months), optional category, optional Member (whole expenses they paid or have a Share in). Anything else raises `invalid_report_filter`. Grouped by currency throughout.
- **`spending_report(p_household, p_from, p_to, p_category, p_member)`** → `{months, categories, members, totals}` in minor units. **`spending_records(..., p_after_spent_on, p_after_created_at, p_after_id, p_limit)`** → `{rows, next}`: the expenses behind a total in a stable order (spent_on, created_at, id), keyset pages of 1–500 (index `expenses_report_idx`).
- **CSV** (`GET /h/<id>/money/reports/csv?from=YYYY-MM&to=YYYY-MM[&category][&member]`, `lib/money/report-data.ts#exportSpendingCsv`): checks Pro on the server, then reads `spending_records` 500 at a time. One row per expense: Date, Month, Category, Description, Paid by, Amount (major units, the currency's decimals), Currency, Shares, Disputed, Corrected, Expense ID. RFC 4180 quoting, CRLF, UTF-8 BOM. Text that a spreadsheet could run (starting with a tab, CR or LF, or = + - @ or their full-width forms after spaces) gets a leading apostrophe. At most 10,000 rows, refused up front (422) rather than cut off. Pages are separate reads, so the export compares the monthly totals before and after with its own rows and starts again (up to 3 times) if an expense changed meanwhile.
