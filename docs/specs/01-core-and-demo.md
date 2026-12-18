# Spec 1: Chore Swap core and demo

Status: done, merged in #13 (17 Dec 2026). Every decision below was settled with the product owner in review sessions on 17 Dec 2026, including a second pass after an independent review (Codex, gpt-6.3-astra), unless it is marked _Assumption_.
Sources: the build handoff brief, the Design canvas "Chore Swap" (version 1797498813-c441), and those review sessions.
Vocabulary follows `GLOSSARY.md`.
**Changed by spec 3 (`03-first-run.md`):** the first Demo member carries the owner's name instead of Maya, the sample request history adds Priya's request to you, and a guided tour and the Households page are added.
Part of a pair: this spec is the core and the demo. **Spec 2 (`02-households-and-invites.md`)** adds real Households, the Admin and Invites on top of it, and needs nothing in this spec to change.
Time budget: **12 working hours** for both specs, one build. This spec takes about 10 of them.

## Problem Statement

People who share a home split chores unevenly, and plans change during the week. When someone can't do their chore, they ask in a group chat. Nobody can see whether the trade is fair, agreements are forgotten or remembered differently, and the record of who does what drifts away from reality. Nobody can see each Member's load for the week at a glance, so the same people quietly carry more. When something is changed or deleted, nobody knows who did it.

A Member who wants to hand off a Chore needs to:
- offer a fair trade
- get the other Member's clear yes or no
- have the shared plan change only once both have agreed

Everyone needs a trustworthy record of who changed what.

## Solution

Chore Swap is a responsive web app for phones and desktop, with real sign-in and a shared database.

- **Accounts:** each person has exactly one Account (email and password) and sets their own password.
- **Board:** everyone in a Household sees the same board of Chores for the Monday to Sunday week, along with each Member's Weekly total of Effort.
- **Chores:** Members add, edit, assign, complete and delete Chores.
- **Swaps:** a Member proposes a Swap request: one of their unfinished Chores for another Member's unfinished Chore in the same week. Before sending, they see a before/after preview of both Weekly totals. Nothing moves until the recipient accepts. Acceptance changes both Assignees together, or nothing at all. If either Chore's terms changed while the request was waiting, the request is cancelled straight away and the reason is shown.
- **Activity log:** the database writes every change to the log. Members can read it but can't change it, so the Household always knows who did what, including who deleted something.
- **Demo:** every Account gets its own private Demo household at sign-up, with four Demo members (Maya, Dev, Priya, Sam) who have no logins, plus sample data. The owner uses a "Viewing as" switcher to act as any of them, and Reset demo restores the sample data. Switching exists only in a Demo household.

In this spec, the only Households are Demo households. Everything is built Household-scoped, so spec 2 can add real Households without changing it.

## User Stories

### Accounts
1. As a visitor, I want to sign up with my email, a display name and a password, so that I have one Account for every Household I'm in.
2. As a person, I want to be the only one who can ever set my password, so that nobody else can sign in as me.
3. As a person, I want to stay signed in across visits and be able to sign out, so that the app is convenient and safe on a shared device.
4. As a person, I want a clear error when my email or password is wrong, with what I typed kept, so that I can retry quickly.
5. As a signed-out visitor, I want every Household page to send me to sign-in, so that no Household data is visible without an Account.
6. As a person, I want to see which Household I'm in and, in a Demo household, which Demo member I'm viewing as, at all times, so that I never act in the wrong place or as the wrong person.

### Board and workload
7. As a Member, I want the app to open on the board after sign-in, so that I see what matters immediately.
8. As a Member on a phone, I want Chores grouped by day, so that I can see what's due when.
9. As a Member on desktop, I want the design's wider layout, with a workload panel comparing everyone, so that I can judge fairness at a glance.
10. As a Member, I want a Mine/Everyone toggle and To do/Done filters, so that I can focus on what's left.
11. As a Member, I want to see each Member's Weekly total, split into done and to do, so that I can see both load and progress.
12. As a Member, I want completing a Chore to change only the done/to-do split and not the total, so that totals measure load and not speed.
13. As a Member, I want totals shown neutrally, without rankings or shaming, so that the app doesn't create friction.
14. As a Member, I want Unassigned chores in their own group, with their Effort counted separately, so that I can see work nobody has taken.
15. As a Member, I want Chores in a pending Swap request to show "Swap pending", with a link to the request, so that I don't plan around a Chore that may move.
16. As a recipient, I want Chores waiting for my answer to show "Needs your reply", so that I notice them on the board.
17. As a Member, I want overdue unfinished Chores marked clearly, without relying on colour alone, so that late work is visible.
18. As a Member, I want the board to update on its own when another Member makes a change, so that I never act on stale information.
19. As a Member, I want to switch between This week and Next week, so that I can plan ahead and the demo works late in the week.
20. As a Member, I want helpful empty states (nothing scheduled, no Chores for me, no matches for my filters, all done), so that an empty screen never looks broken.

### Chore management
21. As a Member, I want to add a Chore with a name, due date (in This week or Next week), Effort (1 Light, 2 Medium, 3 Heavy), an Assignee or "Leave unassigned", and an optional Room and notes, so that the board reflects real work.
22. As a Member adding or assigning a Chore, I want to see every Member's current Weekly total for that Chore's week, with the lightest highlighted, so that I can choose fairly.
23. As a Member, I want everyone tied for the lightest load to be named, with nobody picked automatically, so that the suggestion is never arbitrary.
24. As a Member, I want to assign an Unassigned chore to anyone, so that open work gets picked up.
25. As a Member, I want to edit any Chore's name, due date, Effort, Room and notes, so that I can fix mistakes.
26. As a Member, I want to be unable to change an assigned Chore's Assignee by editing, so that a Chore only changes hands through an agreed swap.
27. As a Member editing a Chore that's in a pending Swap request, I want a warning that saving will cancel the request, so that I don't break an agreement by accident.
28. As a Member, I want changes to only the Room or notes to leave a pending request alone, so that small fixes don't cancel swaps.
29. As a Member, I want to delete any Chore after confirming, so that I can remove mistakes but not by accident.
30. As a Member, I want form problems explained beside each field, with what I typed kept, so that I can fix them quickly.
31. As an Assignee, I want to mark my Chore done and undo it, so that the board shows real progress.
32. As a Member, I want to be unable to complete or undo someone else's Chore, so that nobody can quietly distort another Member's record.
33. As an Assignee, I want an Undo action right after completing, so that a mis-tap is easy to reverse.

### Requesting a swap
34. As a Member, I want to start a swap from my own unfinished Chore or from another Member's, so that I can begin from whichever side I'm thinking about.
35. As a requester, I want to see only eligible Chores (unfinished, someone else's, same week, not already in a pending request), so that I can't send a request that will fail.
36. As a requester, I want overdue unfinished Chores to be eligible, so that late work can still be handed off within the week.
37. As a requester, I want an explanation, and a disabled Send button, when nothing is eligible, so that I'm not left guessing.
38. As a requester, I want a before/after preview of both Weekly totals, so that I can see whether the trade is fair.
39. As a requester, I want uneven swaps allowed, with their effect shown, so that I can still ask when the trade is worth it to me.
40. As a requester, I want to add an optional note, so that I can explain why I'm asking.
41. As a requester, I want confirmation that the request was sent and that nothing changes until it's accepted, so that I know what happens next.
42. As a requester, I want to cancel my pending request, so that I can withdraw it when plans change again.

### Responding to a swap
43. As a recipient, I want a "needs your reply" count on Requests, so that I know someone is waiting for me.
44. As a recipient, I want to see both Chores, the note and the current before/after totals, so that I decide on accurate information.
45. As a recipient, I want Accept to swap both Assignees at once, update the totals and record it in the Activity log, so that the board is never half-changed.
46. As a recipient, I want a confirmation after accepting that shows who now has which Chore, so that I trust the change happened.
47. As a recipient, I want to decline, with nothing moving, so that I can say no cleanly.
48. As a requester whose swap was declined, I want to see the outcome and send a different request, so that I can try another trade.
49. As a Member, I want a pending request cancelled automatically when one of its Chores has its name, due date or Effort changed, or is completed or deleted, with the reason and a "when requested / now" comparison shown to both people, so that nobody agrees to terms they didn't see.
50. As a Member, I want undoing a completion not to bring back a cancelled request, so that outcomes stay final.
51. As a recipient, I want Accept to be refused, with nothing moved, if the request was cancelled or its Chores changed in the meantime, so that a race between two people can't corrupt the board.
52. As a recipient, I want a second press of Accept to have no further effect, so that double taps are harmless.
53. As a requester, I want my cancellation to stand if it was saved before the other person's Accept, so that there is one consistent outcome.
54. As a Member, I want each Chore to be in at most one pending request, so that two people can never both win the same Chore.
55. As a recipient of a request from a past week, I want to still accept or decline it from Requests, so that nothing is left hanging when the week turns over.

### Requests and Activity log
56. As a Member, I want Requests split into Incoming, Sent, Between others and Past, so that I can find what needs action, and only Incoming counts as "needs your reply".
57. As any Member, including a third party, I want to see every request and note in my Household, so that swaps are transparent.
58. As a Member, I want past requests to show Accepted, Declined or Cancelled, plus the reason for a cancellation, so that every outcome is explained.
59. As a Member, I want "No swap requests yet" and a link to the board when there are none, so that the screen is never blank.
60. As a Member, I want an Activity log entry, with who and when, for every add, edit, delete, assignment, completion, undo, request and outcome, and for every demo reset, so that the Household always knows who did what.
61. As a Member, I want edit entries to show old → new values, so that changes are transparent.
62. As a Member, I want a deletion entry to keep the deleted Chore's full details, so that we always know what was removed and by whom.
63. As a Member, I want to restore a deleted Chore from its Activity log entry, so that a wrong deletion can be undone. (_Stretch goal: built only if time allows._)
64. As a Member, I want the Activity log to be impossible to edit or erase for any Member, so that it is a record we can trust.

### Demo
65. As a new person, I want my own private Demo household created when I sign up, so that I can try everything without inviting anyone.
66. As a demo owner, I want a "Viewing as" switcher listing Maya, Dev, Priya and Sam, with no password, so that I can play every side of a swap.
67. As a demo owner, I want "Viewing as" to belong to the browser tab, so that one tab can be Maya and another Dev and I can watch live updates.
68. As a demo owner, I want sample data laid out in one demo week, with the same totals whatever day I start, so that the demo script always works.
69. As a demo owner, I want Reset demo, with a confirmation, to restore the sample data and clear the demo's Activity log, so that I can run the script again.
70. As a demo owner, I want a visible "Demo" label, so that I don't mistake sample data for a real Household.
71. As a person, I want nobody else to be able to see or change my Demo household, so that switching can never be used to impersonate anyone.

### Errors and quality
72. As a Member, I want a failed save to say so and leave the board as it was, with what I typed kept, so that I never see a half-applied change.
73. As a Member who loses the connection, I want a clear message and a retry, and the board re-fetched before anything is claimed, so that I know whether my action went through.
74. As a keyboard user, I want every control reachable, with focus kept inside open dialogs and returned afterwards, so that I can use the whole app without a mouse.
75. As a user with low vision or colour blindness, I want readable contrast and states that never rely on colour alone, so that I can read every status.
76. As a user who prefers reduced motion, I want animations removed or minimised, so that the app is comfortable.
77. As a phone user, I want touch targets of at least 44 px and details in a bottom sheet, so that the app is easy one-handed.
78. As a desktop user, I want details in a side panel, so that I keep the board in view.

## Implementation Decisions

**Stack.**
- Next.js (App Router) with TypeScript and Tailwind.
- Supabase: Auth, Postgres, row-level security and Realtime.
- zod checks input in both the form and the server.
- Vitest for tests.
- Deployed to Vercel.

No Express, ORM, extra auth framework, component library or state library.

**Supabase project.** It already exists (`chore-swap`), and its keys are in the git-ignored local env file:
- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: the publishable key replaces the old "anon" key.
- `SUPABASE_SECRET_KEY`: tests and one-off scripts only; it replaces the old "service_role" key. The app itself doesn't need it, because every privileged step is a database function that checks the caller.
- `SUPABASE_DB_PASSWORD`: used for migrations.

The schema lives in the repo as SQL migrations, applied with the Supabase CLI's push command against the hosted project. There's no local Docker setup. Migrations must build everything from an empty project: tables, constraints, indexes, policies, grants, functions and the Realtime publication.

**Accounts and sign-in.**
- Supabase Auth with email and password. Email confirmation is turned off, and the app sends no email at all.
- **One Account (one Supabase auth user) per person.** Demo members, extra Households and resets never create auth users.
- `@supabase/ssr` keeps the session in cookies, and middleware refreshes it.
- Sign-up asks for email, display name and password. It creates the Account and then calls `create_my_demo`, and the person lands in their Demo household.
- No forgotten-password flow, and no Google or magic-link sign-in.
- The sign-in and sign-up forms are custom Tailwind components that match the design.

**Households and Members.**
- Every piece of Household data carries its Household. A Member record is (Household, Account or none, display name, colour). In this spec the only Households are Demo households. Spec 2 adds real ones with the same tables.
- The chosen Household is part of the URL.

**Demo household.**
- `create_my_demo` runs once per Account (one Demo household per Account; calling it again returns the existing one). It creates a Household marked is_demo with owner = the caller, four Demo members (Maya, Dev, Priya, Sam) **with no Account**, and the sample data.
- The owner is not a Member of their own Demo household. They act only through its Demo members.
- **"Viewing as"** is a per-tab choice of which Demo member to act as. It defaults to Maya and needs no password.
- `reset_demo` (owner only) deletes the Demo household's Chores, requests and Activity log and loads the sample data again. The four Demo members stay. Clearing the demo's log is intended: a Demo household is only sample data.
- Each Account's demo is fully private: nobody else can read or change it.

**Who is acting: one rule, in one place.** Every database function that changes Household data takes the Household and the acting Member. A single helper decides whether the caller may act as that Member:
- the Member's Account is the caller (`auth.uid()`), **or**
- the Member has no Account, its Household is a Demo household, and the caller is that Household's owner.

There is no other way to act as someone. This helper is tested directly, including that it never lets anyone act in someone else's demo, and that it never lets anyone act as a Member who has an Account other than their own.

**Domain model, as database tables:**
- `households`: name, is_demo, owner (demo only), created at.
- `members`: household, account (empty for Demo members), display name, colour, is_admin (unused until spec 2). Unique per account per household.
- `chores`: household, name, room (optional; Kitchen, Bathroom, Living room, Bedroom, Outdoors, Other), notes (optional, up to 200 characters), due date (`date`), effort (1–3), assignee (a Member of the same Household, or empty for unassigned), done flag, deleted at.
- `swap_requests`: household, sender, recipient, offered chore, requested chore, a snapshot of each Chore when sent (name, due date, effort, assignee), note, status (`pending | accepted | declined | cancelled`), cancellation reason, the changed fields at cancellation, timestamps, and the before/after totals recorded on acceptance.
- `activity`: household, acting Member, acting Account (the real login behind a Demo member), kind, entity, a readable summary, structured old/new values, a full snapshot for deletions, timestamp.

Constraints: Effort is 1–3; Room is one of the list; a done Chore must have an Assignee; the two Chores in a request are different and in the same Household; sender and recipient differ; status is one of the four values.

**Deleting a Chore is a soft delete.** `deleted_at` is set, and the Chore disappears from the board, totals and eligibility. Requests and the Activity log keep pointing at it, so history never breaks, and Restore (stretch goal) only clears `deleted_at`.

**All writes go through Postgres functions; the browser never writes to tables.**
- Row-level security lets a signed-in person read only the Households they're a Member of, plus their own Demo household. Being signed in is not enough on its own. Nobody writes to tables directly.
- The functions are `SECURITY DEFINER` with a fixed `search_path` and schema-qualified names. Execute rights go only to signed-in users. Each function works out the caller from the session and never trusts ids or totals sent by the browser beyond the acting Member, which goes through the helper above.
- Every function checks the caller, enforces the rules, updates the data and writes the Activity log entry in one transaction:
  - `create_my_demo`, `reset_demo`
  - `add_chore`, `edit_chore`, `delete_chore`, `assign_chore`
  - `set_done` (takes the target state, done or not done, so a repeated call is harmless)
  - `request_swap`, `accept_swap`, `decline_swap`, `cancel_swap`
  - `restore_chore` (stretch goal)
- **One lock per Household.** Every function that changes a Household first takes a transaction-scoped lock on that Household, then reads and re-checks everything. This removes the races between two requests, between Accept and an edit, and between two assignments, and prevents deadlocks. Households are small, so serialising their writes costs nothing noticeable.
- This is how the Activity log stays tamper-proof: Members can read it but never write to it.

**Rules enforced by those functions:**
- **Weekly total:** the Effort of every non-deleted Chore with that Assignee due in the week, done or not. Unassigned effort is counted separately.
- **Due dates** for new or edited Chores must fall in This week or Next week. Chores from earlier weeks stay in the database but aren't shown; showing them is out of scope.
- **Who may do what:**
  - Any Member may add, edit or delete any Chore, and assign an Unassigned chore. Assigning only succeeds if the Chore is still unassigned.
  - Only the Assignee may complete or undo.
  - The Assignee of an assigned Chore changes only through an accepted Swap request (decision C).
- **Swap request:** the sender must be the Assignee of the offered Chore. The recipient is the Assignee of the requested Chore, worked out by the database. Snapshots are taken by the database.
- **Swap eligibility:** both Chores are unfinished, not deleted, have different Assignees and are due in the same week. Overdue Chores are allowed. Each Chore can be in at most one pending request, on either side. Uneven swaps are allowed.
- **Who answers:** only the recipient may accept or decline. Only the sender may cancel. A pending request from a past week can still be answered.
- **A Chore changes while a request is pending (decision B: cancel):**
  - A change to its name, due date or Effort, completing it, or deleting it cancels that request in the same transaction. The reason and the changed fields are saved, and the cancellation is logged with the Member who made the change.
  - The app warns the person making the change beforehand.
  - Changes to only the Room or notes leave the request open.
  - Undoing a completion never brings a request back.
- **Accept:**
  - Takes the Household lock.
  - Checks that the request is still pending and that the caller is the recipient.
  - Compares both Chores with the snapshots.
  - If everything matches: swaps both Assignees, marks the request accepted, records the before/after totals (calculated in the same transaction) and writes the log entry.
  - Otherwise: moves nothing and returns what changed, as a normal result rather than an error.
  - A second Accept is a no-op and writes no second log entry. A cancellation committed first wins.

**Shared rules module (TypeScript, no dependencies).**
- Contains: Weekly totals, lightest load (returns every tied Member), swap eligibility, the before/after preview, the warning for an edit that would cancel a request, the demo week calculation, and the zod input schemas.
- The screens use it for previews and warnings. The database functions are what actually enforce the rules.
- The module and the SQL must agree, and tests cover both.

**Live updates.** Supabase Realtime subscriptions on chores, swap requests, activity and members, filtered to the current Household, refresh the board, Requests and Activity log. Data is re-fetched after subscribing, after a reconnect, when the window regains focus, after switching Household or Demo member, and after a reset. Older responses never overwrite newer ones.

**Dates and time zone.** There's no time-zone setting. Each person's browser time zone decides "today" and where the Monday to Sunday week starts. Due dates are stored as plain dates. Functions that need "today" (`create_my_demo` and `reset_demo`) receive the browser's local date.

**Demo week (decision Q25).**
- All sample data sits in one demo week. If the demo is created or reset Monday to Thursday, the demo week is the current week. Friday to Sunday, it's next week.
- Every sample Chore has a fixed weekday and a fixed done / to-do state, so the totals and the script work the same whatever day it is.
- The Demo household opens on the demo week.

**Sample data** (effort shown as points; weekdays are in the demo week):

| Demo member | Chores (weekday, Effort, state) | Weekly total |
|---|---|---|
| Maya | Clean bathroom (Sat, 3, to do, note "incl. shower screen"); Take out bins (Fri, 1, to do); Water plants (Tue, 1, done); Grocery run (Mon, 2, done) | 7 |
| Dev | Vacuum (Thu, 2, to do); Wipe counters (Fri, 1, to do); Wash dishes (Tue, 2, done); Wash towels (Sun, 2, to do) | 7 |
| Priya | Mop kitchen (Fri, 3, to do); Take out recycling (Mon, 1, done); Dust living room (Wed, 1, to do) | 5 |
| Sam | Clean oven (Sat, 3, to do); Clean windows (Thu, 2, to do); Sweep balcony (Mon, 1, to do) | 6 |
| Unassigned | Clean fridge (Sun, 2); Descale kettle (Thu, 1) | 3 |

**Request history** (the table above is the state after it):
- **Accepted:** Sam asked Priya to swap Mop kitchen for Clean windows. Before: Sam 7, Priya 4. After: Sam 6, Priya 5.
- **Declined:** Maya asked Priya to swap Take out bins for Dust living room.
- **Pending:** Sam asked Dev to swap Clean oven for Wash towels.
- The Activity log has matching entries for these, timestamped a few minutes before the reset.

**Demo script** (one browser; tab A and tab B are both your Demo household):
1. Reset demo. In tab A, viewing as Maya, assign Clean fridge. The hint names Priya, who goes from 5 to 7.
2. Request to swap Clean bathroom for Dev's Vacuum. The preview shows Maya 7 → 6 and Dev 7 → 8.
3. In tab B, view as Dev. Requests shows "needs your reply" with a count of 2 (Sam's and Maya's). Accept Maya's. The count drops to 1.
4. Check that the Assignees, totals, request status and Activity log have all updated, and that tab A updated on its own.
5. Refresh. Everything remains.
6. As Dev, complete Wash towels. Sam's pending request is cancelled, with the reason shown. The count drops to 0.
7. Reset demo. As Maya, repeat step 2. As Dev, decline. Nothing moves.

**Layout and visual style.** Follow the Design canvas for everything visual: the phone and desktop board, bottom sheet and side panel, swap flow, Requests, Activity log, empty and error states, and motion with its reduced-motion behaviour. Carry over its colours, spacing, corner radii and type as Tailwind theme tokens. The design's "Viewing as" control becomes the Demo household's switcher. Sign-up and sign-in reuse its components and tokens.

Where the design and these decisions differ, these decisions win:
- Effort is 1–3, not 1, 2, 3, 5.
- The form adds Room, notes and "Leave unassigned".
- The board adds an Unassigned group.
- Only the Assignee can complete or undo.
- Each Chore can be in one pending request at a time.
- A pending request is cancelled straight away when its Chore changes, instead of being flagged as out of date. The design's "when requested / now" table is reused on the cancelled request.
- "Viewing as" exists only in a Demo household.

## Testing Decisions

**What a good test is:** it sets up a Household, acts as a specific Member, and checks only what an observer could see: Assignees, Weekly totals, request status and reason, new Activity log entries, and the refusal reasons. Tests never check internal helpers or how the screens are built.

**Seam 1 – the shared rules module (Vitest, pure, fast).** Covers:
- Weekly totals, including that completing or undoing doesn't change them
- unassigned effort
- lightest load with ties
- swap eligibility: every reason a Chore is ineligible
- the before/after preview, including uneven swaps
- detecting an edit that would cancel a request: name, due date and Effort do; Room and notes don't
- the demo week for each of the seven weekdays

**Seam 2 – the database functions, called through the Supabase client as signed-in test Accounts (Vitest integration suite against the hosted project).**
- Each test run creates its own test Accounts with the secret key and works in those Accounts' own Demo households, so it never touches anyone else's data.
- Cases that share a Household run one at a time. Race cases use two independent signed-in clients firing at once.
- This is the authority, so it carries the brief's required tests and the security rules:
  - the full demo script with exact numbers, including Dev's reply count 1 → 2 → 1 → 0
  - accept, decline and cancel
  - only the recipient may accept or decline, and only the sender may cancel
  - only the Assignee may complete or undo
  - no direct table writes; Activity log entries can't be changed or deleted by Members
  - a Chore can't be in two pending requests, including two requests sent at the same moment
  - automatic cancellation on a name, due date or Effort change, a completion or a deletion; undo doesn't bring the request back
  - an Accept made with stale terms is refused, with nothing moved
  - a second Accept is a no-op
  - cancel, then Accept: the cancellation stands
  - an Assignee can't be changed by editing
  - acting as: the demo owner can act as each Demo member; nobody can act in or read someone else's Demo household; a signed-out visitor can read nothing
  - `create_my_demo` is one per Account; `reset_demo` is owner only and restores the exact sample data

**Two seams, on purpose:** the rules exist in TypeScript for previews and in SQL for enforcement, and each needs its own check. There are no screen-level unit tests. The demo script is run by hand on a phone-width view and on desktop, including keyboard-only use, before handover.

**Prior art:** none. The repo has only docs so far. The design's prototype logic (its change functions and its stale-terms comparison) is a reference for messages and edge cases.

## Out of Scope

Real Households, the Admin, Invites, the Household switch and changing your password are in **spec 2**. Out of scope for both specs:
- Forgotten-password recovery, and anyone resetting another person's password.
- Sending email of any kind.
- Google, magic-link or other sign-in methods; email verification.
- Cleaning up old data.
- Showing Chores from weeks other than This week and Next week.
- Time-zone settings.
- One-way "Can you cover this?" requests.
- Reconfirming changed terms (requests are cancelled instead).
- Reassigning an assigned Chore outside a swap. Unassigning a Chore.
- Notifications (only the in-app count and live board updates).
- Recurring Chores, rotation, request expiry, counter-offers.
- Retry protection for lost network responses beyond re-fetching before reporting.
- Long-term fairness history, away mode, cleanliness tracking, rewards, calendar sync, photo proof, dark mode, native apps.
- Families mode: parent and child roles, approvals.
- Running Supabase locally with Docker.

## Further Notes

**Decisions settled in the review sessions:**
- **A:** roommates; all Members are equal for Chores and swaps.
- **B:** cancel the request straight away.
- **C:** an Assignee changes only through an accepted swap.
- **Loose ends:** anyone can edit or delete, and only the Assignee completes; name everyone tied; overdue Chores can be swapped; weeks are This week and Next week only; everyone sees all requests; the stack is as above.
- **Q25:** one demo week with fixed weekdays and states.
- **Q26:** one Account per person (email and password, set only by that person); a private Demo household per Account whose Demo members have no logins, with "Viewing as" only there. Real Households and Invites are spec 2.
- **Q27:** Reset demo clears the demo's Activity log too.
- **Q28:** past-week pending requests can still be answered; due dates are limited to This week and Next week.
- **Independent review fixes:** Household-scoped access rules; one lock per Household; soft delete; sender must be the Assignee; Requests "Between others"; Realtime on members; demo script in two tabs; isolated test Accounts.

**Assumptions (flag if wrong):**
- Email confirmation stays off, so anyone can sign up with any address.
- Supabase Auth's built-in rate limits are enough protection against mass sign-ups for the MVP.
- Display names don't have to be unique within a Household. Colours tell Members apart.

**Priorities within this spec:**
1. Schema, access rules, database functions, rules module and their tests.
2. Sign-up, sign-in and the Demo household (create, "Viewing as", reset).
3. Board.
4. Swap flow.
5. Requests.
6. Chore management.
7. Activity log.
8. Empty and error states.
9. Polish and accessibility.
10. Restore (stretch goal).

Then spec 2. Don't cut essential flows to make the time; report progress at the 12-hour mark instead.
