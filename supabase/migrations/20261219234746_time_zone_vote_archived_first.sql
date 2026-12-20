-- Spec 4 (#28), review fixes follow-up: an archived Household refuses a time
-- zone vote with household_archived (the pause), whether or not a zone was
-- ever chosen; time_zone_not_set is only for active Households.
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions: review fixes").

create or replace function public.propose_time_zone(p_actor uuid, p_time_zone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_zone text := btrim(p_time_zone);
  v_household public.households;
begin
  v_actor := private.act_as_real_member(p_actor);
  if v_zone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = v_zone) then
    raise exception 'invalid_time_zone';
  end if;
  select * into v_household from public.households where id = v_actor.household_id;
  if v_household.archived_at is not null then
    raise exception 'household_archived';
  end if;
  if v_household.time_zone is null then
    -- The first choice is set_household_time_zone's.
    raise exception 'time_zone_not_set';
  end if;
  if v_household.time_zone = v_zone then
    raise exception 'same_time_zone';
  end if;
  return private.open_proposal(v_actor, 'time_zone', p_time_zone => v_zone);
end;
$$;

revoke execute on function public.propose_time_zone(uuid, text) from public, anon;
grant execute on function public.propose_time_zone(uuid, text) to authenticated;
