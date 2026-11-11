create policy "User can delete own rows"
on cordic_memberships for delete 
to authenticated
using ((select auth.uid()) = user_id)