begin;
-- Backups (on-call cleaners) are notified:
--  * backup_week: once at the start of an on-call week (08:00 city time on Sunday), that they are the backup this week;
--  * backup_assigned: when an assigned cleaner withdraws from a Bloom cleaning and the first free backup that day
--    is assigned to it automatically (resolves the TODO in 202611200114_cleaner_on_call.sql).

-- The first backup in queue order for the job's city/day who can take the freed slot. Returns the new assignment.
create function private.backup_take_over(p_job uuid,p_slot smallint,p_from uuid,p_at timestamptz) returns uuid
language plpgsql security definer set search_path='' as $$
declare j public.jobs;p public.properties;backup uuid;aid uuid;begin
 select * into j from public.jobs where id=p_job;
 select * into p from public.properties where id=j.property_id;
 if j.cleaning_management<>'bloom' or j.status<>'open' or j.started_at is not null or j.review_required or j.setup_required or p_at>=j.end_at then return null;end if;
 if exists(select 1 from public.assignments where job_id=j.id and slot=p_slot and ended_at is null) then return null;end if;
 select q.cleaner_id into backup from private.on_call_queue(p.city_id,j.checkout_date) q join public.users u on u.id=q.cleaner_id
 where q.cleaner_id<>p_from and u.role='cleaner' and u.bloom_network_enabled
  and not exists(select 1 from public.assignments a where a.job_id=j.id and a.cleaner_id=q.cleaner_id and a.ended_at is null)
  -- Not already booked on an overlapping cleaning.
  and not exists(select 1 from public.assignments a join public.jobs o on o.id=a.job_id where a.cleaner_id=q.cleaner_id and a.ended_at is null
   and o.status='open' and o.id<>j.id and o.start_at<j.end_at and o.end_at>j.start_at)
 order by q.joined_at,q.cleaner_id limit 1;
 if backup is null then return null;end if;
 begin
  insert into public.assignments(job_id,cleaner_id,slot,claimed_at) values(j.id,backup,p_slot,p_at) returning id into aid;
 exception when others then return null; -- A guard refused the backup; the withdrawal itself still stands.
 end;
 -- The assignment trigger already queued the generic "You've been assigned" event; it becomes the backup message.
 update private.notification_events set kind='backup_assigned',payload=payload||jsonb_build_object('withdrawnBy',p_from)
 where event_key='assignment:'||aid and user_id=backup;
 return aid;
end$$;

do $$declare def text;changed text;begin
 def:=pg_get_functiondef('private.job_action_v1(uuid,text,text,integer,jsonb)'::regprocedure);
 changed:=replace(def,
  $n$update public.assignments set ended_at=t,end_reason='withdrawn',withdrawal_comment=p_payload->>'comment' where id=a.id;$n$,
  $r$update public.assignments set ended_at=t,end_reason='withdrawn',withdrawal_comment=p_payload->>'comment' where id=a.id;
 if j.cleaning_management='bloom' then perform private.backup_take_over(j.id,a.slot,u.id,t);end if;$r$);
 if changed=def then raise exception 'withdraw update not found';end if;
 execute changed;
end$$;

-- Weekly reminder, once per cleaner/week, for backups who joined before the week's 08:00 Sunday start
-- and still have an on-call day left.
create function private.notify_backup_weeks(p_now timestamptz) returns void language plpgsql security definer set search_path='' as $$
declare w record;begin
 for w in select o.cleaner_id,o.week_start,o.city_id from private.on_call_weeks o join public.cities c on c.id=o.city_id and c.active
  join public.users u on u.id=o.cleaner_id and u.role='cleaner' and u.bloom_network_enabled and u.approved_city_id=o.city_id
  cross join lateral (select (p_now at time zone coalesce(c.notification_timezone,'America/Detroit')) as local_now,
   (o.week_start+time '08:00') at time zone coalesce(c.notification_timezone,'America/Detroit') as start_at) x
  where x.local_now::date between o.week_start and o.week_start+6 and p_now>=x.start_at and o.joined_at<x.start_at
   and exists(select 1 from generate_series(0,6) d where o.week_start+d>=x.local_now::date and not (d::smallint=any(o.days_off)))
   and not exists(select 1 from private.notification_events e where e.event_key='backup-week:'||o.week_start and e.user_id=o.cleaner_id)
 loop
  perform private.notification_emit('backup-week:'||w.week_start,w.cleaner_id,'assignments','backup_week',null,null,
   jsonb_build_object('weekStart',w.week_start,'cityId',w.city_id),((w.week_start+7)::timestamp at time zone 'UTC'));
 end loop;
end$$;

alter function private.notification_content(uuid,timestamptz,boolean) rename to notification_content_before_backup;
create function private.notification_content(p_event uuid,p_now timestamptz,p_push boolean default true) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare e private.notification_events;u public.users;j public.jobs;p public.properties;days text;begin
 select * into e from private.notification_events where id=p_event;
 if e.kind not in ('backup_week','backup_assigned') then return private.notification_content_before_backup(p_event,p_now,p_push);end if;
 select * into u from public.users where id=e.user_id;
 if u.id is null or e.expires_at<=p_now or (p_push and not coalesce(private.notification_preference(u.id,e.category),false)) then return null;end if;
 if e.kind='backup_week' then
  if not exists(select 1 from private.on_call_weeks where cleaner_id=u.id and week_start=(e.payload->>'weekStart')::date) then return null;end if;
  days:=to_char((e.payload->>'weekStart')::date,'Mon FMDD')||'–'||to_char((e.payload->>'weekStart')::date+6,'Mon FMDD');
  return jsonb_build_object('body','You’re a backup this week ('||days||'). If a cleaner withdraws, you’ll be assigned to their cleaning automatically.',
   'url','/cleaner?view=calendar&date='||(e.payload->>'weekStart'));
 end if;
 select * into j from public.jobs where id=e.job_id;
 select * into p from public.properties where id=j.property_id and active and deleted_at is null;
 if j.id is null or p.id is null or j.status<>'open' or not exists(select 1 from public.assignments where id=(e.payload->>'assignmentId')::uuid and cleaner_id=u.id and ended_at is null) then return null;end if;
 return jsonb_build_object('body','A cleaner withdrew, so you’ve been assigned to '||coalesce((select h.name from public.houses h where h.id=j.house_id),p.name)||' on '||to_char(j.checkout_date,'Mon FMDD')||' as the backup.',
  'url','/cleaner?view=upcoming&date='||j.checkout_date||'&job='||j.id);
end$$;

alter function public.bloom_push_tick(timestamptz) rename to bloom_push_tick_before_backup;
create function public.bloom_push_tick(p_now timestamptz default now()) returns integer language plpgsql security definer set search_path='' as $$
begin
 -- Queue backup reminders first so this tick's delivery pass includes them.
 if (select activated_at is not null from private.push_control) then perform private.notify_backup_weeks(p_now);end if;
 return public.bloom_push_tick_before_backup(p_now);
end$$;

revoke all on function private.backup_take_over(uuid,smallint,uuid,timestamptz),private.notify_backup_weeks(timestamptz),
 private.notification_content_before_backup(uuid,timestamptz,boolean),private.notification_content(uuid,timestamptz,boolean) from public,anon,authenticated,service_role;
revoke all on function public.bloom_push_tick_before_backup(timestamptz) from public,anon,authenticated,service_role;
revoke all on function public.bloom_push_tick(timestamptz) from public,anon,authenticated;
grant execute on function public.bloom_push_tick(timestamptz) to service_role;
commit;
