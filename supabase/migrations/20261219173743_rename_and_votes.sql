-- Spec 4, S4-T3: renaming a Household and collective votes.
-- * Any current Member renames a real Household (household_renamed).
-- * One approval process for every collective decision: a proposal with a
--   snapshot of its eligible voters (proposal_votes, one row each), one vote
--   per person, the proposer's yes counted at once, seven-day expiry, no
--   implied consent, closed by any membership change, and rechecked when the
--   result is applied.
-- * Kinds and thresholds:
--     time_zone  more than half of the current Members; applying sets households.time_zone
--     removal    a reason; the subject can't vote; more than half of the other
--                Members; needs at least three Members (one of two can never
--                remove the other)
--     archive / restore  every current Member. The kinds and the threshold are
--                here; S4-T4 adds the public proposing functions and the apply
--                step (private.apply_archive_vote).
-- * Proposals and outcomes go in the Activity log and notify the Members
--   concerned (including the subject of a removal, even after removal).
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions: rename and votes").

-- ---------------------------------------------------------------------------
-- Household time zone (S4-T5 owns first selection; null = UTC fallback)
-- ---------------------------------------------------------------------------

alter table public.households add column if not exists time_zone text;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.proposals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  kind text not null check (kind in ('time_zone', 'removal', 'archive', 'restore')),
  proposed_by uuid not null,
  -- Removal only: the Member to remove, and why (1–200 characters).
  subject_id uuid,
  reason text check (char_length(reason) between 1 and 200 and reason = btrim(reason)),
  -- Time zone only: the IANA zone proposed.
  time_zone text,
  -- Snapshot when proposed: how many may vote and how many yes votes pass it.
  voters integer not null check (voters > 0),
  needed integer not null check (needed between 1 and voters),
  status text not null default 'open'
    check (status in ('open', 'passed', 'rejected', 'expired', 'invalidated', 'withdrawn')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  resolved_at timestamptz,
  constraint proposals_household_id_id unique (household_id, id),
  constraint proposals_proposer_in_household foreign key (household_id, proposed_by)
    references public.members (household_id, id),
  constraint proposals_subject_in_household foreign key (household_id, subject_id)
    references public.members (household_id, id),
  constraint proposals_removal_fields check ((kind = 'removal') = (subject_id is not null and reason is not null)),
  constraint proposals_time_zone_fields check ((kind = 'time_zone') = (time_zone is not null)),
  constraint proposals_resolved check ((status = 'open') = (resolved_at is null))
);

-- One open vote per kind (per subject for removals).
create unique index proposals_one_open on public.proposals
  (household_id, kind, coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status = 'open';
create index proposals_household_idx on public.proposals (household_id, created_at desc);

-- The eligible voters, snapshot when proposed. vote: null = not voted yet.
create table public.proposal_votes (
  proposal_id uuid not null,
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid not null,
  vote boolean,
  voted_at timestamptz,
  primary key (proposal_id, member_id),
  constraint proposal_votes_proposal foreign key (household_id, proposal_id)
    references public.proposals (household_id, id) on delete cascade,
  constraint proposal_votes_member foreign key (household_id, member_id)
    references public.members (household_id, id),
  constraint proposal_votes_voted check ((vote is null) = (voted_at is null))
);

create index proposal_votes_household_idx on public.proposal_votes (household_id);

alter table public.proposals enable row level security;
alter table public.proposal_votes enable row level security;
create policy proposals_select on public.proposals
  for select to authenticated using (public.can_see_household(household_id));
create policy proposal_votes_select on public.proposal_votes
  for select to authenticated using (public.can_see_household(household_id));
revoke all on public.proposals, public.proposal_votes from anon, authenticated;
grant select on public.proposals, public.proposal_votes to authenticated;

insert into public.activity_kinds (kind) values
  ('household_renamed'), ('vote_proposed'), ('vote_passed'), ('vote_rejected'), ('vote_expired'),
  ('vote_invalidated'), ('vote_withdrawn'), ('time_zone_changed'), ('member_removed')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Rename
-- ---------------------------------------------------------------------------

create function public.rename_household(p_actor uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_old text;
  v_name text := btrim(p_name);
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_real_member(p_actor);
  if v_name is null or char_length(v_name) not between 1 and 60 then
    raise exception 'invalid_name';
  end if;
  select name into v_old from public.households where id = v_actor.household_id;
  if v_old = v_name then
    return;
  end if;
  update public.households set name = v_name where id = v_actor.household_id;
  v_summary := v_actor.display_name || ' renamed ' || v_old || ' to ' || v_name;
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'household_renamed', v_summary);
  perform private.notify_members(v_actor.household_id, 'household_renamed', v_summary, v_activity, v_actor.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Votes: helpers
-- ---------------------------------------------------------------------------

-- Yes votes needed out of p_voters eligible voters (lib/rules/votes.ts mirrors it).
create function private.votes_needed(p_kind text, p_voters integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case when p_kind in ('archive', 'restore') then p_voters else p_voters / 2 + 1 end;
$$;

-- What the proposal would do, as a phrase: "changing the time zone to Asia/Kolkata".
create function private.proposal_phrase(p_proposal public.proposals)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case p_proposal.kind
    when 'time_zone' then 'changing the time zone to ' || p_proposal.time_zone
    when 'removal' then 'removing ' || (select display_name from public.members where id = p_proposal.subject_id)
    when 'archive' then 'archiving ' || (select name from public.households where id = p_proposal.household_id)
    when 'restore' then 'restoring ' || (select name from public.households where id = p_proposal.household_id)
  end;
$$;

-- Closes an open proposal with an outcome: status, Activity log entry and a
-- notice to every current Member (and the subject of a removal, wherever they
-- are now). p_actor may be null (expiry, membership change).
create function private.close_proposal(
  p_proposal public.proposals,
  p_status text,
  p_actor uuid,
  p_summary text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text := 'vote_' || p_status;
  v_activity bigint;
  v_data jsonb := jsonb_build_object('proposal_id', p_proposal.id);
  v_subject public.members;
begin
  update public.proposals set status = p_status, resolved_at = now() where id = p_proposal.id;
  v_activity := private.write_activity(p_proposal.household_id, p_actor, v_kind, p_summary);
  perform private.notify_members(p_proposal.household_id, v_kind, p_summary, v_activity, p_actor, v_data);
  if p_proposal.subject_id is not null then
    select * into v_subject from public.members where id = p_proposal.subject_id;
    if v_subject.left_at is not null and v_subject.account_id is not null then
      perform private.notify(p_proposal.household_id, v_subject.account_id, v_kind, p_summary, v_activity, v_data);
    end if;
  end if;
  return v_activity;
end;
$$;

-- Records every open proposal of the Household that is past its seven days as
-- expired. Called under the Household lock by every vote function.
create function private.expire_proposals(p_household uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_proposal public.proposals;
begin
  for v_proposal in
    select * from public.proposals
    where household_id = p_household and status = 'open' and expires_at <= now()
    order by created_at
  loop
    perform private.close_proposal(v_proposal, 'expired', null,
      'The vote on ' || private.proposal_phrase(v_proposal) || ' expired');
  end loop;
end;
$$;

-- Removal's effect on the Member: their membership ends. S4-T4 replaces this
-- with the full departure transaction (requests, Chores, Rotations, Invites).
create function private.end_membership(p_member uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.members set left_at = now(), left_reason = p_reason
  where id = p_member and left_at is null;
  -- Their outstanding Invites stop working.
  update public.invites set cancelled_at = now()
  where created_by = p_member and used_at is null and cancelled_at is null and expires_at > now();
end;
$$;

-- Archive and restore: S4-T4 applies them. Until then a passed vote changes nothing.
create function private.apply_archive_vote(p_proposal public.proposals)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  null;
end;
$$;

-- Applies a proposal that reached its yes votes, after checking again that it
-- still may: every yes voter is a current Member, the removal's subject is
-- still a current Member of a Household of three or more, and the zone exists.
-- If not, the proposal is closed as invalidated instead. Returns the status.
create function private.apply_proposal(p_proposal public.proposals, p_actor uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yes integer;
  v_subject public.members;
  v_household public.households;
  v_phrase text := private.proposal_phrase(p_proposal);
  v_activity bigint;
  v_summary text;
begin
  select count(*) into v_yes
  from public.proposal_votes v join public.members m on m.id = v.member_id
  where v.proposal_id = p_proposal.id and v.vote and m.left_at is null;
  select * into v_household from public.households where id = p_proposal.household_id;

  if v_yes < p_proposal.needed
     or (p_proposal.kind = 'removal' and (
           not exists (select 1 from public.members where id = p_proposal.subject_id and left_at is null)
           or (select count(*) from public.members where household_id = p_proposal.household_id and left_at is null) < 3))
     or (p_proposal.kind = 'time_zone'
         and not exists (select 1 from pg_catalog.pg_timezone_names where name = p_proposal.time_zone)) then
    perform private.close_proposal(p_proposal, 'invalidated', p_actor,
      'The vote on ' || v_phrase || ' was cancelled: it no longer applies');
    return 'invalidated';
  end if;

  perform private.close_proposal(p_proposal, 'passed', p_actor, 'The vote on ' || v_phrase || ' passed');

  case p_proposal.kind
    when 'time_zone' then
      update public.households set time_zone = p_proposal.time_zone where id = p_proposal.household_id;
      v_summary := 'The time zone changed to ' || p_proposal.time_zone;
      v_activity := private.write_activity(p_proposal.household_id, p_actor, 'time_zone_changed', v_summary);
      perform private.notify_members(p_proposal.household_id, 'time_zone_changed', v_summary, v_activity, p_actor);
    when 'removal' then
      select * into v_subject from public.members where id = p_proposal.subject_id;
      perform private.end_membership(v_subject.id, 'removed');
      v_summary := v_subject.display_name || ' was removed from ' || v_household.name || ' by vote';
      v_activity := private.write_activity(p_proposal.household_id, p_actor, 'member_removed', v_summary);
      perform private.notify_members(p_proposal.household_id, 'member_removed', v_summary, v_activity, p_actor);
      if v_subject.account_id is not null then
        perform private.notify(p_proposal.household_id, v_subject.account_id, 'member_removed',
          'You were removed from ' || v_household.name || ' by vote. Reason given: ' || p_proposal.reason,
          v_activity, jsonb_build_object('proposal_id', p_proposal.id));
      end if;
    else
      perform private.apply_archive_vote(p_proposal);
  end case;
  return 'passed';
end;
$$;

-- Counts the votes and closes the proposal once it has passed (and applies
-- it) or can no longer pass. Returns the status.
create function private.settle_proposal(p_proposal uuid, p_actor uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_proposal public.proposals;
  v_yes integer;
  v_no integer;
begin
  select * into v_proposal from public.proposals where id = p_proposal;
  if v_proposal.status <> 'open' then
    return v_proposal.status;
  end if;
  select count(*) filter (where vote), count(*) filter (where not vote)
  into v_yes, v_no
  from public.proposal_votes where proposal_id = p_proposal;

  if v_yes >= v_proposal.needed then
    return private.apply_proposal(v_proposal, p_actor);
  end if;
  if v_yes + (v_proposal.voters - v_yes - v_no) < v_proposal.needed then
    perform private.close_proposal(v_proposal, 'rejected', p_actor,
      'The vote on ' || private.proposal_phrase(v_proposal) || ' was rejected');
    return 'rejected';
  end if;
  return 'open';
end;
$$;

-- Opens a proposal for the acting Member (already locked): snapshots the
-- eligible voters (current Members, minus a removal's subject), records the
-- proposer's yes, logs and notifies, then settles it (a sole voter passes it
-- at once). Returns {id, status}.
create function private.open_proposal(
  p_actor public.members,
  p_kind text,
  p_subject uuid default null,
  p_reason text default null,
  p_time_zone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_proposal public.proposals;
  v_voters integer;
  v_summary text;
  v_activity bigint;
begin
  perform private.expire_proposals(p_actor.household_id);

  select count(*) into v_voters from public.members
  where household_id = p_actor.household_id and left_at is null and account_id is not null
    and id is distinct from p_subject;

  begin
    insert into public.proposals (household_id, kind, proposed_by, subject_id, reason, time_zone, voters, needed)
    values (p_actor.household_id, p_kind, p_actor.id, p_subject, p_reason, p_time_zone,
            v_voters, private.votes_needed(p_kind, v_voters))
    returning * into v_proposal;
  exception when unique_violation then
    raise exception 'vote_already_open';
  end;

  insert into public.proposal_votes (proposal_id, household_id, member_id)
  select v_proposal.id, p_actor.household_id, m.id from public.members m
  where m.household_id = p_actor.household_id and m.left_at is null and m.account_id is not null
    and m.id is distinct from p_subject;
  update public.proposal_votes set vote = true, voted_at = now()
  where proposal_id = v_proposal.id and member_id = p_actor.id;

  v_summary := p_actor.display_name || ' proposed ' || private.proposal_phrase(v_proposal)
    || coalesce(': ' || p_reason, '');
  v_activity := private.write_activity(p_actor.household_id, p_actor.id, 'vote_proposed', v_summary);
  perform private.notify_members(p_actor.household_id, 'vote_proposed', v_summary, v_activity, p_actor.id,
    jsonb_build_object('proposal_id', v_proposal.id));

  return jsonb_build_object('id', v_proposal.id, 'status', private.settle_proposal(v_proposal.id, p_actor.id));
end;
$$;

-- ---------------------------------------------------------------------------
-- Votes: public functions
-- ---------------------------------------------------------------------------

create function public.propose_time_zone(p_actor uuid, p_time_zone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_zone text := btrim(p_time_zone);
begin
  v_actor := private.act_as_real_member(p_actor);
  if v_zone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = v_zone) then
    raise exception 'invalid_time_zone';
  end if;
  if (select time_zone from public.households where id = v_actor.household_id) = v_zone then
    raise exception 'same_time_zone';
  end if;
  return private.open_proposal(v_actor, 'time_zone', p_time_zone => v_zone);
end;
$$;

create function public.propose_removal(p_actor uuid, p_subject uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_reason text := btrim(p_reason);
begin
  v_actor := private.act_as_real_member(p_actor);
  if p_subject is null or p_subject = v_actor.id or not exists (
    select 1 from public.members
    where id = p_subject and household_id = v_actor.household_id and left_at is null and account_id is not null
  ) then
    raise exception 'invalid_subject';
  end if;
  if v_reason is null or char_length(v_reason) not between 1 and 200 then
    raise exception 'invalid_reason';
  end if;
  if (select count(*) from public.members where household_id = v_actor.household_id and left_at is null) < 3 then
    raise exception 'removal_needs_three';
  end if;
  return private.open_proposal(v_actor, 'removal', p_subject, v_reason);
end;
$$;

-- One vote per eligible voter. Returns {status} (the proposal's status
-- afterwards). A proposal that is no longer open (passed, rejected, expired,
-- invalidated, withdrawn) records nothing and returns {status, closed: true}.
create function public.cast_vote(p_actor uuid, p_proposal uuid, p_yes boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_proposal public.proposals;
  v_ballot public.proposal_votes;
begin
  v_actor := private.act_as_real_member(p_actor);
  if p_yes is null then
    raise exception 'invalid_vote';
  end if;
  if not exists (select 1 from public.proposals where id = p_proposal and household_id = v_actor.household_id) then
    raise exception 'vote_not_found';
  end if;
  perform private.expire_proposals(v_actor.household_id);
  select * into v_proposal from public.proposals where id = p_proposal;
  if v_proposal.status <> 'open' then
    return jsonb_build_object('status', v_proposal.status, 'closed', true);
  end if;

  select * into v_ballot from public.proposal_votes where proposal_id = p_proposal and member_id = v_actor.id;
  if not found then
    raise exception 'not_eligible';
  end if;
  if v_ballot.vote is not null then
    raise exception 'already_voted';
  end if;
  update public.proposal_votes set vote = p_yes, voted_at = now()
  where proposal_id = p_proposal and member_id = v_actor.id;

  return jsonb_build_object('status', private.settle_proposal(p_proposal, v_actor.id));
end;
$$;

-- The proposer withdraws their open proposal. Anything already closed: nothing happens.
create function public.withdraw_proposal(p_actor uuid, p_proposal uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_proposal public.proposals;
begin
  v_actor := private.act_as_real_member(p_actor);
  select * into v_proposal from public.proposals where id = p_proposal and household_id = v_actor.household_id;
  if not found then
    raise exception 'vote_not_found';
  end if;
  if v_proposal.proposed_by <> v_actor.id then
    raise exception 'not_proposer';
  end if;
  perform private.expire_proposals(v_actor.household_id);
  select * into v_proposal from public.proposals where id = p_proposal;
  if v_proposal.status <> 'open' then
    return;
  end if;
  perform private.close_proposal(v_proposal, 'withdrawn', v_actor.id,
    v_actor.display_name || ' withdrew the vote on ' || private.proposal_phrase(v_proposal));
end;
$$;

-- Records expiries for the acting Member's Household (the screen calls it when
-- it shows a vote past its seven days, so the outcome is logged promptly).
create function public.close_expired_votes(p_actor uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
begin
  v_actor := private.act_as_real_member(p_actor);
  perform private.expire_proposals(v_actor.household_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Any membership change closes the Household's open votes
-- ---------------------------------------------------------------------------

create function private.invalidate_proposals_on_member_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_proposal public.proposals;
begin
  for v_proposal in
    select * from public.proposals
    where household_id = new.household_id and status = 'open'
    order by created_at
  loop
    perform private.close_proposal(v_proposal, 'invalidated', null,
      'The vote on ' || private.proposal_phrase(v_proposal) || ' was cancelled because the Members changed');
  end loop;
  return null;
end;
$$;

create trigger members_invalidate_proposals_on_join
  after insert on public.members
  for each row execute function private.invalidate_proposals_on_member_change();
create trigger members_invalidate_proposals_on_change
  after update of left_at on public.members
  for each row when (old.left_at is distinct from new.left_at)
  execute function private.invalidate_proposals_on_member_change();

-- ---------------------------------------------------------------------------
-- Privileges and Realtime
-- ---------------------------------------------------------------------------

revoke execute on function public.rename_household(uuid, text) from public, anon;
grant execute on function public.rename_household(uuid, text) to authenticated;
revoke execute on function public.propose_time_zone(uuid, text) from public, anon;
grant execute on function public.propose_time_zone(uuid, text) to authenticated;
revoke execute on function public.propose_removal(uuid, uuid, text) from public, anon;
grant execute on function public.propose_removal(uuid, uuid, text) to authenticated;
revoke execute on function public.cast_vote(uuid, uuid, boolean) from public, anon;
grant execute on function public.cast_vote(uuid, uuid, boolean) to authenticated;
revoke execute on function public.withdraw_proposal(uuid, uuid) from public, anon;
grant execute on function public.withdraw_proposal(uuid, uuid) to authenticated;
revoke execute on function public.close_expired_votes(uuid) from public, anon;
grant execute on function public.close_expired_votes(uuid) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

alter publication supabase_realtime add table public.proposals, public.proposal_votes;
