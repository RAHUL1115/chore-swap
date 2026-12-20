-- Spec 5 (#29), S5-T10 (#51): badges.
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: badges").
--
-- Household Pro recognises two kinds of help, with no rankings, streaks or
-- anything taken away as punishment:
-- - cover_taken: the recipient of an accepted Cover request (awarded on
--   acceptance; one per request).
-- - recurring_done: the Assignee who completes a recurring Chore (one made by
--   a Schedule; one per Chore and Assignee).
-- A badge is unique per qualifying action and recipient. Eligibility is
-- recalculated by triggers on chores and swap_requests, so every writer
-- (undo, deletion, restoration, future skip code) is covered: an ineligible
-- badge gets revoked_at, and becoming eligible again clears it on the SAME
-- row (awarded_at and seen_at kept), so redo or restore is never a repeat award.
-- - New awards need Household Pro at the qualifying action itself (the
--   completion or the acceptance); restoring or recalculating never creates a
--   badge for something done before the upgrade. Revocation and reactivation
--   of existing badges run regardless.
-- - No Activity log entries: a "badge revoked" record would feel punitive.
-- - Only the recipient sees a badge (RLS via can_act_as, which also covers the
--   Demo owner viewing as a Demo member). The recipient's one-time moment is
--   claimed atomically by claim_badge_moments (seen_at), honouring
--   celebration_preferences in the app; a moment claimed while celebrations
--   are off is simply consumed.
-- - Rows created by an INSERT of already-done or already-accepted data (only
--   the Demo seed does that) start as seen, so opening the Demo shows no
--   backlog. Demo reset hard-deletes chores and requests: badges cascade.
-- Decided with Codex (gpt-6.3-astra).

create table public.badges (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid not null,
  kind text not null check (kind in ('cover_taken', 'recurring_done')),
  chore_id uuid not null,
  request_id uuid,
  awarded_at timestamptz not null default now(),
  revoked_at timestamptz,
  seen_at timestamptz,
  constraint badges_request_shape check ((kind = 'cover_taken') = (request_id is not null)),
  constraint badges_member_fk foreign key (household_id, member_id)
    references public.members (household_id, id) on delete cascade deferrable initially deferred,
  constraint badges_chore_fk foreign key (household_id, chore_id)
    references public.chores (household_id, id) on delete cascade,
  constraint badges_request_fk foreign key (household_id, request_id)
    references public.swap_requests (household_id, id) on delete cascade
);

comment on table public.badges is
  'Positive recognition (Household Pro). Written only by triggers on chores and swap_requests, and claim_badge_moments (seen_at).';
comment on column public.badges.revoked_at is
  'Set while the qualifying action no longer stands (undone or deleted); cleared on the same row when it stands again.';

create unique index badges_one_per_completion on public.badges (chore_id, member_id) where kind = 'recurring_done';
create unique index badges_one_per_cover on public.badges (request_id, member_id) where kind = 'cover_taken';
create index badges_member_idx on public.badges (member_id);

alter table public.badges enable row level security;
revoke insert, update, delete, truncate on public.badges from anon, authenticated;
grant select on public.badges to authenticated;

create policy badges_select on public.badges
  for select to authenticated using (public.can_act_as(member_id));

-- Recalculates a Chore's badges after any change, and awards a recurring
-- completion when it happens (Pro only).
create function private.badges_after_chore()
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
     and (tg_op = 'INSERT' or not old.done)
     and private.household_has_pro(new.household_id) then
    insert into public.badges (household_id, member_id, kind, chore_id, seen_at)
    values (new.household_id, new.assignee_id, 'recurring_done', new.id,
            case when tg_op = 'INSERT' then now() end)
    on conflict (chore_id, member_id) where kind = 'recurring_done' do nothing;
  end if;
  return null;
end;
$$;

create trigger chores_badges
  after insert or update of done, deleted_at, assignee_id, schedule_id on public.chores
  for each row execute function private.badges_after_chore();

-- Awards the recipient of a Cover request when it is accepted (Pro only).
create function private.badges_after_cover()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'accepted' and (tg_op = 'INSERT' or old.status <> 'accepted')
     and private.household_has_pro(new.household_id) then
    insert into public.badges (household_id, member_id, kind, chore_id, request_id, revoked_at, seen_at)
    select new.household_id, new.recipient_id, 'cover_taken', new.offered_chore_id, new.id,
           case when c.deleted_at is not null then now() end,
           case when tg_op = 'INSERT' then now() end
    from public.chores c
    where c.id = new.offered_chore_id
    on conflict (request_id, member_id) where kind = 'cover_taken' do nothing;
  end if;
  return null;
end;
$$;

create trigger swap_requests_badges
  after insert or update of status on public.swap_requests
  for each row when (new.kind = 'cover')
  execute function private.badges_after_cover();

-- Claims the acting Member's unseen, standing badges for their one-time
-- moment, on any device: returns them (with the Chore's name) and marks them
-- seen, so a second call or another device gets []. Codes: not_allowed.
create function public.claim_badge_moments(p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_claimed jsonb;
begin
  v_actor := private.act_as(p_actor);
  with claimed as (
    update public.badges b set seen_at = now()
    where b.member_id = v_actor.id and b.seen_at is null and b.revoked_at is null
    returning b.id, b.kind, b.chore_id, b.request_id, b.awarded_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'kind', x.kind, 'chore_id', x.chore_id, 'request_id', x.request_id,
           'awarded_at', x.awarded_at, 'chore_name', c.name)
         order by x.awarded_at), '[]'::jsonb)
  into v_claimed
  from claimed x
  join public.chores c on c.id = x.chore_id;
  return v_claimed;
end;
$$;

revoke execute on function public.claim_badge_moments(uuid) from public, anon;
grant execute on function public.claim_badge_moments(uuid) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
