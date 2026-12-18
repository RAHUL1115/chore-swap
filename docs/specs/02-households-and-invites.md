# Spec 2: Real Households and Invites

Status: done, merged in #26 (17 Dec 2026). Settled with the product owner in review sessions on 17 Dec 2026, unless it is marked _Assumption_.
Vocabulary follows `GLOSSARY.md`.
**Builds on spec 1 (`01-core-and-demo.md`)**, which must be done first. Everything in spec 1 (stack, tables, the "who is acting" helper, access rules, database functions, the Household lock, live updates, tests) applies here unchanged. This spec only adds to it.
**Changed by spec 3 (`03-first-run.md`), which comes before this spec:** the Households page replaces the Household switch below. Real Households and "Create a Household" are added to that page. Pending Invites appear there only as a count on the Admin's card for each real Household ("2 pending Invites"); they are seen and cancelled from the Invites panel inside the Household.
Time budget: about **2 of the 12 working hours**.

## Problem Statement

After spec 1, a person can try Chore Swap only in their own Demo household, with pretend housemates. To use it for real, they need a Household with their actual housemates, each signing in as themselves, with a safe way to bring people in and no way for anyone to act as someone else.

## Solution

- Anyone with an Account can **create a Household** and becomes its **Admin**.
- The Admin **invites** people by email. The app makes a personal **Invite** link that the Admin copies and sends themselves. The app sends no email.
- The invited person opens the link and either signs up, choosing **their own password**, or signs in if they already have an Account. Then they're a Member.
- **One Account can be a Member of many Households**, and a switch at the top moves between them and the Demo household.
- In a real Household **there is no switching people**. You only ever act as yourself. Nobody, including the Admin, can set or reset anyone else's password.
- Each person can **change their own password**.

## User Stories

1. As a person with an Account, I want to create a Household with a name, so that my home has its own board.
2. As the creator of a Household, I want to be its Admin, so that someone controls who joins.
3. As an Admin, I want to invite someone by email and get a personal Invite link to copy and send myself, so that only that person can join with it.
4. As an Admin, I want to see pending Invites and cancel one, so that a link sent to the wrong person stops working.
5. As an invited person without an Account, I want the Invite link to show my email and let me choose my own password, so that I join in one step.
6. As an invited person who already has an Account, I want the Invite link to ask me to sign in and then add me to the Household, so that I keep one Account.
7. As an invited person, I want a clear message when an Invite is used, cancelled, expired or meant for another email, so that I know to ask for a new one.
8. As a person in several Households, I want a switch at the top to move between them and my Demo household, so that each Household's board stays separate.
9. As a person, I want the app to open on the Household I used last, so that I land where I left off.
10. As a Member, I want to see only the Households I belong to, so that other homes' data is never visible to me.
11. As a Member of a real Household, I want no way for anyone, including me, to act as another Member, so that every action in the Activity log is truly by that person.
12. As a person, I want to change my own password while signed in, so that I can keep my Account safe.
13. As a Member, I want the Activity log to record the Household's creation, each Invite created or cancelled, and each join, so that the Household knows how everyone got in.
14. As a newly created Household's Admin, I want an empty board with a prompt to invite people and add Chores, so that I know what to do next.

## Implementation Decisions

**Households and the Admin.**
- `create_household` creates a real Household (is_demo = false) and makes the caller its first Member with is_admin = true, using the caller's display name. It writes the Activity log entry.
- **Admin rights are only: create Invites and cancel Invites.** For Chores and swaps the Admin is an ordinary Member (decision A still holds).
- There's exactly one Admin per Household, the creator.

**Invites.**
- `invites` table: household, email, token hash, creator, expires at, used at, used by, cancelled at.
- `create_invite` (Admin only, real Households only): stores a high-entropy token as a hash, the email (lower-cased), and an expiry of 7 days. It returns the link once for the Admin to copy. Invites aren't available in a Demo household.
- `cancel_invite` (Admin only): sets cancelled at.
- **Accepting:** the link opens a page with the email filled in.
  - A new person signs up there (email, display name, password they choose). As in spec 1, sign-up also creates their own Demo household.
  - An existing person signs in.
  - Then `accept_invite` checks that the token is valid, unused, not cancelled and not expired, and that the signed-in Account's email matches the Invite. It creates the Member record, marks the Invite used and logs the join, all in one transaction under the Household lock.
  - If the Account is already a Member of that Household, it marks the Invite used and adds nothing.
- Raw tokens are never stored or written to the Activity log.

**No switching in real Households.** Spec 1's "who is acting" helper already allows only your own Member record in a Household that isn't a demo. "Viewing as" is never shown in a real Household.

**Household switch.** A control at the top lists the person's real Households and their Demo household. The chosen Household is part of the URL. The last one used is remembered in the browser. Switching re-fetches data and re-subscribes to live updates (as in spec 1).

**Change password.** A signed-in person changes their own password through Supabase's own user update, after typing the new password twice. Nothing else can change a password.

**Access rules.** Row-level security from spec 1 already limits reads to Households you're a Member of. Add: only the Admin can read that Household's Invites; nobody can read an Invite's token.

**Layout.** The design doesn't cover these screens. Build them from the design's components and tokens: create Household, Invite list with "Copy link" and "Cancel", the Invite page, the Household switch and change password.

## Testing Decisions

Same seams and principles as spec 1. Add to **seam 2** (database functions, signed-in test Accounts):
- `create_household` makes the caller the only Admin.
- Only the Admin can create or cancel Invites; no Invites in a Demo household.
- Used, cancelled, expired and wrong-email Invites are refused; accepting twice doesn't create two Members.
- A non-Member Account reads nothing from a Household; a Member of Household A reads nothing from Household B.
- Nobody can act as another Member in a real Household, including the Admin.
- One Account in two Households sees each one's data only in that Household.

The invite flow (sign up through a link, sign in through a link, wrong email) is also run by hand before handover.

## Out of Scope

- Sending invite emails (the Admin copies and shares the link).
- Forgotten-password recovery; anyone resetting another person's password.
- Leaving or removing Members, transferring Admin, more than one Admin.
- Renaming or deleting Households; deleting Accounts.
- Switching people in a real Household.
- Shareable "anyone can join" Household links (every Invite is for one email).

## Further Notes

**Decisions settled:** one Account per person, with a password only they set; many Households per Account; the Admin invites by personal link; no switching in real Households (Q26 and the follow-up discussion).

**Assumptions (flag if wrong):**
- Email confirmation is off, so an Invite is protected only by its secret link plus the email match. That's acceptable for the MVP.
- If an Invite link is lost, the Admin cancels it and creates a new one.
