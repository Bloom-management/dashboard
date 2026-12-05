begin;
-- Alert every admin when cleanings are paused for review (review_required turns on), e.g. after a booking disappears
-- from or changes in a calendar feed. One alert per property per transaction, so a sync that pauses 20 cleanings
-- sends one notification, not 20. The count and first date are read when the alert is shown, and it disappears
-- once nothing at the property is still paused.

create function private.notify_calendar_hold() returns trigger language plpgsql security definer set search_path='' as $$
declare a record;actor uuid;begin
 if new.status<>'open' or not new.review_required or old.review_required then return new;end if;
 actor:=(private.actor()).id;
 for a in select id from public.users where role='admin' and id is distinct from actor loop
  perform private.notification_emit('calendar-hold:'||new.property_id||':'||pg_current_xact_id(),a.id,'calendar','calendar_hold',
   new.id,new.property_id,jsonb_build_object('audience','manager'));
 end loop;
 return new;
end $$;
create trigger zzz_notify_calendar_hold after update of review_required on public.jobs for each row execute function private.notify_calendar_hold();

alter function private.notification_content(uuid,timestamptz,boolean) rename to notification_content_before_holds;
create function private.notification_content(p_event uuid,p_now timestamptz,p_push boolean default true) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare e private.notification_events;u public.users;p public.properties;n integer;first_day date;begin
 select * into e from private.notification_events where id=p_event;
 if e.kind is distinct from 'calendar_hold' then return private.notification_content_before_holds(p_event,p_now,p_push);end if;
 select * into u from public.users where id=e.user_id;
 if u.id is null or u.role<>'admin' or e.expires_at<=p_now or (p_push and not coalesce(private.notification_preference(u.id,e.category),false)) then return null;end if;
 select * into p from public.properties where id=e.property_id and active and deleted_at is null;
 if p.id is null then return null;end if;
 select count(*),min(j.checkout_date) into n,first_day from public.jobs j
  where j.property_id=p.id and j.status='open' and j.review_required and j.checkout_date>=(p_now at time zone j.timezone_snapshot)::date;
 if n=0 then return null;end if;
 return jsonb_build_object('body','Booking changed at '||p.name||'. '||n||case when n=1 then ' cleaning is' else ' cleanings are' end
   ||' paused until an admin reviews '||case when n=1 then 'it' else 'them' end||', starting '||to_char(first_day,'Mon FMDD')||'.',
  'url','/admin?view=jobs&date='||first_day);
end $$;

revoke all on function private.notify_calendar_hold(),private.notification_content_before_holds(uuid,timestamptz,boolean),
 private.notification_content(uuid,timestamptz,boolean) from public,anon,authenticated,service_role;
commit;
