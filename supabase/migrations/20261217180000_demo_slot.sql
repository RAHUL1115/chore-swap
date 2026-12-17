-- Spec 3: your Demo member. Demo members get a fixed slot (you, dev, priya,
-- sam); the "you" member carries the owner's display name; seeding and reset
-- find Demo members by slot; the sample request history gains "you → Sam
-- declined" and "Priya → you pending".
-- Design: docs/specs/01-database-design.md ("Spec 3 decisions");
-- data: docs/specs/03-first-run.md ("Your Demo member", "Sample data").

-- 1. The slot.
alter table public.members
  add column demo_slot text check (demo_slot in ('you', 'dev', 'priya', 'sam'));

create unique index members_one_per_demo_slot
  on public.members (household_id, demo_slot)
  where demo_slot is not null;

-- 2. The owner's name for the "you" Demo member: their display name from
-- user metadata, trimmed to 30 characters, or "You" if there is none.
create function private.owner_display_name(p_owner uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    nullif(btrim(left(btrim(u.raw_user_meta_data ->> 'display_name'), 30)), ''),
    'You')
  from (select 1) as one
  left join auth.users u on u.id = p_owner;
$$;

-- 3. Convert existing demos without reseeding: fill the slots (by name, which
-- spec 1 fixed, falling back to the fixed colour key), then rename a "you"
-- member still called Maya to its owner's display name.
update public.members m
set demo_slot = coalesce(
  case m.display_name when 'Maya' then 'you' when 'Dev' then 'dev'
                      when 'Priya' then 'priya' when 'Sam' then 'sam' end,
  case m.colour when 'm1' then 'you' when 'm2' then 'dev'
                when 'm3' then 'priya' when 'm4' then 'sam' end)
from public.households h
where h.id = m.household_id and h.is_demo and m.demo_slot is null;

update public.members m
set display_name = private.owner_display_name(h.owner)
from public.households h
where h.id = m.household_id and h.is_demo
  and m.demo_slot = 'you' and m.display_name = 'Maya';

-- 4. Every Member of a Demo household has a slot; nobody else has one.
create function private.check_member_demo_slot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select h.is_demo from public.households h where h.id = new.household_id)
     is distinct from (new.demo_slot is not null) then
    raise exception 'invalid_demo_slot';
  end if;
  return new;
end;
$$;

create trigger members_check_demo_slot
before insert or update of household_id, demo_slot on public.members
for each row execute function private.check_member_demo_slot();

do $$
begin
  if exists (
    select 1 from public.members m join public.households h on h.id = m.household_id
    where h.is_demo is distinct from (m.demo_slot is not null)
  ) then
    raise exception 'demo_slot conversion left a Member without the right slot';
  end if;
end;
$$;

-- 5. Seeding by slot, with the new request history.
create or replace function private.seed_demo(p_household uuid, p_today date, p_owner uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_monday date := private.demo_week_start(p_today);
  v_you public.members;
  v_dev uuid;
  v_priya uuid;
  v_sam uuid;
  v_mop public.chores;
  v_windows public.chores;
  v_bins public.chores;
  v_balcony public.chores;
  v_oven public.chores;
  v_towels public.chores;
  v_accepted uuid;
  v_declined uuid;
  v_pending uuid;
  v_priyas uuid;
begin
  select * into v_you from public.members where household_id = p_household and demo_slot = 'you';
  select id into v_dev from public.members where household_id = p_household and demo_slot = 'dev';
  select id into v_priya from public.members where household_id = p_household and demo_slot = 'priya';
  select id into v_sam from public.members where household_id = p_household and demo_slot = 'sam';
  if v_you.id is null or v_dev is null or v_priya is null or v_sam is null then
    raise exception 'demo_members_missing';
  end if;

  -- Chores, as they stand after the request history (weekday offsets from Monday).
  insert into public.chores (household_id, name, room, notes, due_date, effort, assignee_id, done)
  select p_household, s.name, s.room, s.notes, v_monday + s.day, s.effort, s.assignee, s.done
  from (values
    ('Clean bathroom',     'Bathroom',    'incl. shower screen', 5, 3, v_you.id, false),
    ('Take out bins',      'Outdoors',    null,                  4, 1, v_you.id, false),
    ('Water plants',       'Living room', null,                  1, 1, v_you.id, true),
    ('Grocery run',        'Other',       null,                  0, 2, v_you.id, true),
    ('Vacuum',             'Living room', null,                  3, 2, v_dev,    false),
    ('Wipe counters',      'Kitchen',     null,                  4, 1, v_dev,    false),
    ('Wash dishes',        'Kitchen',     null,                  1, 2, v_dev,    true),
    ('Wash towels',        'Bathroom',    null,                  6, 2, v_dev,    false),
    ('Mop kitchen',        'Kitchen',     null,                  4, 3, v_priya,  false),
    ('Take out recycling', 'Outdoors',    null,                  0, 1, v_priya,  true),
    ('Dust living room',   'Living room', null,                  2, 1, v_priya,  false),
    ('Clean oven',         'Kitchen',     null,                  5, 3, v_sam,    false),
    ('Clean windows',      'Living room', null,                  3, 2, v_sam,    false),
    ('Sweep balcony',      'Outdoors',    null,                  0, 1, v_sam,    false),
    ('Clean fridge',       'Kitchen',     null,                  6, 2, null,     false),
    ('Descale kettle',     'Kitchen',     null,                  3, 1, null,     false)
  ) as s (name, room, notes, day, effort, assignee, done);

  select * into v_mop from public.chores where household_id = p_household and name = 'Mop kitchen';
  select * into v_windows from public.chores where household_id = p_household and name = 'Clean windows';
  select * into v_bins from public.chores where household_id = p_household and name = 'Take out bins';
  select * into v_balcony from public.chores where household_id = p_household and name = 'Sweep balcony';
  select * into v_oven from public.chores where household_id = p_household and name = 'Clean oven';
  select * into v_towels from public.chores where household_id = p_household and name = 'Wash towels';

  -- Accepted: Sam asked Priya to swap Mop kitchen for Clean windows.
  -- Snapshots are as sent (before the swap). Sam 7 -> 6, Priya 4 -> 5.
  insert into public.swap_requests (
    household_id, sender_id, recipient_id, offered_chore_id, requested_chore_id,
    offered_snapshot, requested_snapshot, status, totals, created_at, resolved_at, resolved_by
  ) values (
    p_household, v_sam, v_priya, v_mop.id, v_windows.id,
    private.chore_snapshot(v_mop) || jsonb_build_object('assignee_id', v_sam),
    private.chore_snapshot(v_windows) || jsonb_build_object('assignee_id', v_priya),
    'accepted',
    '{"sender": {"before": 7, "after": 6}, "recipient": {"before": 4, "after": 5}}',
    now() - interval '12 minutes', now() - interval '8 minutes', v_priya
  ) returning id into v_accepted;

  -- Declined: you asked Sam to swap Take out bins for Sweep balcony.
  insert into public.swap_requests (
    household_id, sender_id, recipient_id, offered_chore_id, requested_chore_id,
    offered_snapshot, requested_snapshot, status, created_at, resolved_at, resolved_by
  ) values (
    p_household, v_you.id, v_sam, v_bins.id, v_balcony.id,
    private.chore_snapshot(v_bins), private.chore_snapshot(v_balcony),
    'declined',
    now() - interval '10 minutes', now() - interval '6 minutes', v_sam
  ) returning id into v_declined;

  -- Pending: Sam asked Dev to swap Clean oven for Wash towels.
  insert into public.swap_requests (
    household_id, sender_id, recipient_id, offered_chore_id, requested_chore_id,
    offered_snapshot, requested_snapshot, status, created_at
  ) values (
    p_household, v_sam, v_dev, v_oven.id, v_towels.id,
    private.chore_snapshot(v_oven), private.chore_snapshot(v_towels),
    'pending',
    now() - interval '4 minutes'
  ) returning id into v_pending;

  -- Pending: Priya asked you to swap Mop kitchen for Take out bins.
  -- If you accept, you 7 -> 9 and Priya 5 -> 3.
  insert into public.swap_requests (
    household_id, sender_id, recipient_id, offered_chore_id, requested_chore_id,
    offered_snapshot, requested_snapshot, status, created_at
  ) values (
    p_household, v_priya, v_you.id, v_mop.id, v_bins.id,
    private.chore_snapshot(v_mop), private.chore_snapshot(v_bins),
    'pending',
    now() - interval '2 minutes'
  ) returning id into v_priyas;

  -- Matching Activity log entries, oldest first so the ids follow the times.
  perform private.write_activity(p_household, v_sam, 'swap_requested',
    'Sam asked Priya to swap Mop kitchen for Clean windows',
    p_chore => v_mop.id, p_request => v_accepted,
    p_created_at => now() - interval '12 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_you.id, 'swap_requested',
    v_you.display_name || ' asked Sam to swap Take out bins for Sweep balcony',
    p_chore => v_bins.id, p_request => v_declined,
    p_created_at => now() - interval '10 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_priya, 'swap_accepted',
    'Priya accepted Sam''s swap: Mop kitchen for Clean windows',
    p_chore => v_mop.id, p_request => v_accepted,
    p_changes => jsonb_build_object(
      'Mop kitchen', jsonb_build_object('assignee_id', jsonb_build_object('old', v_sam, 'new', v_priya)),
      'Clean windows', jsonb_build_object('assignee_id', jsonb_build_object('old', v_priya, 'new', v_sam))),
    p_created_at => now() - interval '8 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_sam, 'swap_declined',
    'Sam declined ' || v_you.display_name || '''s swap: Take out bins for Sweep balcony',
    p_chore => v_bins.id, p_request => v_declined,
    p_created_at => now() - interval '6 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_sam, 'swap_requested',
    'Sam asked Dev to swap Clean oven for Wash towels',
    p_chore => v_oven.id, p_request => v_pending,
    p_created_at => now() - interval '4 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_priya, 'swap_requested',
    'Priya asked ' || v_you.display_name || ' to swap Mop kitchen for Take out bins',
    p_chore => v_mop.id, p_request => v_priyas,
    p_created_at => now() - interval '2 minutes', p_actor_account => p_owner);
end;
$$;

-- 6. create_my_demo: the "you" Demo member is named after the owner.
create or replace function public.create_my_demo(p_today date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_household uuid;
begin
  if v_owner is null then
    raise exception 'not_allowed';
  end if;
  perform private.check_today(p_today);

  insert into public.households (name, is_demo, owner)
  values ('Demo household', true, v_owner)
  on conflict (owner) where is_demo do nothing
  returning id into v_household;

  if v_household is null then
    select id into v_household from public.households where owner = v_owner and is_demo;
    return v_household;
  end if;

  insert into public.members (household_id, display_name, colour, demo_slot)
  values (v_household, private.owner_display_name(v_owner), 'm1', 'you'),
         (v_household, 'Dev', 'm2', 'dev'),
         (v_household, 'Priya', 'm3', 'priya'),
         (v_household, 'Sam', 'm4', 'sam');

  perform private.seed_demo(v_household, p_today, v_owner);
  return v_household;
end;
$$;

revoke execute on function public.create_my_demo(date) from public, anon;
grant execute on function public.create_my_demo(date) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
