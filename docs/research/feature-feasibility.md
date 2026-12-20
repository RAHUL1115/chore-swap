# Household Pro feasibility review

19 December 2026 · Discovery for [issue #27](https://github.com/RAHUL1115/chore-swap/issues/27). This is a source review. No live database, payment or load testing was performed. The order reflects proposed product priority. Effort is relative to the current code, including dependencies.

## Part 2 offering

| Priority | Feature | Feasibility and missing work | Check before release |
|---|---|---|---|
| 1 | Custom recurrence | High effort. The [board](../../components/board/use-board-data.ts) reads two weeks of dated Chores. [Creation](../../supabase/migrations/20261217140000_add_chore.sql) validates that window. Store the pattern separately and generate ordinary Chores only for the visible weeks. Start with selected weekdays and every N weeks. | Two concurrent runs and a retry after an outage produce one Chore per occurrence. Preserve the original occurrence key if a Member moves the due date. |
| 1 | Selected Members and rotation | High effort together with recurrence. [Lightest load](../../lib/rules/totals.ts) returns ties and has no rotation history. Keep an ordered list of eligible Members. Apply rotation when generating a Chore, respecting [existing assignment rules](../../supabase/migrations/20261217140100_assign_and_set_done.sql). | Leaving Members receive no new Chores. An empty list has a defined fallback. A swap changes only that occurrence. |
| 1 | Skip once and pause | Medium after recurrence. Store skips and pauses independently of deleted Chores. Decide whether skips advance the turn and what happens to already generated work. | Regeneration cannot recreate a skip, undo a swap or silently remove a pending request. Check [edit cancellation rules](../../lib/rules/edits.ts). |
| 2 | Monthly and category summaries | High from today, moderate once shared expenses exist. Aggregate by Household, expense date and category. Show spending separately from balances and settlements. | Monthly totals reconcile with expense records. Settling a debt adds no spending. |
| 2 | CSV export | Small after expenses. Reuse the same filtered records, paginate large exports, escape spreadsheet formulas and restrict access to current Members. | Export matches the summary across page boundaries and excludes other Households and private spending. |
| 3 | Custom weekly goals, progress and celebration | Moderate. [Weekly totals](../../lib/rules/totals.ts) already provide completed Effort for Chores **due** that week. Start with a free opt-in progress bar and paid configurable targets. Store the Household target and week. | Test undo, edit, delete, restore and week rollover. A refresh should not repeatedly trigger celebration. |
| 3 | Badges, points and agreed rewards | Higher effort for permanent awards. [Completion](../../supabase/migrations/20261217140100_assign_and_set_done.sql) is reversible. Activity records events, but there is no award history or agreed Effort snapshot. Start with a reward description attached to a goal. Defer redeemable points. | Repeated done/undo cannot multiply awards. Define who receives credit for help since a two-way swap alone does not establish that. |
| 4 | Editable receipt autofill | High uncertainty. No upload, extraction or review flow exists. Assess private storage, retention, accuracy and cost per scan before promising any allowance with a one-time price. | A failed scan leaves manual entry available. No expense is saved before review. |

## Part 1 dependencies and gaps

1. **Adminless membership.** The [schema](../../supabase/migrations/20261217130000_base_schema.sql) references Members from Chores, requests and Activity. Deleting rows can break history. Preserve past identity while revoking read, write and invite privileges. Check the last Member, pending requests, outstanding balances, rejoining and cached data on an open tab.
2. **Basic weekly recurrence and rotation.** [Today](../../lib/household/today.ts) comes from the browser. Choose a Household time zone for automatic generation and goals. Give generated work a system identity in Activity. Use a unique series and occurrence key, with bounded batches per Household. Test Sunday/Monday across time zones.
3. **Shared expenses, splits, balances and manual settlement.** No finance tables exist. Record payer, currency, amount in minor units, date, category and participant shares. Require shares to sum to the total with deterministic rounding. Test three-way splits, corrections, partial repayments and departed Members. Separate optional private budgets by Account. Keep private data out of shared Activity, reports and [live updates](../../components/household/live-updates.tsx).
4. **Password recovery.** The [existing password page](../../app/account/password/page.tsx) requires sign-in. A signed-out email request and recovery callback need separate routing and expired-link tests. This can proceed independently.
5. **One-way cover.** The schema requires two distinct Chores per swap. A cover needs one Chore, acceptance and conflict checks across both request types. Test simultaneous cover and swap acceptance. This can wait unless helping badges depend on it.

## Part 2 launch dependency

Checkout needs a current Member of a real Household. The [legacy Admin check](../../supabase/migrations/20261217190000_households_and_invites.sql) would exclude eligible Members. No purchase record, Household entitlement or payment handler exists. Enforce access on the server and in database operations accessible directly to clients. A hidden button alone leaves those operations reachable.

Verify the payment against the expected order, amount, currency and final status. Write the unlock and one linked shared expense together. Include the purchasing Member in the default equal split, allow edits and keep repayments manual. Decide which membership snapshot applies if the roster changes during checkout. Test duplicate callbacks, two checkout attempts, lost notifications, Payer departure and Demo isolation. Keep gateway network calls outside Household database locks.

The [configured gateway contract](mockgateway.md) remains unverified. The mock can demonstrate the flow. Real collection requires a live provider. Price, update coverage, access duration and usage limits remain open.

## Recommended release cut

Lead with scheduling. Include monthly summaries and CSV if the expense ledger is ready. Add configurable goals with a household-chosen reward description before durable badges or points. Track repeat use of schedules and duplicate occurrences per generation run. Reconcile verified purchases against unlocks and linked expenses. Keep receipt scanning outside the initial price.
