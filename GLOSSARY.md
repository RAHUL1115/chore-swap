# Chore Swap

People who share a home use Chore Swap to split chores fairly and trade them when plans change.

## Language

**Household**:
The group of people who share one home and one set of chores.
_Avoid_: Home, house, team, group

**Account**:
One person's login: an email and a password that only that person sets. One Account per person, however many Households they belong to.
_Avoid_: User, login, profile

**Member**:
A person's place in one Household. Each Account has one Member identity per Household, with equal standing regardless of who created it.
_Avoid_: User, roommate, housemate, person

**Former Member**:
Someone who left or was removed from a Household. They can still resolve their own outstanding financial obligations without access to the Household.

**Archived Household**:
A Household whose daily work has stopped while its history, Household Pro and outstanding financial obligations are preserved.

**Adminless Household**:
A real Household in which any Member can invite others and purchase Household Pro. Creating the Household gives no special authority.

**Invite**:
A personal, single-use link for one email address to join a real Household. Expires after 7 days.
_Avoid_: Invitation code, household link

**Demo household**:
A private Household created for each Account at sign-up, holding sample data. Only its owning Account can see it, and it can be reset. It can try every Household Pro feature but never gets Household Pro; its owner can practise checkout there instead (a practice payment that succeeds, is cancelled or fails), which never contacts the payment service.
_Avoid_: Demo account, sandbox

**Demo member**:
A pretend Member of a Demo household with no Account: one carrying the owner's name, plus Dev, Priya and Sam. The Demo household's owner acts as them through "Viewing as". Switching like this exists only in a Demo household.
_Avoid_: Dummy user, fake user, persona

**Guided tour**:
The step-by-step introduction in a Demo household. Some steps move on only once the person has done the action.
_Avoid_: Onboarding, walkthrough, tutorial

**Chore**:
One piece of household work due on a specific day. It is either done by one Member or unassigned.
_Avoid_: Task, job, duty

**Assignee**:
The Member who is to do a Chore.
_Avoid_: Owner, doer, responsible person

**Weekly total**:
The sum of the Effort of every Chore a Member is the Assignee of, due in one Monday to Sunday week, done or not.
_Avoid_: Score, load, points

**Swap request**:
One Member's proposal to exchange Assignees of one of their unfinished Chores and one of another Member's unfinished Chores in the same week. Nothing changes until the other Member accepts.
_Avoid_: Trade, offer, exchange

**Unassigned chore**:
A Chore that no Member has taken on yet. Its Effort is counted separately from every Member's weekly total.

**Cover request**:
An Assignee's request for another Member to take an unfinished Chore without giving one in return.

**Schedule**:
A repeating plan that creates individual dated Chores.

**Rotation**:
The order in which eligible Members take turns as Assignee for a Schedule. A general Rotation is everyone, in join order, and gains Members who join later.

**Rotation group**:
A Rotation of chosen Members in a chosen order (Household Pro). Members who join later are never added.

**Skip**:
Cancelling one occurrence of a Schedule (Household Pro). It still counts as the turn of the Member it falls to, so later turns don't move. Completed and exchanged Chores can't be skipped.

**Pause**:
Stopping a Schedule from creating Chores for a while (Household Pro). Its next turn waits; when it resumes, the dates that passed are not made up.

**Effort**:
How much work a Chore is: 1 (Light), 2 (Medium) or 3 (Heavy) points.
_Avoid_: Difficulty, weight, size

**Room**:
The part of the home a Chore belongs to, such as Kitchen or Bathroom.
_Avoid_: Area, zone, location

**Weekly goal**:
A Household's opt-in target for one Monday to Sunday week: the share of all Effort due that week that is done, Unassigned chores included. It is set week by week, never changes anyone's Weekly total, and is 100% unless the Household has Household Pro.
_Avoid_: Score, streak, challenge

**Celebration**:
The one-time moment each Member sees when the Household reaches this week's Weekly goal. The Household's goal is recorded as reached at most once per week; a Member can turn celebrations off or ask for reduced motion.

**Badge**:
A private thank-you a Member of a Household with Household Pro earns for taking a Chore someone asked them to cover, or for completing a recurring Chore. One per action and Member; it disappears while the action is undone or deleted and comes back, never twice, when it stands again. Only its Member sees it: never a ranking or streak.
_Avoid_: Achievement, trophy, points

**Reward**:
A non-monetary treat a Household with Household Pro agrees on for reaching a Weekly goal, such as choosing movie night. Never money or redeemable points.

**Activity log**:
The Household's permanent record of who changed what and when, including a deleted chore's full details. Members can read it but cannot change it. Resetting a Demo household clears its log; a real Household's log is never cleared.
_Avoid_: Audit log, history, feed

## Shared expenses

**Shared expense**:
An amount one Member paid that is split among participating Members of the Household.

**Payer**:
The Member who paid for a Shared expense.

**Share**:
The portion of a Shared expense allocated to one participating Member.

**Repayment**:
A record that one Member paid another back. It is pending until the recipient confirms it (it becomes a Settlement) or rejects it, and the payer can cancel it while pending. All repayments, whatever their status, live in the `settlements` table.

**Settlement**:
A repayment between Members that the recipient has confirmed. Only Settlements count in balances.
_Avoid_: Calling a pending or rejected repayment a Settlement

**Simplified repayment**:
A repayment to someone other than whom the payer owes directly, settling a chain of original debts at once (A owes B and B owes C, so A pays C). Each debt it settles is a leg, an ordinary repayment that changes only with it. A suggestion changes nothing; a recorded one counts once its recipient confirms it (Household Pro).
_Avoid_: Debt transfer, reassignment

**Dispute**:
A participant's objection to a Shared expense that keeps the whole expense out of actionable balances and suggested repayments until resolved, withdrawn or voided by a reversal.

## Household upgrade

**Household Pro**:
A one-time upgrade that belongs to a real Household and stays with it when the purchasing Member leaves.
