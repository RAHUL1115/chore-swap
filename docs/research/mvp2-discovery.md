# MVP 2 discovery

The two specifications for [MVP 2](https://github.com/RAHUL1115/chore-swap/issues/27) are published. Use the GitHub issues for implementation scope.

1. [Spec 04 — Household management, automation and shared finances](https://github.com/RAHUL1115/chore-swap/issues/28)
2. [Spec 05 — Household Pro, simulated payments and gamification](https://github.com/RAHUL1115/chore-swap/issues/29) depends on Spec 04.

## Product decisions

[Adminless Households](../adr/0001-adminless-households.md) supersede the Admin assumptions in issue #27 for MVP 2. Any current Member can create an Invite. The proposed cancellation rule restricts cancellation to its creator and expires their pending Invites on departure.

These decisions supersede the early discovery questions below.

| Question | Status |
| --- | --- |
| Q1 | ₹300 once per Household. See Q18 for coverage. |
| Q2 | Free includes unlimited Members and Chores, swaps, cover, weekly recurrence, round-robin, unavailability, Shared expenses, balances, disputes, manual Settlements, basic goals and celebrations. Pro adds custom schedules and rotation groups, pause and skip, simplified Settlement suggestions, monthly and category insights, CSV, custom goals, badges and rewards. Defer receipt scanning, personal finance and redeemable points. |
| Q3 | Approved. Leave or removal preserves original debts and credits, including when both parties leave. Former Members retain only the access needed to resolve their own open items. Recipient confirmation is mandatory. See [ADR 2](../adr/0002-former-member-settlements.md). |
| Q4 | New Members see prior Shared expenses and Settlements without inheriting liability. Adding them to a past expense requires explicit consent. |
| Q5 | Members record expenses they paid. Only the Payer can edit or reverse them. Record changes in the Activity log. The recipient confirms repayments. |
| Q6 | Skip advances rotation. Pause freezes it. Advance to the next available Member or leave the Chore unassigned if none are available. Cover, swaps and incomplete work do not change later turns. Remove departing Members and append new Members to general rotations. |
| Q7 | Archive and restore by unanimous agreement. A sole Member can archive. Last departure automatically archives and preserves restoration rights for the last Member. Keep history, Pro, Settlements and dispute resolution available. Suspend new work, expenses, Invites and generation. No permanent deletion. |
| Q8 | Superseded. No Admin transfer is needed. |
| Q9 | A strict majority of the other Members must approve removal. No unilateral removal in two-Member Households. Require a reason, notify the affected Member, count the initiator, expire after seven days and invalidate on membership changes. Silence gives no approval. Log outcomes and preserve obligations. |
| Q10 | Select participants and split equally or by exact amounts. |
| Q11 | Optional simplified Settlement suggestions preserve original records and explain the calculation. |
| Q12 | One currency per Household, INR by default, locked after the first expense. Pro checkout is INR-only for this release. |
| Q13 | A participant can dispute a Shared expense with a reason. Keep it visible with change history and exclude it from Settlement suggestions until resolved. |
| Q14 | Round-robin first. Defer Effort-based rotation. |
| Q15 | Members can set unavailable dates to exclude themselves from future automatic assignments. Existing assignments stand until covered or swapped. |
| Q16 | Measure weekly progress by completed Effort divided by total planned Effort including Unassigned chores. Preserve Weekly totals. |
| Q17 | Badges and Household-defined rewards. No monetary rewards or competitive leaderboards. |
| Q18 | Permanent access for the Household to included Pro features and their updates. Future high-cost services may be priced separately. |
| Q19 | Any current Member can purchase Pro. Before checkout the purchasing Member reviews the editable split and confirms Household agreement. No automatic deductions from other Members. |
| Q20 | Only the Invite creator may cancel it. Any current Member may rename the Household with an Activity log entry. Changing the Household time zone requires majority approval. Q7 and Q9 cover archiving and removal. |

### Q3 second opinion and approved adaptation

Claude Fable 5.2 recommended preserving outstanding balances on voluntary departure and removal, with a restricted view for the people involved. This also works if both leave. Rejoining reconnects the same records. Keep disputes open and prevent increases to a former Member's Share.

Recommended adaptation for Q5 and Q11: keep original counterparties and exclude departed Members from new simplifications. Fable proposed a final simplification and automatic confirmation after 14 days of silence. Both would conflict with earlier decisions. Use reminders only. Keep Q4 history visible to current Members while restricting former Members to their own financial records.

## Original discovery evidence

The remaining sections preserve the initial investigation. The published specs supersede candidate scope and open product questions. Authenticated gateway contract verification is still required before enabling checkout.

## Evidence and status

See the [implementation feasibility review](feature-feasibility.md) for the proposed Pro bundle, dependencies and gaps in the current code.

| Area | Evidence | Status |
| --- | --- | --- |
| Product vocabulary | [Glossary](../../GLOSSARY.md) | Read; existing terms govern discovery |
| Existing behavior | [Core](../specs/01-core-and-demo.md), [database](../specs/01-database-design.md), [membership](../specs/02-households-and-invites.md), [first run](../specs/03-first-run.md) | Read; source inspection confirms relevant boundaries below |
| MVP 2 candidates | [Issue #27](https://github.com/RAHUL1115/chore-swap/issues/27) | Read; no feature selection or pricing settled |
| Payment integration | [Gateway research](mockgateway.md), [candidate flow and open questions](payment-integration-options.md) | Public documentation available; exact gateway configuration requires authenticated access |
| Password recovery | Official Supabase password, email template and SMTP docs linked below | Technical prerequisites identified; hosted project settings not inspected |
| Recurring work | Official Supabase Cron docs linked below | Scheduler option identified; scheduling behavior and provider setup not selected |
| Audience, delivery time and release priority | Product owner input | Requested; unanswered |
| Receipt autofill | Enhancement in #27 | Provider and necessity unselected; defer provider-specific research until inclusion is considered |

## Current application constraints

- Accounts can belong to multiple Households; a Member is the place of one Account in one Household. Demo members can lack Accounts. [Glossary](../../GLOSSARY.md), [schema](../../supabase/migrations/20261217130000_base_schema.sql).
- There is exactly one Admin in the current product specification. Extra Admin rights are limited to creating and cancelling Invites. MVP 2 replaces this role with equal membership. [Membership specification](../specs/02-households-and-invites.md).
- Chores are individual dated occurrences. The application uses Monday–Sunday weeks and limits new/changed dates to This week or Next week, with exceptions for unchanged old dates and restore. Recurring definitions and generation are absent from the inspected migrations. [Database decisions](../specs/01-database-design.md), [date rules](../../lib/rules/dates.ts).
- A Swap request exchanges two unfinished Chores in the same week. One-way cover needs its own semantics; do not silently change what a Swap request means. [Glossary](../../GLOSSARY.md), [eligibility rules](../../lib/rules/eligibility.ts).
- Reading is Household-scoped; writing goes through checked database functions. Writes lock the Household. Existing permission and concurrency boundaries should be evaluated for new features. [Database decisions](../specs/01-database-design.md), [base migration](../../supabase/migrations/20261217130000_base_schema.sql).
- Member references are used by Chores, Swap requests, Invites and Activity log entries. Physical removal affects history and foreign keys; a leave/removal model needs to account for these dependencies. [Base migration](../../supabase/migrations/20261217130000_base_schema.sql), [Invite migration](../../supabase/migrations/20261217190000_households_and_invites.sql).
- A real Household's Activity log is permanent and Member-readable. Personal finance data must not leak into it. [Glossary](../../GLOSSARY.md), [issue #27](https://github.com/RAHUL1115/chore-swap/issues/27).
- Signed-in password change already exists; forgotten-password recovery is a separate missing flow. [Password page](../../app/account/password/page.tsx), [change form](../../components/account/change-password-form.tsx), [membership exclusions](../specs/02-households-and-invites.md).
- The inspected application and migrations have no finance, billing or gamification subsystem. These are new capabilities rather than gateway-only additions. [Application sources](../../app), [database migrations](../../supabase/migrations), [package dependencies](../../package.json).

## Candidate capabilities and questions

| Capability from #27 | Already established | Information needed before specification |
| --- | --- | --- |
| Password recovery | Only a person may regain access to their own Account | Mail sender, production domain/redirects, email templates, expired/reused links, rate-limit UX, post-recovery session behavior |
| Leave/remove Members | Consider both actions and the last Member | Removal approval rules, last-Member behavior; outstanding Chores, requests, expenses and balances; departed Member visibility; rejoining identity |
| Recurring Chores | Reduce repeated weekly setup | Daily/weekly/monthly scope; Household timezone; start/end; generation horizon; overdue catch-up; edit one/future occurrences; pause/delete; holiday/absence behavior |
| Rotation | Consider alongside recurrence | Ordered versus Effort-based assignment; eligible Members; joining/leaving; skipping; advancement on due date versus completion; manual overrides and effect on later assignments |
| One-way cover | No reciprocal Chore required | Targeted recipient versus open request; explicit acceptance; expiry; cancellation/stale rules; interaction with pending swaps; same-week constraint; Activity log wording |
| Shared expenses | Splits and balances; Pro purchase equally split by default with editable shares | Currency/units; payer and participants; equal/custom split types; rounding; edit/delete policy; settlement confirmation/disputes; departed Members; balance visibility |
| Personal finance | Separate private manual entries/categories/budgets; optional shared-expense copying | Include now or later; budget periods; own share versus whole payment when copying; duplicate prevention; edits after copying; private exports/deletion |
| Receipt autofill | Editable enhancement only | Include now or later; acceptable files; extraction fields; storage/retention; provider data handling; accuracy expectations and mandatory review; processing budget |
| Gamification | Opt-in weekly shared goal; possible badges/Effort points/rewards; avoid shame | Household versus individual consent; goal definition; timezone/reset; corrections/deletions; award once; opt-out behavior; accessibility/reduced motion |
| Household Pro | One-time Member purchase; verified unlock stays with Household; record shared expense without automatic Member charges | Price/currency; precise free/Pro boundary; duration/updates/usage limits; membership snapshot; interrupted/duplicate purchase; refund policy; downgrade/export behavior |

None of the unresolved behaviors above should be inferred from the issue title or generic provider examples.

## External dependencies researched

### Password recovery and email

Supabase documents password recovery followed by a password update, with redirect configuration relevant to SSR. The exact callback and session flow should follow the chosen recovery approach during specification. [Password authentication](https://supabase.com/docs/guides/auth/passwords).

Supabase supports reset-password email templates and configured redirect URLs. Existing account confirmation settings do not establish that recovery email delivery is configured. [Email templates](https://supabase.com/docs/guides/auth/auth-email-templates).

The default SMTP service is restricted to authorized project-team addresses and currently has a two-email-per-hour limit; Supabase recommends custom SMTP for production. Therefore recovery for real Households needs mail-provider/sender configuration evidence. No provider has been chosen or credentials requested. [SMTP documentation](https://supabase.com/docs/guides/auth/auth-smtp).

### Scheduling

Supabase Cron can schedule database functions/SQL or HTTP calls and exposes job-run records. This is a candidate for recurring generation and payment reconciliation, not a selected design. Hosted enablement, job ownership, batching, concurrency, timezone and retry/catch-up behavior remain to be checked or decided. [Cron documentation](https://supabase.com/docs/guides/cron).

### Payments

The chosen provider is MockGateway's Razorpay-shaped gateway `razorpay-rtnzio`. Public generic docs describe init, hosted checkout and verification, but gateway-specific authentication/schema may vary. The supplied per-gateway document redirects to login in an unauthenticated request. Public documentation cannot establish that separate secrets are required or unnecessary for this configured gateway. [API reference](https://mockgateway.com/docs/gateways/init-and-verify-endpoints), [template configuration](https://mockgateway.com/docs/gateways/create-from-a-template).

Details and evidence are maintained in [MockGateway research](mockgateway.md). Read the [integration options](payment-integration-options.md) as a proposal only.

## Cross-feature dependencies to resolve

1. Membership lifecycle affects Chore rotation, request recipients, expense participants, financial history and payment-in-progress behavior.
2. Part 2's proposed Pro purchase record depends on shared-expense behavior. Part 1 finance can be investigated and specified independently of payment integration; if shared expenses are deferred, revisit that dependency before Part 2.
3. Weekly goals and recurrence require an agreed calendar/timezone model; personal budgets may use different periods.
4. Pro's free/paid boundary depends on feature selection; server enforcement and what happens to existing data at a limit depend on that boundary.
5. Personal entries require Account-only privacy, distinct from the Household-visible Activity log and realtime streams.
6. Demo households need an explicit story for each selected feature: sample data, simulation, guided-tour impact and reset behavior.

## Delivery and operating information to collect

These are product/operational questions, not invented service commitments:

- Audience: roommates, families or both; real Households versus interview demonstration; expected Household size.
- Delivery: desired date, available engineering/design time, included capabilities and explicit deferrals.
- Expected usage: active Households, simultaneous sessions, Chores/expenses per Household, retention and file-storage needs if receipts are included.
- Capacity evidence: representative reads, realtime connections, concurrent Household writes, scheduled-job catch-up and payment verification volume.
- Operating budget: application/database, email, scheduling, receipt processing and monitoring. Provider plan/configuration evidence is needed before costing.
- Ownership: who reviews failed jobs, uncertain payments, support requests and incidents; what recovery time and data-loss tolerance are acceptable.
- Rollout: demo/test environment, migrations/backfills, staged release, rollback, backup/restore evidence and handling existing Households.
- Results: agree a primary adoption/usefulness metric and reliability measures after audience and scope selection. No metric target is approved yet.

