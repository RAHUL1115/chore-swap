-- Spec 5 (#29), S5-T10 (#51) review fix: a Chore already done when it is
-- attached to a Schedule (only the Demo seed does this: seed_demo inserts
-- 'Take out recycling' done, then sets its schedule_id) gets its badge too,
-- already seen, like other seeded data. Without it, undo and redo there
-- awarded a fresh, unseen badge. Same function as 20261220012828_badges.sql
-- otherwise. Design: docs/specs/01-database-design.md ("Spec 5 decisions: badges").

create or replace function private.badges_after_chore()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- A completion stands while the Chore is done, not deleted, recurring and
    -- still its recipient's. Only rows whose state flips are written.
    update public.badges b
    set revoked_at = case when b.revoked_at is null then now() end
    where b.chore_id = new.id and b.kind = 'recurring_done'
      and (b.revoked_at is null) <> coalesce(
        new.done and new.deleted_at is null and new.schedule_id is not null and b.member_id = new.assignee_id,
        false);

    -- Taken cover stands while its Chore is not deleted.
    if new.deleted_at is distinct from old.deleted_at then
      update public.badges b
      set revoked_at = case when new.deleted_at is null then null else now() end
      where b.chore_id = new.id and b.kind = 'cover_taken'
        and (b.revoked_at is null) <> (new.deleted_at is null);
    end if;
  end if;

  if new.done and new.deleted_at is null and new.schedule_id is not null and new.assignee_id is not null
     and (tg_op = 'INSERT' or not old.done or old.schedule_id is null)
     and private.household_has_pro(new.household_id) then
    insert into public.badges (household_id, member_id, kind, chore_id, seen_at)
    values (new.household_id, new.assignee_id, 'recurring_done', new.id,
            case when tg_op = 'INSERT' or old.done then now() end)
    on conflict (chore_id, member_id) where kind = 'recurring_done' do nothing;
  end if;
  return null;
end;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
