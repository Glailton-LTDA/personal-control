begin;

-- A public key is shareable; an entire key row (including encrypted private
-- material) is not. Sharing keeps using get_public_key_by_email.
drop policy if exists "Users can view any public key" on public.user_keys;
drop policy if exists "Users can manage their own keys" on public.user_keys;
create policy user_keys_owner on public.user_keys for all to authenticated
 using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
-- Restrictive guard also prevents a future permissive policy reopening rows.
create policy user_keys_owner_guard on public.user_keys as restrictive for all to public
 using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
revoke all on public.user_keys from public,anon;
grant select,insert,update,delete on public.user_keys to authenticated;

-- Legacy financial settings are per-account, not a shared configuration table.
create policy finance_config_owner_guard on public.finance_config as restrictive for all to public
 using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));

-- Storage policies are OR'ed: the old bucket-wide grants must be constrained
-- for every operation. Owner-based reads retain access to legacy object paths.
create policy music_storage_owner_guard on storage.objects as restrictive for all to public
 using (bucket_id<>'music_sheets' or owner=(select auth.uid()))
 with check (bucket_id<>'music_sheets' or (
   owner=(select auth.uid()) and (storage.foldername(name))[1]=(select auth.uid())::text));

create policy mf_storage_owner_guard on storage.objects as restrictive for all to public
 using (bucket_id<>'mf-attachments' or owner=(select auth.uid()))
 with check (bucket_id<>'mf-attachments' or owner=(select auth.uid()));

-- Keep the existing owner/shared-resource public-key lookup contract, but never
-- allow an unauthenticated invocation even if EXECUTE grants change later.
create or replace function public.get_public_key_by_email(p_email text)
 returns table(user_id uuid,public_key text)
 language plpgsql security definer set search_path='' as $body$
begin
 if (select auth.uid()) is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
 return query select uk.user_id,uk.public_key from public.user_keys uk
 join auth.users u on u.id=uk.user_id where u.email=p_email;
end $body$;
revoke all on function public.get_public_key_by_email(text) from public,anon;
grant execute on function public.get_public_key_by_email(text) to authenticated;

create or replace function public.get_artists_by_letter(p_user_id uuid,p_letter text)
 returns table(artist text,song_count bigint)
 language plpgsql security invoker set search_path='' as $body$
begin
 if (select auth.uid()) is null or p_user_id is distinct from (select auth.uid()) then
   return;
 end if;
 if p_letter='#' then
   return query select mac.artist,mac.song_count from public.music_artist_counts mac
    where mac.user_id=p_user_id and mac.artist !~ '^[[:alpha:]]' order by mac.artist;
 else
   return query select mac.artist,mac.song_count from public.music_artist_counts mac
    where mac.user_id=p_user_id and mac.artist ilike p_letter||'%' order by mac.artist;
 end if;
end $body$;
revoke all on function public.get_artists_by_letter(uuid,text) from public,anon;
grant execute on function public.get_artists_by_letter(uuid,text) to authenticated;
commit;
