begin;
-- Private authorization helpers avoid policy recursion through share tables.
-- They expose booleans only, bind the actor to auth.uid(), and are not RPCs.
create schema if not exists pc_security;
revoke all on schema pc_security from public,anon;
grant usage on schema pc_security to authenticated,service_role;
create function pc_security.resource_access(kind text, resource uuid, access_mode text default 'read')
returns boolean language plpgsql stable security definer set search_path='' as $body$
declare uid uuid := (select auth.uid()); mail text := (select auth.jwt()->>'email'); own boolean; allowed boolean;
begin
 if uid is null or resource is null or access_mode not in ('read','write','owner') then return false; end if;
 case kind
 when 'car' then
  select c.user_id=uid into own from public.cars c where c.id=resource;
  select exists(select 1 from public.car_shares s join public.cars c on c.id=s.car_id and c.user_id=s.shared_by
   where s.car_id=resource and s.shared_with_email=mail and s.status='ACCEPTED'
    and (access_mode='read' or s.permission='WRITE')) into allowed;
 when 'trip' then
  select t.user_id=uid into own from public.trips t where t.id=resource;
  -- Trips currently grant access immediately on invitation (PENDING); there
  -- is no acceptance flow. REJECTED/revoked invitations never grant access.
  select exists(select 1 from public.trip_shares s join public.trips t on t.id=s.trip_id and t.user_id=s.shared_by
   where s.trip_id=resource and s.shared_with_email=mail and s.status in ('PENDING','ACCEPTED')
    and (access_mode='read' or s.permission='WRITE')) into allowed;
 when 'list' then
  select l.user_id=uid into own from public.custom_lists l where l.id=resource;
  select exists(select 1 from public.custom_list_shares s join public.custom_lists l on l.id=s.list_id and l.user_id=s.shared_by
   where s.list_id=resource and s.shared_with_email=mail and coalesce(s.status,'PENDING') in ('PENDING','ACCEPTED') and (access_mode='read' or s.permission='WRITE')) into allowed;
 when 'notebook' then
  select n.user_id=uid into own from public.markdown_notebooks n where n.id=resource;
  select exists(select 1 from public.markdown_notebook_shares s join public.markdown_notebooks n on n.id=s.notebook_id and n.user_id=s.shared_by
   where s.notebook_id=resource and s.shared_with_email=mail and (access_mode='read' or s.permission='WRITE')) into allowed;
 when 'note' then
  select n.user_id=uid and (n.notebook_id is null or pc_security.resource_access('notebook',n.notebook_id,case when access_mode='read' then 'read' else 'write' end)),
   (case when n.notebook_id is null then n.user_id=uid else pc_security.resource_access('notebook',n.notebook_id,case when access_mode='owner' then 'read' else access_mode end) end)
   or exists(select 1 from public.markdown_note_shares s where s.note_id=n.id and s.shared_by=n.user_id and s.shared_with_email=mail and (access_mode='read' or s.permission='WRITE'))
  into own,allowed from public.markdown_notes n where n.id=resource;
 else return false;
 end case;
 return coalesce(own,false) or (access_mode<>'owner' and coalesce(allowed,false));
end $body$;
revoke all on function pc_security.resource_access(text,uuid,text) from public,anon;
grant execute on function pc_security.resource_access(text,uuid,text) to authenticated,service_role;

create function pc_security.share_guard() returns trigger
language plpgsql security invoker set search_path='' as $body$
declare uid uuid := (select auth.uid()); j jsonb:=to_jsonb(new); oldj jsonb;
begin
 if uid is null then
  if current_user in ('postgres','supabase_admin','service_role') then return new; end if;
  raise exception 'AUTH_REQUIRED' using errcode='42501';
 end if;
 if tg_op='UPDATE' then
  oldj:=to_jsonb(old);
  if j->tg_argv[1] is distinct from oldj->tg_argv[1] or new.shared_by is distinct from old.shared_by then
   raise exception 'share_identity_immutable' using errcode='42501';
  end if;
  if old.shared_by<>uid then
   if tg_table_name='car_shares' and old.status='PENDING' and old.shared_with_email=(select auth.jwt()->>'email')
     and (j-'status')=(oldj-'status') and j->>'status' in ('ACCEPTED','REJECTED') then return new; end if;
   raise exception 'share_not_authorized' using errcode='42501';
  end if;
 end if;
 if new.shared_by<>uid or not pc_security.resource_access(tg_argv[0],(j->>tg_argv[1])::uuid,'owner')
  or new.permission not in ('READ','WRITE') then
  raise exception 'share_not_authorized' using errcode='42501';
 end if;
 if j ? 'shared_by_email' then
  new:=jsonb_populate_record(new,jsonb_build_object('shared_by_email',(select auth.jwt()->>'email')));
 end if;
 return new;
end $body$;
revoke all on function pc_security.share_guard() from public,anon,authenticated;

create function pc_security.owner_guard() returns trigger
language plpgsql security invoker set search_path='' as $body$
begin
 -- Older editors submit their own user_id. Keep the actual owner immutable
 -- while parent authorization still determines whether content may be edited.
 if tg_op='UPDATE' then new.user_id:=old.user_id; end if;
 return new;
end $body$;
revoke all on function pc_security.owner_guard() from public,anon,authenticated;

-- Collaborative children keep their original author; older clients submit the
-- editor as user_id on update. Authorization comes from the parent, not author.
create function pc_security.child_guard() returns trigger
language plpgsql security invoker set search_path='' as $body$
declare j jsonb:=to_jsonb(new); uid uuid:=(select auth.uid());
begin
 if uid is null then
  if current_user in ('postgres','supabase_admin','service_role') then return new; end if;
  raise exception 'AUTH_REQUIRED' using errcode='42501';
 end if;
 if j ? 'user_id' then
  if tg_op='UPDATE' then new.user_id:=old.user_id;
  elsif new.user_id is distinct from uid then raise exception 'owner_required' using errcode='42501'; end if;
 end if;
 -- For notes, a direct WRITE grant permits content edits, but not moving the
 -- note to a notebook that the caller cannot write.
 if tg_table_name='markdown_notes' then
 if new.notebook_id is not null and (tg_op='INSERT' or new.notebook_id is distinct from old.notebook_id) then
  if not pc_security.resource_access('notebook',new.notebook_id,'write') then
   raise exception 'parent_not_authorized' using errcode='42501';
  end if;
 end if;
 end if;
 return new;
end $body$;
revoke all on function pc_security.child_guard() from public,anon,authenticated;
create trigger pc_share_guard before insert or update on public.car_shares for each row execute function pc_security.share_guard('car','car_id');
create trigger pc_share_guard before insert or update on public.trip_shares for each row execute function pc_security.share_guard('trip','trip_id');
create trigger pc_share_guard before insert or update on public.custom_list_shares for each row execute function pc_security.share_guard('list','list_id');
create trigger pc_share_guard before insert or update on public.markdown_notebook_shares for each row execute function pc_security.share_guard('notebook','notebook_id');
create trigger pc_share_guard before insert or update on public.markdown_note_shares for each row execute function pc_security.share_guard('note','note_id');
do $policies$ declare p record; begin for p in select tablename,policyname from pg_policies where schemaname='public' and tablename in ('trips','custom_lists','markdown_notebooks','markdown_notes','car_maintenance','car_services','trip_expenses','trip_itinerary','trip_checklists','trip_checklist_items','custom_list_items') loop execute format('alter table public.%I enable row level security',p.tablename); execute format('drop policy %I on public.%I',p.policyname,p.tablename); end loop; end $policies$;
create policy pc_read on public.trips for select to authenticated using(pc_security.resource_access('trip',id,'read'));
create policy pc_create on public.trips for insert to authenticated with check(user_id=(select auth.uid()));
create policy pc_update on public.trips for update to authenticated using(pc_security.resource_access('trip',id,'write')) with check(pc_security.resource_access('trip',id,'write'));
create policy pc_delete on public.trips for delete to authenticated using(user_id=(select auth.uid()));
create trigger pc_owner_guard before update on public.trips for each row execute function pc_security.owner_guard();
create policy pc_read on public.custom_lists for select to authenticated using(pc_security.resource_access('list',id,'read'));
create policy pc_create on public.custom_lists for insert to authenticated with check(user_id=(select auth.uid()));
create policy pc_update on public.custom_lists for update to authenticated using(pc_security.resource_access('list',id,'write')) with check(pc_security.resource_access('list',id,'write'));
create policy pc_delete on public.custom_lists for delete to authenticated using(user_id=(select auth.uid()));
create trigger pc_owner_guard before update on public.custom_lists for each row execute function pc_security.owner_guard();
create policy pc_read on public.markdown_notebooks for select to authenticated using(pc_security.resource_access('notebook',id,'read'));
create policy pc_create on public.markdown_notebooks for insert to authenticated with check(user_id=(select auth.uid()));
create policy pc_update on public.markdown_notebooks for update to authenticated using(pc_security.resource_access('notebook',id,'write')) with check(pc_security.resource_access('notebook',id,'write'));
create policy pc_delete on public.markdown_notebooks for delete to authenticated using(user_id=(select auth.uid()));
create trigger pc_owner_guard before update on public.markdown_notebooks for each row execute function pc_security.owner_guard();
create policy pc_read on public.markdown_notes for select to authenticated using(pc_security.resource_access('note',id,'read'));
create policy pc_create on public.markdown_notes for insert to authenticated with check(user_id=(select auth.uid()) and (notebook_id is null or pc_security.resource_access('notebook',notebook_id,'write')));
create policy pc_update on public.markdown_notes for update to authenticated using(pc_security.resource_access('note',id,'write')) with check(pc_security.resource_access('note',id,'write'));
create policy pc_delete on public.markdown_notes for delete to authenticated using(pc_security.resource_access('note',id,'write'));
create trigger pc_child_guard before insert or update on public.markdown_notes for each row execute function pc_security.child_guard();
create policy pc_read on public.car_maintenance for select to authenticated using(pc_security.resource_access('car',car_id,'read'));
create policy pc_create on public.car_maintenance for insert to authenticated with check(pc_security.resource_access('car',car_id,'write'));
create policy pc_update on public.car_maintenance for update to authenticated using(pc_security.resource_access('car',car_id,'write')) with check(pc_security.resource_access('car',car_id,'write'));
create policy pc_delete on public.car_maintenance for delete to authenticated using(pc_security.resource_access('car',car_id,'write'));
create policy pc_read on public.car_services for select to authenticated using(pc_security.resource_access('car',car_id,'read'));
create policy pc_create on public.car_services for insert to authenticated with check(pc_security.resource_access('car',car_id,'write'));
create policy pc_update on public.car_services for update to authenticated using(pc_security.resource_access('car',car_id,'write')) with check(pc_security.resource_access('car',car_id,'write'));
create policy pc_delete on public.car_services for delete to authenticated using(pc_security.resource_access('car',car_id,'write'));
create policy pc_read on public.trip_expenses for select to authenticated using(pc_security.resource_access('trip',trip_id,'read'));
create policy pc_create on public.trip_expenses for insert to authenticated with check(pc_security.resource_access('trip',trip_id,'write'));
create policy pc_update on public.trip_expenses for update to authenticated using(pc_security.resource_access('trip',trip_id,'write')) with check(pc_security.resource_access('trip',trip_id,'write'));
create policy pc_delete on public.trip_expenses for delete to authenticated using(pc_security.resource_access('trip',trip_id,'write'));
create trigger pc_child_guard before insert or update on public.trip_expenses for each row execute function pc_security.child_guard();
create policy pc_read on public.trip_itinerary for select to authenticated using(pc_security.resource_access('trip',trip_id,'read'));
create policy pc_create on public.trip_itinerary for insert to authenticated with check(pc_security.resource_access('trip',trip_id,'write'));
create policy pc_update on public.trip_itinerary for update to authenticated using(pc_security.resource_access('trip',trip_id,'write')) with check(pc_security.resource_access('trip',trip_id,'write'));
create policy pc_delete on public.trip_itinerary for delete to authenticated using(pc_security.resource_access('trip',trip_id,'write'));
create trigger pc_child_guard before insert or update on public.trip_itinerary for each row execute function pc_security.child_guard();
create policy pc_read on public.trip_checklists for select to authenticated using(pc_security.resource_access('trip',trip_id,'read'));
create policy pc_create on public.trip_checklists for insert to authenticated with check(pc_security.resource_access('trip',trip_id,'write'));
create policy pc_update on public.trip_checklists for update to authenticated using(pc_security.resource_access('trip',trip_id,'write')) with check(pc_security.resource_access('trip',trip_id,'write'));
create policy pc_delete on public.trip_checklists for delete to authenticated using(pc_security.resource_access('trip',trip_id,'write'));
create trigger pc_child_guard before insert or update on public.trip_checklists for each row execute function pc_security.child_guard();
create policy pc_read on public.trip_checklist_items for select to authenticated using(exists(select 1 from public.trip_checklists p where p.id=checklist_id and pc_security.resource_access('trip',p.trip_id,'read')));
create policy pc_create on public.trip_checklist_items for insert to authenticated with check(exists(select 1 from public.trip_checklists p where p.id=checklist_id and pc_security.resource_access('trip',p.trip_id,'write')));
create policy pc_update on public.trip_checklist_items for update to authenticated using(exists(select 1 from public.trip_checklists p where p.id=checklist_id and pc_security.resource_access('trip',p.trip_id,'write'))) with check(exists(select 1 from public.trip_checklists p where p.id=checklist_id and pc_security.resource_access('trip',p.trip_id,'write')));
create policy pc_delete on public.trip_checklist_items for delete to authenticated using(exists(select 1 from public.trip_checklists p where p.id=checklist_id and pc_security.resource_access('trip',p.trip_id,'write')));
create policy pc_read on public.custom_list_items for select to authenticated using(pc_security.resource_access('list',list_id,'read'));
create policy pc_create on public.custom_list_items for insert to authenticated with check(pc_security.resource_access('list',list_id,'write'));
create policy pc_update on public.custom_list_items for update to authenticated using(pc_security.resource_access('list',list_id,'write')) with check(pc_security.resource_access('list',list_id,'write'));
create policy pc_delete on public.custom_list_items for delete to authenticated using(pc_security.resource_access('list',list_id,'write'));
create trigger pc_child_guard before insert or update on public.custom_list_items for each row execute function pc_security.child_guard();

-- Non-shared references must be owned by the same authenticated user. Fixed
-- trigger arguments are schema-controlled; row IDs are bound parameters.
create function pc_security.reference_guard() returns trigger
language plpgsql security invoker set search_path='' as $body$
declare ref uuid; allowed boolean; uid uuid:=(select auth.uid()); j jsonb:=to_jsonb(new);
begin
 if uid is null then
  if current_user in ('postgres','supabase_admin','service_role') then return new; end if;
  raise exception 'AUTH_REQUIRED' using errcode='42501';
 end if;
 ref:=(j->>tg_argv[0])::uuid;
 if ref is null then return new; end if;
 execute format('select exists(select 1 from public.%I where id=$1 and user_id=$2)',tg_argv[1]) into allowed using ref,uid;
 if not allowed then raise exception 'reference_not_authorized' using errcode='42501'; end if;
 return new;
end $body$;
revoke all on function pc_security.reference_guard() from public,anon,authenticated;
create trigger pc_ref_account_id before insert or update on public.investment_records for each row execute function pc_security.reference_guard('account_id','investment_accounts');
create trigger pc_ref_institution_id before insert or update on public.investment_accounts for each row execute function pc_security.reference_guard('institution_id','investment_institutions');
create trigger pc_ref_account_type_id before insert or update on public.investment_accounts for each row execute function pc_security.reference_guard('account_type_id','investment_account_types');
create trigger pc_ref_genre_id before insert or update on public.music_songs for each row execute function pc_security.reference_guard('genre_id','music_genres');
create trigger pc_ref_song_id before insert or update on public.music_annotations for each row execute function pc_security.reference_guard('song_id','music_songs');
create trigger pc_ref_song_id before insert or update on public.music_setlist_songs for each row execute function pc_security.reference_guard('song_id','music_songs');
create trigger pc_ref_setlist_id before insert or update on public.music_setlist_songs for each row execute function pc_security.reference_guard('setlist_id','music_setlists');

-- Receipt paths are stable: receipts/<trip UUID>/<filename>. File ownership
-- alone must not outlive a revoked trip grant.
create function pc_security.trip_object_access(path text, access_mode text) returns boolean
language sql stable security invoker set search_path='' as $body$
 select case when path ~ '^receipts/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[^/]+$'
 then pc_security.resource_access('trip',split_part(path,'/',2)::uuid,access_mode) else false end
$body$;
revoke all on function pc_security.trip_object_access(text,text) from public,anon;
grant execute on function pc_security.trip_object_access(text,text) to authenticated,service_role;
create policy pc_trip_storage_read on storage.objects for select to authenticated
 using(bucket_id='trip-documents' and pc_security.trip_object_access(name,'read'));
create policy pc_trip_storage_read_guard on storage.objects as restrictive for select to authenticated
 using(bucket_id<>'trip-documents' or pc_security.trip_object_access(name,'read'));
create policy pc_trip_storage_insert_guard on storage.objects as restrictive for insert to authenticated
 with check(bucket_id<>'trip-documents' or (owner=(select auth.uid()) and pc_security.trip_object_access(name,'write')));
create policy pc_trip_storage_delete_guard on storage.objects as restrictive for delete to authenticated
 using(bucket_id<>'trip-documents' or pc_security.trip_object_access(name,'write'));
create policy pc_trip_storage_update_guard on storage.objects as restrictive for update to authenticated
 using(bucket_id<>'trip-documents' or pc_security.trip_object_access(name,'write'))
 with check(bucket_id<>'trip-documents' or (owner=(select auth.uid()) and pc_security.trip_object_access(name,'write')));

-- Pending car invitations may expose only their intended car summary, never
-- summaries reached through a forged historical shared_by value.
drop policy if exists cars_shared_select on public.cars;
create policy pc_car_invited on public.cars for select to authenticated using(
 exists(select 1 from public.car_shares s where s.car_id=cars.id and s.shared_by=cars.user_id
  and s.shared_with_email=(select auth.jwt()->>'email') and s.status in ('PENDING','ACCEPTED')));
create trigger pc_owner_guard before update on public.cars for each row execute function pc_security.owner_guard();
commit;
