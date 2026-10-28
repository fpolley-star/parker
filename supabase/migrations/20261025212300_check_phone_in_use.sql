create or replace function public.check_phone_in_use(p_phone text, p_user_id uuid)
returns table (match_user_id uuid, match_type text, matched_value text)
language sql
security definer
set search_path = ''
as $$
  with n as (select regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') as num)
  select u.id, 'phone', u.phone::text
    from auth.users u, n
   where n.num <> '' and u.phone = n.num
     and u.id <> p_user_id and u.deleted_at is null
  union all
  select u.id, 'pending_phone_change', u.phone_change::text
    from auth.users u, n
   where n.num <> '' and u.phone_change = n.num
     and u.id <> p_user_id and u.deleted_at is null
  union all
  select i.user_id, 'phone_identity', i.identity_data->>'phone'
    from auth.identities i
    join auth.users u on u.id = i.user_id, n
   where n.num <> '' and i.provider = 'phone'
     and regexp_replace(coalesce(i.identity_data->>'phone', ''), '\D', '', 'g') = n.num
     and i.user_id <> p_user_id and u.deleted_at is null;
$$;

-- reads auth.users, so keep it off the public API — admin client only
revoke execute on function public.check_phone_in_use(text, uuid) from public, anon, authenticated;
grant execute on function public.check_phone_in_use(text, uuid) to service_role;