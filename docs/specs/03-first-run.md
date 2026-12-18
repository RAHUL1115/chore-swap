# Spec 3: First run — your demo, the guided tour and the Households page

Status: done, merged in #19 (17 Dec 2026). Settled with the product owner on 17 Dec 2026, after trying the finished spec 1 build.
Vocabulary follows `GLOSSARY.md`.
**Order:** spec 1 (`01-core-and-demo.md`) → **this spec** → spec 2 (`02-households-and-invites.md`).
- This spec changes parts of spec 1: who the Demo members are, the sample request history, and where you land.
- It replaces spec 2's Household switch with the Households page.
- Everything else in spec 1 applies unchanged, including the "who is acting" helper, the database functions, live updates and both test seams.
- Database refinements live in `01-database-design.md`, which this spec extends.

**Branch:** `spec-3`, cut from `spec-1`, with its own PR.

## Problem Statement

A new person signs in and lands in a Household full of strangers: Maya, Dev, Priya and Sam. Nothing tells them which one is "them", what the numbers mean, or what to try first. The whole point of the app, a fair swap that only happens once both people agree, is hidden behind a person switcher they haven't discovered. And they have no single place that shows every Household they belong to, or that explains why the demo is special.

## Solution

- **Your demo has you in it.** The Demo household's first Demo member carries your display name instead of "Maya". It has the same Chores, the same colour and the same totals. "Viewing as" starts as you. Dev, Priya and Sam stay as sample housemates.
- **The sample data is set up for the tour.** Priya has a pending Swap request waiting for *you*: her heavy Mop kitchen for your light Take out bins. So the first thing you're asked to do is a real decision with a real before/after preview.
- **A guided tour starts on first sign-in.** It points at real controls, one step at a time. The steps that matter can't be skipped past by clicking Next. They move on only when you actually do them:
  - answer Priya
  - ask Dev for a swap
  - switch to Dev
  - accept your own request as Dev

  You can skip the tour at any time and replay it later.
- **A Households page.** It lists every Household you belong to. The Demo household is marked as special: sample data, where you can switch between people. Inside a Household, a link takes you back to it. In this spec it shows only your demo. Spec 2 adds real Households, creating one and joining with an Invite, on this same page.

## User Stories

### Your demo
1. As a new person, I want my Demo household created automatically when I first sign in, without being asked, so that I can try the app straight away.
2. As a demo owner, I want one of the Demo members to carry my display name, so that I can tell which one is me.
3. As a demo owner, I want "Viewing as" to start as me, so that the board first shows my Chores and my Weekly total.
4. As a demo owner, I want my Demo member to have exactly the Chores, colour and totals that "Maya" had, so that the demo stays balanced and the demo script still works.
5. As a demo owner, I want Dev, Priya and Sam to stay as sample housemates I can switch to, so that I can play every side of a swap.
6. As a demo owner, I want Reset demo to keep my name on my Demo member, so that resetting never brings "Maya" back.
7. As a person whose demo was created before this change, I want it converted so that "Maya" becomes me, with nothing else lost, so that I don't have to start over.
8. As a demo owner, I want a Swap request from Priya already waiting for me, so that I immediately see what answering a request looks like.
9. As a demo owner, I want Priya's request to be uneven (her Mop kitchen, Effort 3, for my Take out bins, Effort 1), so that the before/after preview clearly shows what accepting would do to both Weekly totals.
10. As a demo owner, I want the request history to include one I sent that was declined, so that the Past tab shows a declined outcome from my side.
11. As a demo owner, I want my "needs your reply" count to start at 1, so that the Requests link draws my eye.

### Guided tour
12. As a new person, I want a guided tour to start the first time I open my Demo household, so that I learn the app by using it.
13. As a new person, I want the tour's first step to greet me by name and explain that this is my demo with sample housemates, so that I know nothing here is real.
14. As a new person, I want each step to point at the real control it talks about, with the rest of the screen dimmed, so that I know exactly where to look.
15. As a new person, I want the tour to explain Weekly totals and the done/to-do split, so that I understand fairness at a glance.
16. As a new person, I want the tour to show me my own Chores and where the Chore menu is, so that I know how to complete or swap one.
17. As a new person, I want the tour to take me to Requests, where Priya is waiting, and to move on only once I've opened it, so that I learn by doing.
18. As a new person, I want the tour to point out the before/after totals on Priya's request and to move on once I accept or decline, so that either choice is fine.
19. As a new person, I want the tour to guide me to ask Dev to swap my Clean bathroom for his Vacuum, and to move on once the request is sent, so that I experience sending a request.
20. As a new person, I want the tour to show me "Viewing as" and to move on once I've switched to Dev, so that I discover I can play the other side.
21. As a new person, I want the tour, while I'm viewing as Dev, to guide me to accept my own request, and to move on once it's accepted, so that I see a swap complete.
22. As a new person, I want the tour to show that both Chores changed hands and both totals updated, and to point me at the Activity log, so that I trust the record.
23. As a new person, I want the last step to show Reset demo, the Households page and how to replay the tour, and to offer to switch back to me, so that I know where to go next.
24. As a person on any step, I want Back, Next (on steps that only explain something) and Skip tour, so that I stay in control.
25. As a person on a step that needs an action, I want the step to explain what to do, and Next to be unavailable until I've done it, so that the tour can't get out of step with the data.
26. As a person who navigates away during the tour, for example to another page, I want the tour to wait and continue when I'm back where the step needs me, or point me there, so that it never breaks.
27. As a person who did a step's action before the tour asked, for example answering Priya first, I want the tour to notice and skip ahead, so that it never asks me to do something already done.
28. As a person who skipped or finished the tour, I want it never to start again on its own, so that it doesn't nag.
29. As a person, I want a "Take the tour" control in the Demo household, so that I can replay it whenever I like.
30. As a person replaying the tour after the sample data has changed, I want it to offer to reset the demo first (with the usual confirmation) or carry on with only the steps that still make sense, so that the replay works.
31. As a keyboard user, I want the tour to move focus to each step, keep Tab within the step's controls and the highlighted control, and close with Escape (which counts as Skip after a confirmation), so that the tour is fully usable without a mouse.
32. As a screen-reader user, I want each step announced with its title and text, and its position ("Step 3 of 10"), so that I can follow along.
33. As a phone user, I want each step shown as a card at the bottom of the screen (or at the top, or as a slim bar, when the highlighted control is near the bottom) that never covers the highlighted control, with touch targets of at least 44 px, so that the tour works one-handed.
34. As a user who prefers reduced motion, I want the highlight and card to appear without movement, so that the tour is comfortable.
35. As a demo owner with two tabs open, I want the tour to run only in the tab where it started, so that two tabs don't both show it.

### Households page
36. As a signed-in person, I want a Households page listing every Household I belong to, with its name and number of Members, so that I can see where I am a Member.
37. As a demo owner, I want my Demo household on that page with a Demo badge and the line "Sample data. Switch between people to try every side of a swap.", so that I understand how it differs.
38. As a person inside a Household, I want a clear link back to the Households page, so that I can move between them.
39. As a person, I want to open a Household from its card, so that I land on its board.
40. As a person whose Demo household was deleted, I want the Households page to offer to create a new one, so that I'm never stuck with nothing.
41. As a keyboard or phone user, I want the Households page to follow the same accessibility rules as the rest of the app, so that nothing is left out.

## Implementation Decisions

**Your Demo member.**
- The first Demo member is named after the owner's display name, from the Account's user metadata, at the time the demo is created. It takes Maya's place exactly:
  - the same Chores, colour key (`m1`) and sample history role
  - it is still a Demo member with no Account

  So the "who is acting" helper and every permission rule are unchanged.
- Demo members are identified in the seeding and reset logic by a **fixed demo slot** (you, Dev, Priya, Sam), not by display name, because the first one's name now varies. How the slot is stored is a database design decision, agreed before it's built.
- `reset_demo` keeps all four Demo members and their names, as today.
- **Converting existing demos:** a migration renames any Demo member still called "Maya" to its owner's display name and gives it the "you" slot. Existing sample data is not reseeded. The new request history appears after the next Reset demo.
- "Viewing as" defaults to the "you" Demo member instead of Maya.

**Sample data (changes from spec 1; the Chores table and totals are unchanged):**

| Demo member | Weekly total |
|---|---|
| You (was Maya) | 7 |
| Dev | 7 |
| Priya | 5 |
| Sam | 6 |
| Unassigned | 3 |

Request history after a reset:
- **Accepted (unchanged):** Sam asked Priya to swap Mop kitchen for Clean windows. Sam 7 → 6, Priya 4 → 5.
- **Declined (changed):** You asked Sam to swap Take out bins for Sweep balcony. Sam declined.
- **Pending (unchanged):** Sam asked Dev to swap Clean oven for Wash towels.
- **Pending (new):** Priya asked you to swap Mop kitchen (Fri, 3) for Take out bins (Fri, 1). If you accept, you go 7 → 9 and Priya 5 → 3.
- The Activity log has matching entries, timestamped a few minutes before the reset.

The spec 1 demo script keeps its numbers, because the new request touches no Chore the script uses:
- Priya 5 → 7 for Clean fridge
- You 7 → 6 and Dev 7 → 8 for Clean bathroom ↔ Vacuum
- Dev's reply count 1 → 2 → 1 → 0

Your own reply count starts at 1.

**Landing.** After sign-in, the person goes to their Demo household, as now. It's created if it's missing. The guided tour starts there on first visit. The Households page is reached from a link in the app frame, and a signed-in visit to the root page redirects to it. Spec 2 changes this: sign-in opens the Household used last in this browser, and only falls back to the Demo household when there is none (or it can no longer be seen).

**Households page.**
- A page listing every Household the person can see (Member of, or owner of the demo), with name, number of Members and a Demo badge plus its explanation.
- It is the place spec 2 will add "Create a Household", pending Invites and real Households to.
- It replaces spec 2's "Household switch at the top". The chosen Household stays in the URL.
- On-screen wording follows the glossary: "Households", not "homes".

**Guided tour.**
- **Built in-house**, with no tour or component library (spec 1's stack rule). It's made of:
  - a **step definition list**
  - a **pure tour progress module**
  - a thin UI layer: the highlight with dimmed backdrop, the step card or popover, and focus management
- **Steps** (title and text to be written in the app's voice; the actions are fixed):

  | # | Step | Kind | Moves on when |
  |---|---|---|---|
  | 1 | Welcome, by name; Dev, Priya and Sam are sample housemates | info | Start / Next |
  | 2 | Weekly totals and the done/to-do split | info | Next |
  | 3 | Your Chores and the Chore menu | info | Next |
  | 4 | Priya is waiting: open Requests | action | the Requests page is open |
  | 5 | Look at the before/after, then accept or decline Priya's request | action | Priya's request is no longer pending |
  | 6 | Ask Dev to swap your Clean bathroom for his Vacuum | action | a pending request from you to Dev exists |
  | 7 | Switch "Viewing as" to Dev | action | the acting Member is Dev |
  | 8 | As Dev, accept your request | action | that request is accepted |
  | 9 | Both Chores changed hands, and the Activity log records it | info | Next, or the Activity page is open |
  | 10 | Reset demo, Households page, replay; switch back to you | info | Finish |

- **Tour progress module (pure, no React or Supabase).** Input:
  - the step list
  - the current step
  - observed facts: current page, acting Member, and the relevant Swap requests and their status. The Activity log step moves on by page, so log entries aren't needed.

  Output: the step to show, whether it's complete, and whether the tour can't continue without a reset. It skips steps whose action is already done. It never moves backwards on its own.
- **Facts come from data the app already loads** (board, Requests, Activity log) and from live updates, so the tour reacts to actions taken anywhere, including a second tab.
- **Where the tour state lives:** in the browser, per Account. The states are not started, in progress at step N, finished and skipped. It runs only in the tab that started it (that tab owns it until it finishes or closes). No database change is needed for the tour.
- **Replay:** "Take the tour" in the Demo household's frame. If the facts show the tour can't run, for example Priya's request is already answered and the Dev swap is done, it offers Reset demo first, or continues from the first step that still applies.
- **Look:** built from the design tokens, components and motion rules. On a phone the card sits at the bottom and the highlighted control is scrolled into view above it. With reduced motion there's no movement.
- **Not on real Households:** the tour exists only in a Demo household.

**Spec 1 and 2 pointers.** Spec 1 gets a note at the top that this spec changes the Demo members, the sample request history, the landing and adds the tour. Spec 2 gets a note that the Households page replaces its Household switch.

## Testing Decisions

**What a good test is:** as in spec 1, it checks only what an observer could see:
- for the database: Members' names, Assignees, Weekly totals, request status and reply counts
- for the tour: which step shows and whether it's complete, for a given set of facts

It never checks internal helpers or how screens are built.

**Seam 1, pure modules (Vitest, fast).** The tour progress module:
- every step's completion condition
- skipping ahead when an action was already done
- never moving backwards
- navigating away and back
- the "needs a reset" detection
- the finished and skipped states

Prior art: the shared rules module tests and the board, requests and live-update view logic tests.

**Seam 2, database functions (Vitest integration, signed-in throwaway Accounts, serial).**
- `create_my_demo` names the "you" Demo member after the Account's display name, with Maya's Chores, colour and totals.
- After a reset:
  - totals are 7 / 7 / 5 / 6 / 3
  - the history is accepted, declined (you → Sam), Sam → Dev pending and Priya → you pending, with matching log entries
  - your reply count is 1 and Dev's is 1
- Reset keeps your name.
- Conversion: a demo with a "Maya" Demo member is renamed to the owner's display name and keeps its data.
- The full spec 1 demo script still passes with the same numbers, acting as the "you" Demo member instead of Maya.
- Accepting Priya's request moves you 7 → 9 and Priya 5 → 3.

Prior art: the existing demo, chore and swap integration suites. Update them where they refer to "Maya".

**By hand:** the full tour at phone width and desktop, keyboard-only, with a screen reader for announcements, with reduced motion, with a second tab, skipping, replaying after changes, and replaying after a reset. Also the Households page.

## Out of Scope

- Real Households, creating one, Invites and joining. These are in spec 2, which adds them to the Households page.
- A tour for real Households.
- Saving tour progress across devices (it's per browser).
- Changing your display name after sign-up.
- Renaming or adding Demo members.
- Analytics on tour completion.

## Further Notes

- The design canvas has no tour or Households page. Build both from its components and tokens.
- The design's own sample people were Rahul, Alex, Sam and Maya. Putting the owner into the demo brings the build back towards that intent.
- The sample data change is shown here for the product owner. The storage of the demo slot is to be agreed with the product owner before the database ticket starts.
- Time: about 2 working hours. That uses the rest of the 12-hour budget, so spec 2 will run over it.
