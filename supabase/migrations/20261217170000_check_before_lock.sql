-- Check permission before taking a Household's lock, so a caller who merely
-- holds another Household's Member id (or Household id) can't lock it, even
-- briefly. The check runs again under the lock, where it counts.

create or replace function private.act_as(p_actor uuid)
returns public.members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household uuid;
  v_member public.members;
begin
  if not public.can_act_as(p_actor) then
    raise exception 'not_allowed';
  end if;
  select household_id into v_household from public.members where id = p_actor;
  if v_household is null then
    raise exception 'not_allowed';
  end if;
  perform private.lock_household(v_household);
  if not public.can_act_as(p_actor) then
    raise exception 'not_allowed';
  end if;
  select * into v_member from public.members where id = p_actor;
  return v_member;
end;
$$;

create or replace function public.reset_demo(p_household uuid, p_today date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household public.households;
begin
  perform private.check_today(p_today);
  if not exists (
    select 1 from public.households
    where id = p_household and is_demo and owner = (select auth.uid())
  ) then
    raise exception 'not_allowed';
  end if;
  v_household := private.lock_household(p_household);
  if not v_household.is_demo or v_household.owner is distinct from auth.uid() then
    raise exception 'not_allowed';
  end if;

  delete from public.activity where household_id = p_household;
  delete from public.swap_requests where household_id = p_household;
  delete from public.chores where household_id = p_household;

  perform private.seed_demo(p_household, p_today, v_household.owner);
  perform private.write_activity(p_household, null, 'demo_reset', 'Demo reset',
    p_actor_account => v_household.owner);
end;
$$;
