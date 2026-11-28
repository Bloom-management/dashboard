begin;
-- A room visit whose rooms no longer need cleaning (a guest extended or cancelled) can become a general cleaning
-- of the house's shared spaces instead of being cancelled. The manager sets the new pay; assigned cleaners stay
-- assigned, are notified, and may decline without the usual withdrawal deadline.
alter table public.jobs add column general_since timestamptz;

-- Shared spaces only: kitchen, living room and any bathroom not tied to a room.
create function private.visit_general_config(p_job uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('version',j.scope_revision,'supplies','[]'::jsonb,'rooms',coalesce(jsonb_agg(jsonb_build_object('id',sp.id,'label',sp.label,'type',case sp.kind when 'bathroom' then 'bathrooms' else sp.kind end,'requiredPhoto',true) order by sp.kind,sp.id) filter(where sp.id is not null),'[]'))
 from public.jobs j left join public.house_spaces sp on sp.house_id=j.house_id and sp.property_id is null and sp.kind in ('bathroom','kitchen','living_room')
 where j.id=p_job group by j.scope_revision
$$;

-- A general cleaning with no rooms stays open. If a room is later accepted back in, it is a room visit again.
alter function private.visit_refresh(uuid) rename to visit_refresh_before_general;
create function private.visit_refresh(p_job uuid) returns void language plpgsql security definer set search_path='' as $$
declare general boolean;begin
 select general_since is not null into general from public.jobs where id=p_job;
 if general and not exists(select 1 from private.room_turnovers where job_id=p_job and included) then return;end if;
 perform private.visit_refresh_before_general(p_job);
 if general then update public.jobs set general_since=null where id=p_job;end if;
end$$;

alter function private.job_dto(uuid) rename to job_dto_before_general;
create function private.job_dto(p_job uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select private.job_dto_before_general(p_job)||jsonb_build_object('generalCleaning',(select general_since is not null from public.jobs where id=p_job))
$$;

-- General cleanings show the house's shared entry instead of any room's entry. Cleaners assigned before the
-- switch may decline it.
alter function public.bloom_room_visit(uuid) rename to bloom_room_visit_before_general;
create function public.bloom_room_visit(p_job uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;j public.jobs;u public.users;manager boolean;begin
 result:=public.bloom_room_visit_before_general(p_job);select * into j from public.jobs where id=p_job;u:=private.actor();manager:=private.visit_access(p_job,true);
 return result||jsonb_build_object(
  'sharedEntry',case when j.general_since is not null and (manager or (j.status='open' and private.assigned(p_job))) then
   (select jsonb_build_object('entryType',s.access_info->>'entryType','code',coalesce(s.access_info->>'code',''),'entryNotes',coalesce(s.access_info->>'entryNotes',''),'version',coalesce((s.access_info->>'version')::integer,0)) from public.house_shared_entry s where s.house_id=j.house_id) end,
  'generalDeclinable',j.general_since is not null and j.status='open' and j.started_at is null
   and exists(select 1 from public.assignments a where a.job_id=j.id and a.cleaner_id=u.id and a.ended_at is null and a.claimed_at<j.general_since));
end$$;

alter function public.bloom_room_visit_action(uuid,text,jsonb,integer,text) rename to bloom_room_visit_action_before_general;
create function public.bloom_room_visit_action(p_job uuid,p_action text,p_data jsonb,p_version integer,p_key text) returns jsonb language plpgsql security definer set search_path='' as $$
declare u public.users;j public.jobs;a public.assignments;t private.room_turnovers;r jsonb;pay integer;host integer;b jsonb;
 input jsonb:=jsonb_build_object('job',p_job,'action',p_action,'data',p_data,'version',p_version);begin
 if p_action not in ('general','decline_general') then return public.bloom_room_visit_action_before_general(p_job,p_action,p_data,p_version,p_key);end if;
 u:=private.require_actor();select * into j from public.jobs where id=p_job;
 if j.house_id is null or not private.visit_access(p_job) then raise exception 'NOT_FOUND';end if;
 perform pg_advisory_xact_lock(hashtextextended('house-visit:'||j.house_id,0));
 select * into j from public.jobs where id=p_job for update;
 r:=private.receipt('room_visit_action',p_key,input);if r is not null then return r;end if;
 if j.version is distinct from p_version then raise exception 'CONFLICT';end if;
 if p_action='decline_general' then
  select * into a from public.assignments where job_id=j.id and cleaner_id=u.id and ended_at is null for update;
  if a.id is null or j.general_since is null or a.claimed_at>=j.general_since or j.status<>'open' or j.started_at is not null then raise exception 'INVALID_STATE';end if;
  update public.assignments set ended_at=now(),end_reason='withdrawn',withdrawal_comment='Declined the general cleaning' where id=a.id;
  perform private.audit(j.id,'room_visit_decline_general',null,p_key,'{}');
  return private.save_receipt('room_visit_action',p_key,input,jsonb_build_object('job',private.job_dto(j.id)));
 end if;
 -- Switch to a general cleaning: admins, or owners of an owner-managed (private) visit, who set its pay.
 if not private.visit_access(j.id,true) or (u.role<>'admin' and j.cleaning_management<>'private') then raise exception 'FORBIDDEN';end if;
 if j.started_at is not null or j.general_since is not null or j.status='completed' or j.end_at<=now() then raise exception 'INVALID_STATE';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) k where k not in ('payCents','hostChargeCents'))
  or jsonb_typeof(p_data->'payCents') is distinct from 'number' or (p_data->>'payCents')!~'^\d{1,9}$' then raise exception 'VALIDATION_ERROR';end if;
 pay:=(p_data->>'payCents')::integer;
 if j.cleaning_management='bloom' then
  if pay<2 or pay%2<>0 or jsonb_typeof(p_data->'hostChargeCents') is distinct from 'number' or (p_data->>'hostChargeCents')!~'^\d{1,9}$' then raise exception 'VALIDATION_ERROR';end if;
  host:=(p_data->>'hostChargeCents')::integer;
 elsif pay<1 or p_data ? 'hostChargeCents' then raise exception 'VALIDATION_ERROR';end if;
 if pay>100000000 or host>100000000 then raise exception 'VALIDATION_ERROR';end if;
 -- Only when no room still checks out on this day.
 if exists(select 1 from private.room_turnovers where job_id=j.id and ((included and state<>'review') or (not included and state in ('pending','unresolved') and checkout_date=j.checkout_date))) then raise exception 'CONFLICT';end if;
 b:=private.job_snapshot(j.id);
 -- Extended rooms get their own cleaning on their new checkout day; the rest leave this visit.
 for t in select * from private.room_turnovers where job_id=j.id and state<>'cancelled' loop
  if t.checkout_date<>j.checkout_date then
   update private.room_turnovers set included=false,state='pending',revision=revision+1 where id=t.id;
   perform private.room_turnover_move(t.id,t.checkout_date);
  else update private.room_turnovers set included=false,state='cancelled',revision=revision+1 where id=t.id;end if;
 end loop;
 update private.visit_proposals set state='stale' where job_id=j.id and state='pending';
 update public.jobs set general_since=clock_timestamp(),status='open',cancellation_origin=null,review_required=false,setup_required=false,
  scope_revision=scope_revision+1,cleaning_config=private.visit_general_config(j.id),
  solo_rate_cents_snapshot=case when cleaning_management='bloom' then pay else solo_rate_cents_snapshot end,
  host_charge_cents_snapshot=case when cleaning_management='bloom' then host else host_charge_cents_snapshot end,
  private_total_cents_snapshot=case when cleaning_management='private' then pay else private_total_cents_snapshot end,
  compensation_mode=case when cleaning_management='private' then 'equal' else compensation_mode end,
  version=version+1,updated_at=clock_timestamp() where id=j.id;
 -- The config is rebuilt with the new scope revision.
 update public.jobs set cleaning_config=private.visit_general_config(j.id) where id=j.id;
 perform private.audit(j.id,'room_visit_general',b,p_key,p_data);
 return private.save_receipt('room_visit_action',p_key,input,public.bloom_room_visit(j.id));
end$$;

-- Cleaners and managers hear that the visit is now a general cleaning.
do $$declare def text;changed text;begin
 def:=pg_get_functiondef('private.notify_job_change()'::regprocedure);
 changed:=replace(def,$n$ if new.guest_extension_revision>old.guest_extension_revision then kind:='extended';$n$,
  $r$ if new.general_since is not null and old.general_since is null then kind:='general';
 elsif new.guest_extension_revision>old.guest_extension_revision then kind:='extended';$r$);
 if changed=def then raise exception 'job change kinds not found';end if;
 execute changed;
 def:=pg_get_functiondef('private.notification_content_before_freshness(uuid,timestamptz,boolean)'::regprocedure);
 changed:=replace(def,$n$ elsif e.kind='changed' then$n$,
  $r$ elsif e.kind='general' then if j.status<>'open' or j.general_since is null then return null;end if;
  body:=coalesce((select h.name from public.houses h where h.id=j.house_id),p.name)||' on '||to_char(j.checkout_date,'Mon FMDD')||' is now a general cleaning of the shared areas.'
   ||case when e.payload->>'audience'='participant' then coalesce(' Pay: '||private.notification_money(private.expected_compensation(j.id,u.id))||'.','')||' You’re still assigned. Decline in the cleaning if it no longer works for you.' else '' end;
 elsif e.kind='changed' then$r$);
 if changed=def then raise exception 'changed notification not found';end if;
 execute changed;
end$$;

-- On a general cleaning, assigned cleaners reach the house's shared items through the visit's anchor listing;
-- that listing's own room items stay out of scope.
do $$declare def text;changed text;general text:='exists(select 1 from public.jobs g where g.id=p_job and g.house_id=p.house_id and g.property_id=p.id and g.general_since is not null)';begin
 def:=pg_get_functiondef('public.bloom_house_items(uuid,uuid,text,text,integer,uuid,text)'::regprocedure);
 changed:=replace(def,$n$rt.property_id=p.id and rt.included) then raise exception 'NOT_FOUND';end if;$n$,$r$rt.property_id=p.id and rt.included) and not $r$||general||$r$ then raise exception 'NOT_FOUND';end if;$r$);
 if changed=def then raise exception 'house item job scope not found';end if;def:=changed;
 changed:=replace(def,$n$t.house_id=p.house_id and (t.property_id is null or t.property_id=p.id)$n$,$r$t.house_id=p.house_id and (t.property_id is null or (t.property_id=p.id and not $r$||general||$r$))$r$);
 if changed=def then raise exception 'house item list scope not found';end if;def:=changed;
 changed:=replace(def,$n$house_id=p.house_id and (property_id is null or property_id=p.id) end) for update$n$,$r$house_id=p.house_id and (property_id is null or (property_id=p.id and not $r$||general||$r$)) end) for update$r$);
 if changed=def then raise exception 'house item lookup scope not found';end if;
 execute changed;
end$$;

-- Owner calendar cards open room visits (to switch them to a general cleaning).
alter function private.calendar_add_cleaning(public.jobs) rename to calendar_add_cleaning_before_general;
create function private.calendar_add_cleaning(j public.jobs) returns jsonb language sql stable security definer set search_path='' as $$
 select private.calendar_add_cleaning_before_general(j)||jsonb_build_object('houseId',j.house_id)
$$;
revoke all on function private.calendar_add_cleaning(public.jobs),private.calendar_add_cleaning_before_general(public.jobs) from public,anon,authenticated,service_role;

revoke all on function private.visit_general_config(uuid),private.visit_refresh(uuid),private.visit_refresh_before_general(uuid),private.job_dto_before_general(uuid),private.job_dto(uuid) from public,anon,authenticated,service_role;
revoke all on function public.bloom_room_visit_before_general(uuid),public.bloom_room_visit_action_before_general(uuid,text,jsonb,integer,text) from public,anon,authenticated,service_role;
revoke all on function public.bloom_room_visit(uuid),public.bloom_room_visit_action(uuid,text,jsonb,integer,text) from public,anon,service_role;
grant execute on function public.bloom_room_visit(uuid),public.bloom_room_visit_action(uuid,text,jsonb,integer,text) to authenticated;
commit;
