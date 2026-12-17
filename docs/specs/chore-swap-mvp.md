# Spec: Chore Swap MVP

Status: ready-for-agent. Every decision below was settled with the product owner in a review session on 17 Dec 2026, unless it is marked _Assumption_.
Sources: the build handoff brief, the Design canvas "Chore Swap" (version 1797498813-c441), and that review session.
Vocabulary follows `GLOSSARY.md`: Household, Member, Chore, Assignee, Effort, Room, Weekly total, Unassigned chore, Swap request, Activity log.
Time budget: **12 working hours**, one build, with no follow-up phase planned.

## Problem Statement

People who share a home split chores unevenly, and plans change during the week. When someone can't do their chore, they ask in a group chat. Nobody can see whether the trade is fair, agreements are forgotten or remembered differently, and the record of who does what drifts away from reality. Nobody can see each Member's load for the week at a glance, so the same people quietly carry more. When something is changed or deleted, nobody knows who did it.

A Member who wants to hand off a Chore needs to:
- offer a fair trade
- get the other Member's clear yes or no
- have the shared plan change only once both have agreed

Everyone needs a trustworthy record of who changed what.

## Solution

Chore Swap is a responsive web app for phones and desktop, with real sign-in and a shared database. Everyone in the Household signs in and sees the same board of Chores for the Monday to Sunday week, along with each Member's Weekly total of Effort.

- **Chores:** Members add, edit, assign, complete and delete Chores.
- **Swaps:** a Member proposes a Swap request: one of their unfinished Chores for another Member's unfinished Chore in the same week. Before sending, they see a before/after preview of both Weekly totals. Nothing moves until the recipient accepts. Acceptance changes both Assignees together, or nothing at all. If either Chore's terms changed while the request was waiting, the request is cancelled straight away and the reason is shown.
- **Activity log:** the database writes every change to the log. Members can read it but can't change it, so the Household always knows who did what, including who deleted something.

The deployment serves one Household. It comes seeded with sample data and four demo accounts. "Sign in as…" buttons let one person play every Member, and Reset demo restores the sample data.

## User Stories

### Sign-in and joining
1. As a visitor, I want a sign-in page with "Sign in as Maya / Dev / Priya / Sam" buttons, so that I can try the demo instantly without creating an account.
2. As a visitor, I want to sign up with a username and password, so that I can act as myself.
3. As a new Member, I want to join the Household through an invite link, so that only people we invite can see our Chores.
4. As the first person to sign up on an empty deployment, I want to start the Household automatically, so that there is no extra setup step.
5. As a Member, I want to create and copy an invite link, so that I can bring in a housemate.
6. As a Member, I want to revoke an invite link, so that a leaked link stops working.
7. As a Member, I want to stay signed in across visits and be able to sign out, so that the app is convenient and safe on a shared device.
8. As a Member, I want a clear error message when my username or password is wrong, with what I typed kept, so that I can retry quickly.
9. As a signed-out visitor, I want every Household page to send me to sign-in, so that no Household data is visible without an account.
10. As a Member, I want to see which account I'm signed in as at all times, so that I never act as the wrong person, especially when switching demo accounts.

### Board and workload
11. As a Member, I want the app to open on this week's board after sign-in, so that I see what matters immediately.
12. As a Member on a phone, I want Chores grouped by day, so that I can see what's due when.
13. As a Member on desktop, I want the design's wider layout, with a workload panel comparing everyone, so that I can judge fairness at a glance.
14. As a Member, I want a Mine/Everyone toggle and To do/Done filters, so that I can focus on what's left.
15. As a Member, I want to see each Member's Weekly total, split into done and to do, so that I can see both load and progress.
16. As a Member, I want completing a Chore to change only the done/to-do split and not the total, so that totals measure load and not speed.
17. As a Member, I want totals shown neutrally, without rankings or shaming, so that the app doesn't create friction.
18. As a Member, I want Unassigned chores in their own group, with their Effort counted separately, so that I can see work nobody has taken.
19. As a Member, I want Chores in a pending Swap request to show "Swap pending", with a link to the request, so that I don't plan around a Chore that may move.
20. As a recipient, I want Chores waiting for my answer to show "Needs your reply", so that I notice them on the board.
21. As a Member, I want overdue unfinished Chores marked clearly, without relying on colour alone, so that late work is visible.
22. As a Member, I want the board to update on its own when another Member makes a change, so that I never act on stale information.
23. As a Member, I want to switch between This week and Next week, so that a demo started late in the week still shows upcoming Chores.
24. As a Member, I want helpful empty states (nothing scheduled, no Chores for me, no matches for my filters, all done), so that an empty screen never looks broken.

### Chore management
25. As a Member, I want to add a Chore with a name, due date, Effort (1 Light, 2 Medium, 3 Heavy), an Assignee or "Leave unassigned", and an optional Room and notes, so that the board reflects real work.
26. As a Member adding or assigning a Chore, I want to see every Member's current Weekly total, with the lightest highlighted, so that I can choose fairly.
27. As a Member, I want everyone tied for the lightest load to be named, with nobody picked automatically, so that the suggestion is never arbitrary.
28. As a Member, I want to assign an Unassigned chore to anyone, so that open work gets picked up.
29. As a Member, I want to edit any Chore's name, due date, Effort, Room and notes, so that I can fix mistakes.
30. As a Member, I want to be unable to change an assigned Chore's Assignee by editing, so that a Chore only changes hands through an agreed swap.
31. As a Member editing a Chore that's in a pending Swap request, I want a warning that saving will cancel the request, so that I don't break an agreement by accident.
32. As a Member, I want changes to only the Room or notes to leave a pending request alone, so that small fixes don't cancel swaps.
33. As a Member, I want to delete any Chore after confirming, so that I can remove mistakes but not by accident.
34. As a Member, I want form problems explained beside each field, with what I typed kept, so that I can fix them quickly.
35. As an Assignee, I want to mark my Chore done and undo it, so that the board shows real progress.
36. As a Member, I want to be unable to complete or undo someone else's Chore, so that nobody can quietly distort another Member's record.
37. As an Assignee, I want an Undo action right after completing, so that a mis-tap is easy to reverse.

### Requesting a swap
38. As a Member, I want to start a swap from my own unfinished Chore or from another Member's, so that I can begin from whichever side I'm thinking about.
39. As a requester, I want to see only eligible Chores (unfinished, someone else's, same week, not already in a pending request), so that I can't send a request that will fail.
40. As a requester, I want overdue unfinished Chores to be eligible, so that late work can still be handed off within the week.
41. As a requester, I want an explanation, and a disabled Send button, when nothing is eligible, so that I'm not left guessing.
42. As a requester, I want a before/after preview of both Weekly totals, so that I can see whether the trade is fair.
43. As a requester, I want uneven swaps allowed, with their effect shown, so that I can still ask when the trade is worth it to me.
44. As a requester, I want to add an optional note, so that I can explain why I'm asking.
45. As a requester, I want confirmation that the request was sent and that nothing changes until it's accepted, so that I know what happens next.
46. As a requester, I want to cancel my pending request, so that I can withdraw it when plans change again.

### Responding to a swap
47. As a recipient, I want a "needs your reply" count on Requests, so that I know someone is waiting for me.
48. As a recipient, I want to see both Chores, the note and the current before/after totals, so that I decide on accurate information.
49. As a recipient, I want Accept to swap both Assignees at once, update the totals and record it in the Activity log, so that the board is never half-changed.
50. As a recipient, I want a confirmation after accepting that shows who now has which Chore, so that I trust the change happened.
51. As a recipient, I want to decline, with nothing moving, so that I can say no cleanly.
52. As a requester whose swap was declined, I want to see the outcome and send a different request, so that I can try another trade.
53. As a Member, I want a pending request cancelled automatically when one of its Chores has its name, due date or Effort changed, or is completed or deleted, with the reason and a "when requested / now" comparison shown to both people, so that nobody agrees to terms they didn't see.
54. As a Member, I want undoing a completion not to bring back a cancelled request, so that outcomes stay final.
55. As a recipient, I want Accept to be refused, with nothing moved, if the request was cancelled or its Chores changed in the meantime, so that a race between two people can't corrupt the board.
56. As a recipient, I want a second press of Accept to have no further effect, so that double taps are harmless.
57. As a requester, I want my cancellation to stand if it was saved before the other person's Accept, so that there is one consistent outcome.
58. As a Member, I want each Chore to be in at most one pending request, so that two people can never both win the same Chore.

### Requests and Activity log
59. As a Member, I want Requests split into incoming, sent and past, so that I can find what needs action.
60. As any Member, including a third party, I want to see every request and note in the Household, so that swaps are transparent.
61. As a Member, I want past requests to show Accepted, Declined or Cancelled, plus the reason for a cancellation, so that every outcome is explained.
62. As a Member, I want "No swap requests yet" and a link to the board when there are none, so that the screen is never blank.
63. As a Member, I want an Activity log entry, with who and when, for every add, edit, delete, assignment, completion, undo, request and outcome, and for every join, invite and reset, so that the Household always knows who did what.
64. As a Member, I want edit entries to show old → new values, so that changes are transparent.
65. As a Member, I want a deletion entry to keep the deleted Chore's full details, so that we always know what was removed and by whom.
66. As a Member, I want to restore a deleted Chore from its Activity log entry, so that a wrong deletion can be undone. (_Stretch goal: built only if time allows._)
67. As a Member, I want the Activity log to be impossible to edit or erase for any Member, so that it is a record we can trust.

### Demo
68. As a demo visitor, I want sample data dated around today (past Chores done, upcoming Chores to do), so that the demo looks right whatever day I open it.
69. As a demo visitor, I want Reset demo, with a confirmation, to restore the sample Household, so that I can run the demo script again.
70. As a demo visitor, I want a visible "Demo" label explaining that these are shared demo accounts, so that I don't mistake it for private data.

### Errors and quality
71. As a Member, I want a failed save to say so and leave the board as it was, with what I typed kept, so that I never see a half-applied change.
72. As a Member who loses the connection, I want a clear message and a retry, so that I know my action didn't go through.
73. As a keyboard user, I want every control reachable, with focus kept inside open dialogs and returned afterwards, so that I can use the whole app without a mouse.
74. As a user with low vision or colour blindness, I want readable contrast and states that never rely on colour alone, so that I can read every status.
75. As a user who prefers reduced motion, I want animations removed or minimised, so that the app is comfortable.
76. As a phone user, I want touch targets of at least 44 px and details in a bottom sheet, so that the app is easy one-handed.
77. As a desktop user, I want details in a side panel, so that I keep the board in view.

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
- `SUPABASE_SECRET_KEY`: server and seed script only; it replaces the old "service_role" key.
- `SUPABASE_DB_PASSWORD`: used for migrations.

The schema lives in the repo as SQL migrations, applied with the Supabase CLI's push command against the hosted project. There's no local Docker setup.

**Sign-in.**
- Supabase Auth with username and password. Usernames map to a synthetic email internally, and email confirmation is turned off.
- `@supabase/ssr` keeps the session in cookies, and middleware refreshes it.
- The sign-in and sign-up forms are custom Tailwind components that match the design. No password reset, and no Google or magic-link sign-in.

**One Household per deployment.** There's no household name, creation screen or time-zone setting. Each person's browser time zone decides "today" and where the Monday to Sunday week starts.

**Domain model, as database tables:**
- `members`: linked to an auth user; display name and colour.
- `chores`: name, room (optional; Kitchen, Bathroom, Living room, Bedroom, Outdoors, Other), notes (optional, up to 200 characters), due date, effort (1–3), assignee (a member, or empty for unassigned), done flag.
- `swap_requests`: sender, recipient, both chore ids, a snapshot of each chore when sent (name, due date, effort, assignee), note, status (`pending | accepted | declined | cancelled`), cancellation reason, the changed fields at cancellation, timestamps, and the before/after totals recorded on acceptance.
- `activity`: actor, kind, entity, a readable summary, structured old/new values, a full snapshot for deletions, timestamp.
- `invites`: token, creator, revoked flag.

**All writes go through Postgres functions; the browser never writes to tables.**
- Row-level security lets signed-in Members read everything in the Household and write nothing directly.
- Every change is a database function that checks the caller (`auth.uid()`), enforces the rules, updates the data and writes the Activity log entry in one transaction:
  - `add_chore`, `edit_chore`, `delete_chore`, `assign_chore`
  - `set_done`
  - `request_swap`, `accept_swap`, `decline_swap`, `cancel_swap`
  - `create_invite`, `revoke_invite`, `join_with_invite`
  - `reset_demo`
  - `restore_chore` (stretch goal)
- This is how the Activity log stays tamper-proof: Members can read it but never write to it.

**Rules enforced by those functions:**
- **Weekly total:** the Effort of every Chore with that Assignee due in the week, done or not. Unassigned effort is counted separately. Deleting a Chore removes its Effort.
- **Who may do what:**
  - Any Member may add, edit, delete or assign an Unassigned chore.
  - Only the Assignee may complete or undo.
  - The Assignee of an assigned Chore changes only through an accepted Swap request (decision C).
- **Swap eligibility:** both Chores are unfinished, have different Assignees and are due in the same week. Overdue Chores are allowed. Each Chore can be in at most one pending request. Uneven swaps are allowed.
- **Who answers:** only the recipient may accept or decline. Only the sender may cancel.
- **A Chore changes while a request is pending (decision B: cancel):**
  - A change to its name, due date or Effort, completing it, or deleting it cancels that request in the same transaction. The reason and the changed fields are saved.
  - The app warns the person making the change beforehand.
  - Changes to only the Room or notes leave the request open.
  - Undoing a completion never brings a request back.
- **Accept:**
  - Locks the request and both Chores.
  - Checks that the request is still pending and that the caller is the recipient.
  - Compares both Chores with the snapshots.
  - If everything matches: swaps both Assignees, marks the request accepted, records the totals and writes the log entry, all in one transaction.
  - Otherwise: moves nothing and returns what changed.
  - A second Accept is a no-op. A cancellation committed first wins.

**Shared rules module (TypeScript, no dependencies).**
- Contains: Weekly totals, lightest load (returns every tied Member), swap eligibility, the before/after preview, the warning for an edit that would cancel a request, and the zod input schemas.
- The screens use it for previews and warnings. The database functions are what actually enforce the rules.
- The module and the SQL must agree, and tests cover both.

**Live updates.** Supabase Realtime subscriptions on chores, requests and activity refresh the board, Requests and Activity log. Data is also re-fetched when the window regains focus.

**Demo.**
- A seed routine, run by `reset_demo` and by a one-off setup script using the secret key, creates or resets four demo accounts (Maya, Dev, Priya, Sam) with a shared demo password. It also loads the sample data, dated relative to the moment of seeding.
- Chores due before today are done; those due today or later are still to do.
- When seeding happens Friday to Sunday, the upcoming Chores go into next week.
- The sign-in page shows the "Sign in as…" buttons. Reset demo is available to every Member, because this deployment is a demo.

**Sample data** (effort shown as points; days relative to the seeded week):

| Member | Chores (due, Effort, state) | Weekly total |
|---|---|---|
| Maya | Clean bathroom (Sat, 3, to do, note "incl. shower screen"); Take out bins (Fri, 1, to do); Water plants (Tue, 1, done); Grocery run (Mon, 2, done) | 7 |
| Dev | Vacuum (Thu, 2, to do); Wipe counters (Fri, 1, to do); Wash dishes (Tue, 2, done); Wash towels (Sun, 2, to do) | 7 |
| Priya | Mop kitchen (Fri, 3, to do); Take out recycling (Mon, 1, done); Dust living room (today, 1, to do) | 5 |
| Sam | Clean oven (Sat, 3, to do); Clean windows (Thu, 2, to do); Sweep balcony (yesterday, 1, to do, overdue) | 6 |
| Unassigned | Clean fridge (Sun, 2); Descale kettle (Thu, 1) | 3 |

Request history: one accepted swap earlier in the week; one declined (Maya asked Priya to trade Take out bins for Dust living room); and one pending (Sam asked Dev to swap Clean oven for Wash towels). The Activity log has matching entries.

**Demo script:**
1. As Maya, assign Clean fridge. The hint names Priya, who goes from 5 to 7.
2. Request to swap Clean bathroom for Dev's Vacuum. The preview shows Maya 7 → 6 and Dev 7 → 8.
3. Sign in as Dev. Requests shows "needs your reply". Accept.
4. Check that the Assignees, totals, request status and Activity log have all updated, and that Maya's open tab updated on its own.
5. Refresh. Everything remains.
6. As Dev, complete Wash towels. Sam's pending request is cancelled, with the reason shown.
7. Reset demo, repeat step 2, and decline as Dev. Nothing moves.

**Layout and visual style.** Follow the Design canvas for everything visual: the phone and desktop board, bottom sheet and side panel, swap flow, Requests, Activity log, empty and error states, and motion with its reduced-motion behaviour. Carry over its colours, spacing, corner radii and type as Tailwind theme tokens.

Where the design and these decisions differ, these decisions win:
- Effort is 1–3, not 1, 2, 3, 5.
- The form adds Room, notes and "Leave unassigned".
- The board adds an Unassigned group.
- Only the Assignee can complete or undo.
- Each Chore can be in one pending request at a time.
- A pending request is cancelled straight away when its Chore changes, instead of being flagged as out of date. The design's "when requested / now" table is reused on the cancelled request.
- "Viewing as" is replaced by real sign-in, with "Sign in as…" demo buttons.

## Testing Decisions

**What a good test is:** it sets up a Household, acts as a specific Member, and checks only what an observer could see: Assignees, Weekly totals, request status and reason, new Activity log entries, and the refusal reasons. Tests never check internal helpers or how the screens are built.

**Seam 1 – the shared rules module (Vitest, pure, fast).** Covers:
- Weekly totals, including that completing or undoing doesn't change them
- unassigned effort
- lightest load with ties
- swap eligibility: every reason a Chore is ineligible
- the before/after preview, including uneven swaps
- detecting an edit that would cancel a request: name, due date and Effort do; Room and notes don't

**Seam 2 – the database functions, called through the Supabase client as signed-in demo Members (Vitest integration suite against the hosted project, reset with `reset_demo` before each case).** This is the authority, so it carries the brief's required tests:
- the full demo script with exact numbers
- accept, decline and cancel
- only the recipient may accept or decline, and only the sender may cancel
- only the Assignee may complete or undo
- no direct table writes; Activity log entries can't be changed or deleted by Members
- a Chore can't be in two pending requests
- automatic cancellation on a name, due date or Effort change, a completion or a deletion; undo doesn't bring the request back
- an Accept made with stale terms is refused, with nothing moved
- a second Accept is a no-op
- cancel, then Accept: the cancellation stands
- an Assignee can't be changed by editing

**Two seams, on purpose:** the rules exist in TypeScript for previews and in SQL for enforcement, and each needs its own check. There are no screen-level unit tests. The demo script is run by hand on a phone-width view and on desktop, including keyboard-only use, before handover.

**Prior art:** none. The repo has only docs so far. The design's prototype logic (its change functions and its stale-terms comparison) is a reference for messages and edge cases.

## Out of Scope

- Leaving or removing Members.
- Password reset, email or social sign-in, email verification.
- More than one Household per deployment, household names, time-zone settings.
- Browsing weeks other than This week and Next week.
- One-way "Can you cover this?" requests.
- Reconfirming changed terms (requests are cancelled instead).
- Reassigning an assigned Chore outside a swap. Unassigning a Chore.
- Notifications (only the in-app count and live board updates).
- Recurring Chores, rotation, request expiry, counter-offers.
- Long-term fairness history, away mode, cleanliness tracking, rewards, calendar sync, photo proof, dark mode, native apps.
- Families mode: parent and child roles, approvals.
- Running Supabase locally with Docker.

## Further Notes

**Decisions settled in the review session:**
- **A:** roommates; all Members are equal.
- **B:** cancel the request straight away.
- **C:** an Assignee changes only through an accepted swap.
- **Loose ends:**
  1. Who can do what: anyone can edit or delete; only the Assignee completes.
  2. Ties: name everyone tied.
  3. Overdue Chores can be swapped.
  4. Weeks: This week and Next week only.
  5. Everyone sees all requests.
  6. Stack and hosting are as above.

**Assumptions (flag if wrong):**
- The demo-seeding rule ("Friday to Sunday seeds next week") needs some way to reach next week after week navigation was cut, so the board has a simple This week / Next week switch instead of open-ended navigation.
- Usernames are stored as a synthetic email in Supabase Auth.
- Reset demo is open to every Member because the only deployment is the demo.

**Priorities within the 12 hours:**
1. Schema, database functions, rules module and their tests.
2. Sign-in and demo seed.
3. Board.
4. Swap flow.
5. Requests.
6. Chore management.
7. Activity log.
8. Empty and error states.
9. Polish and accessibility.
10. Restore (stretch goal).

Don't cut essential flows to make the time; report progress at the 12-hour mark instead.

**Limits worth stating in the app:**
- The demo accounts share a known password, so anyone with the link can act as any demo Member.
- The board refreshes live, but there are no notifications.

**Competitor context** (from the brief, unverified): Sweepy, Chore Chores and ShipShape. Do not claim that swap approval or the workload preview is unique.
