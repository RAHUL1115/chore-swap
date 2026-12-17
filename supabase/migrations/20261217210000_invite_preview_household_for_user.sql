-- Spec 2 follow-up (17 Dec 2026): invite_preview also returns household_id,
-- but only to the signed-in Account that used the Invite while it is still a
-- Member of that Household. Anyone else, and signed-out visitors, get nothing
-- extra. The Invite page uses it to offer "Open <Household>" without calling
-- accept_invite while it renders.

create or replace function public.invite_preview(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select jsonb_build_object(
      'status', private.invite_status(i),
      'household_name', h.name,
      'email', i.email,
      'inviter_name', m.display_name)
      || case
           when private.invite_status(i) = 'used'
             and i.used_by = (select auth.uid())
             and exists (
               select 1 from public.members me
               where me.household_id = i.household_id and me.account_id = i.used_by
             )
           then jsonb_build_object('household_id', i.household_id)
           else '{}'::jsonb
         end
    from public.invites i
    join public.households h on h.id = i.household_id
    join public.members m on m.id = i.created_by
    where i.token_hash = private.invite_token_hash(p_token)
  ), '{"status": "unknown"}'::jsonb);
$$;

revoke execute on function public.invite_preview(text) from public;
grant execute on function public.invite_preview(text) to anon, authenticated;
