-- Spec 4, S4-T8 follow-up: deleting a Household (e.g. an Account's Demo
-- household when the Account is deleted) cascades to its Members and, two
-- levels down, to expense Shares, revisions and consents. Their foreign keys
-- to members are checked at commit instead of mid-cascade, so the delete
-- goes through. Members are otherwise never deleted (leaving is soft), so
-- nothing else changes.
alter table public.expenses alter constraint expenses_payer_fk deferrable initially deferred;
alter table public.expense_shares alter constraint expense_shares_member_fk deferrable initially deferred;
alter table public.expense_revisions alter constraint expense_revisions_actor_fk deferrable initially deferred;
alter table public.expense_proposals alter constraint expense_proposals_payer_fk deferrable initially deferred;
alter table public.expense_consents alter constraint expense_consents_member_fk deferrable initially deferred;
