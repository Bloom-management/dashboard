begin;
-- Say what changed when a booking puts a cleaning on hold (guest cancelled, extended, left early),
-- instead of a generic "needs calendar review", and let admins/owners record when the guest checks out
-- and the next guest checks in directly on the cleaning.

-- Why a held cleaning needs review: cancelled | removed | extended | shortened | changed, plus the rooms involved.
create function private.job_review_reason(p_job uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare j public.jobs;c public.calendar_changes;e public.calendar_events;kind text;rooms text[];begin
 select * into j from public.jobs where id=p_job;
 if j.id is null or not j.review_required then return null;end if;
 if j.house_id is not null then
  select array_agg(distinct p.room_identifier) filter(where p.room_identifier is not null),
   case when bool_or(coalesce(ev.event_status='cancelled',false) or coalesce(b.status='cancelled',false)) then 'cancelled'
    when bool_or(coalesce(ev.source_status='removed',false)) then 'removed'
    when bool_or(t.checkout_date>j.checkout_date) then 'extended'
    when bool_or(t.checkout_date<j.checkout_date) then 'shortened' end
  into rooms,kind
  from private.room_turnovers t join public.properties p on p.id=t.property_id
  left join public.calendar_events ev on ev.id=t.event_id left join private.manual_bookings b on b.id=t.booking_id
  where t.job_id=j.id and t.state='review';
 else
  select * into c from public.calendar_changes where job_id=j.id and acknowledged_at is null order by created_at desc limit 1;
  if c.id is not null then select * into e from public.calendar_events where id=c.event_id;end if;
  kind:=case when c.id is null then null
   when c.type='removed' then case when e.event_status='cancelled' then 'cancelled' else 'removed' end
   when c.after_end_date>c.before_end_date then 'extended'
   when c.after_end_date<c.before_end_date then 'shortened' end;
 end if;
 return jsonb_build_object('kind',coalesce(kind,'changed'),'rooms',coalesce(to_jsonb(rooms),'[]'::jsonb));
end$$;

create function private.job_review_message(p_job uuid) returns text language plpgsql stable security definer set search_path='' as $$
declare j public.jobs;r jsonb;subject text;day text;begin
 select * into j from public.jobs where id=p_job;r:=private.job_review_reason(p_job);
 if r is null then return null;end if;
 subject:=case when j.house_id is not null and jsonb_array_length(r->'rooms')>0
  then (select h.name from public.houses h where h.id=j.house_id)||' '||(select string_agg(x,' & ' order by x) from jsonb_array_elements_text(r->'rooms') x)
  else (select name from public.properties where id=j.property_id) end;
 day:=to_char(j.checkout_date,'Mon FMDD');
 return case r->>'kind'
  when 'cancelled' then 'Guest cancelled at '||subject||'. Review the '||day||' cleaning.'
  when 'removed' then subject||' booking was removed from the calendar. Review the '||day||' cleaning.'
  when 'extended' then 'Guest extended their stay at '||subject||'. Move or cancel the '||day||' cleaning.'
  when 'shortened' then 'Guest checks out earlier at '||subject||'. Move the '||day||' cleaning.'
  else subject||' booking changed. Review the '||day||' cleaning.' end;
end$$;

do $$declare definition text;changed text;begin
 definition:=pg_get_functiondef('private.notification_content_before_freshness(uuid,timestamptz,boolean)'::regprocedure);
 changed:=replace(definition,$n$body:=p.name||' cleaning needs calendar review.';$n$,$r$body:=private.job_review_message(j.id);$r$);
 if changed=definition then raise exception 'review copy not found';end if;
 definition:=changed;
 -- Cleaners see the new window, e.g. after a manager records a late checkout.
 changed:=replace(definition,$n$body:='Your cleaning at '||p.name||' on '||to_char(j.checkout_date,'Mon FMDD')||' changed. Review the details.';$n$,
  $r$body:='Your cleaning at '||p.name||' changed. It now runs '||to_char(j.checkout_date,'Mon FMDD')||', '||to_char(j.start_at at time zone j.timezone_snapshot,'FMHH12:MI AM')||'–'||to_char(j.end_at at time zone j.timezone_snapshot,'FMHH12:MI AM')||'.';$r$);
 if changed=definition then raise exception 'changed copy not found';end if;
 execute changed;
end $$;

-- A manager-recorded next-guest check-in; shown while it still falls on the cleaning's day.
alter table public.jobs add column manual_check_in_at timestamptz;

alter function private.job_dto(uuid) rename to job_dto_before_review_reason;
create function private.job_dto(p_job uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select d||jsonb_build_object('reviewReason',private.job_review_reason(p_job)->>'kind')
  ||coalesce((select jsonb_build_object('checkInAt',j.manual_check_in_at) from public.jobs j where j.id=p_job and j.manual_check_in_at>=j.start_at
   and (j.manual_check_in_at at time zone j.timezone_snapshot)::date=j.checkout_date),'{}'::jsonb)
 from private.job_dto_before_review_reason(p_job) d
$$;

-- Managers (admin, or an owner with access to every room in the visit) record when the guest checks out and the
-- next guest checks in, on the cleaning's day, in half-hour steps. The cleaning runs between them. Assignments are
-- kept; the job-change trigger notifies assigned cleaners of the new window.
create function public.bloom_job_checkout_change(p_job uuid,p_checkout time,p_check_in time,p_note text,p_expected_version integer,p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u public.users;j public.jobs;b jsonb;r jsonb;s timestamptz;e timestamptz;scope text;note text:=nullif(trim(p_note),'');
 input jsonb:=jsonb_build_object('job',p_job,'checkout',p_checkout,'checkIn',p_check_in,'note',nullif(trim(p_note),''),'version',p_expected_version);begin
 u:=private.require_actor();if u.role not in ('admin','owner') then raise exception 'FORBIDDEN';end if;
 if p_checkout is null or p_check_in is null or p_check_in<=p_checkout or p_expected_version is null or coalesce(length(note),0)>1000
  or extract(epoch from p_checkout)::integer%1800<>0 or extract(epoch from p_check_in)::integer%1800<>0 then raise exception 'VALIDATION_ERROR';end if;
 select * into j from public.jobs where id=p_job;if j.id is null then raise exception 'NOT_FOUND';end if;
 if j.house_id is not null then
  perform pg_advisory_xact_lock(hashtextextended('house-visit:'||j.house_id,0));
  if not private.visit_access(j.id,true) then raise exception 'NOT_FOUND';end if;
 elsif u.role<>'admin' and not (exists(select 1 from public.property_owners o where o.property_id=j.property_id and o.owner_id=u.id) and private.people_access(j.property_id,u.id)) then raise exception 'NOT_FOUND';end if;
 scope:='job_checkout_change';r:=private.receipt(scope,p_key,input);if r is not null then return r;end if;
 select * into j from public.jobs where id=p_job for update;
 if j.status<>'open' or j.started_at is not null then raise exception 'INVALID_STATE';end if;
 if j.version<>p_expected_version then raise exception 'CONFLICT';end if;
 s:=(j.checkout_date+p_checkout) at time zone j.timezone_snapshot;e:=(j.checkout_date+p_check_in) at time zone j.timezone_snapshot;
 if e<=clock_timestamp() then raise exception 'VALIDATION_ERROR';end if;
 -- Assigned cleaners must not end up double-booked.
 if exists(select 1 from public.assignments a join public.assignments mine on mine.cleaner_id=a.cleaner_id and mine.job_id=j.id and mine.ended_at is null
  join public.jobs other on other.id=a.job_id where a.ended_at is null and other.id<>j.id and other.status='open' and other.start_at<e and other.end_at>s) then raise exception 'CONFLICT';end if;
 b:=private.job_snapshot(j.id);
 -- Like the calendar's manual move: an overridden window is no longer re-derived from the booking feed.
 update public.jobs set start_at=s,end_at=e,manual_check_in_at=e,manual_date_override=manual_date_override or house_id is null,version=version+1,updated_at=clock_timestamp() where id=j.id;
 perform private.audit(j.id,'checkout_change',b,p_key,jsonb_build_object('note',note,'checkout',p_checkout,'checkIn',p_check_in));
 return private.save_receipt(scope,p_key,input,private.job_dto(j.id));
end$$;

revoke all on function private.job_review_reason(uuid),private.job_review_message(uuid),private.job_dto_before_review_reason(uuid),private.job_dto(uuid) from public,anon,authenticated,service_role;
revoke all on function public.bloom_job_checkout_change(uuid,time,time,text,integer,text) from public,anon,service_role;
grant execute on function public.bloom_job_checkout_change(uuid,time,time,text,integer,text) to authenticated;
commit;
