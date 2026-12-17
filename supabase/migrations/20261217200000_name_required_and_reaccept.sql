-- Spec 2 follow-up decisions (17 Dec 2026):
-- 1. A person must have a name: no fallback to the email or "Member".
--    create_household and accept_invite raise name_required instead.
-- 2. The person who used an Invite can open it again: accept_invite returns
--    the Household id with no error and writes nothing. Anyone else still
--    gets invite_used.

create or replace function private.account_display_name(p_account uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  select nullif(btrim(left(btrim(u.raw_user_meta_data ->> 'display_name'), 30)), '')
    into v_name
  from auth.users u where u.id = p_account;
  if v_name is null then
    raise exception 'name_required';
  end if;
  return v_name;
end;
$$;

revoke execute on function private.account_display_name(uuid) from public, anon, authenticated;

create or replace function public.accept_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := auth.uid();
  v_household public.households;
  v_invite public.invites;
  v_member public.members;
begin
  if v_account is null then
    raise exception 'not_allowed';
  end if;
  select * into v_invite from public.invites where token_hash = private.invite_token_hash(p_token);
  if not found then
    raise exception 'invite_not_found';
  end if;

  -- Under the lock, read the Invite again and check everything.
  v_household := private.lock_household(v_invite.household_id);
  select * into v_invite from public.invites where id = v_invite.id;
  case private.invite_status(v_invite)
    when 'used' then
      -- The person who used it is taken back in; anyone else is refused.
      if v_invite.used_by = v_account and exists (
        select 1 from public.members where household_id = v_household.id and account_id = v_account
      ) then
        return v_household.id;
      end if;
      raise exception 'invite_used';
    when 'cancelled' then raise exception 'invite_cancelled';
    when 'expired' then raise exception 'invite_expired';
    else null;
  end case;
  if (select lower(email) from auth.users where id = v_account) is distinct from v_invite.email then
    raise exception 'wrong_email';
  end if;

  -- Already a Member: the Invite is used up, nothing is added.
  if exists (
    select 1 from public.members where household_id = v_household.id and account_id = v_account
  ) then
    update public.invites set used_at = now(), used_by = v_account where id = v_invite.id;
    return v_household.id;
  end if;

  insert into public.members (household_id, account_id, display_name, colour)
  values (v_household.id, v_account, private.account_display_name(v_account),
          private.next_member_colour(v_household.id))
  returning * into v_member;

  update public.invites set used_at = now(), used_by = v_account where id = v_invite.id;

  perform private.write_activity(v_household.id, v_member.id, 'member_joined',
    v_member.display_name || ' joined ' || v_household.name);
  return v_household.id;
end;
$$;
