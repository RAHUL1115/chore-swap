-- S5-T5 (#46) fix: schedules.weekdays' check called private.weekdays_canonical,
-- which roles without the private schema (the service role writing Schedules
-- directly) can't execute, so their inserts and updates failed. The check is
-- now inline, and a trigger keeps the set ascending without repeats.

alter table public.schedules
  drop constraint schedules_weekdays,
  add constraint schedules_weekdays check (
    cardinality(weekdays) between 1 and 7
    and array_position(weekdays, null) is null
    and weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]
  );

drop function private.weekdays_canonical(smallint[]);

-- Inserted without weekdays (seed_demo, Spec 4 code): the start date's
-- weekday. Otherwise stored ascending, each weekday once.
create or replace function private.schedules_default_weekdays()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.weekdays is null then
    new.weekdays := array[extract(isodow from new.starts_on)::smallint];
  else
    new.weekdays := (select array_agg(distinct d order by d) from unnest(new.weekdays) d);
  end if;
  return new;
end;
$$;

drop trigger schedules_default_weekdays on public.schedules;
create trigger schedules_default_weekdays
  before insert or update of weekdays on public.schedules
  for each row execute function private.schedules_default_weekdays();

revoke execute on all functions in schema private from public, anon, authenticated;
