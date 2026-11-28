begin;
-- Cleaner on-call (backup) weeks.
-- A cleaner volunteers for one Sunday–Saturday week in a city and may mark single days off (0 = Sun … 6 = Sat).
-- Several cleaners can be on call the same day; they form a queue in join order (earliest joined_at first).
-- Week boundaries and "past" use the city's local date (notification_timezone, Detroit by default).
-- TODO(on-call): the dropout → backup offer/notification flow should read private.on_call_queue(city, day)
-- when an assigned cleaner withdraws, and offer the job to the queue in order. Not implemented here.

create table private.on_call_weeks(
 cleaner_id uuid not null references public.users on delete cascade,
 city_id uuid not null references public.cities,
 week_start date not null check(extract(dow from week_start)=0),
 days_off smallint[] not null default '{}' check(days_off <@ array[0,1,2,3,4,5,6]::smallint[]),
 joined_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 primary key(cleaner_id,week_start)
);
create index on_call_weeks_queue on private.on_call_weeks(city_id,week_start,joined_at);
revoke all on private.on_call_weeks from public,anon,authenticated;

-- Who is on call on one property-local day, in queue order. Only cleaners still eligible for the city count.
create function private.on_call_queue(p_city uuid,p_day date) returns table(cleaner_id uuid,display_name text,joined_at timestamptz)
language sql stable security definer set search_path='' as $$
 select w.cleaner_id,coalesce(nullif(trim(u.display_name),''),'Cleaner'),w.joined_at
 from private.on_call_weeks w join public.users u on u.id=w.cleaner_id
 where w.city_id=p_city and w.week_start=p_day-extract(dow from p_day)::integer
  and not (extract(dow from p_day)::smallint=any(w.days_off))
  and (u.role='admin' or (u.role='cleaner' and u.approved_city_id=w.city_id))
 order by w.joined_at,w.cleaner_id
$$;

-- Authorizes the actor for a city and returns the city-local today.
create function private.on_call_scope(p_city uuid,p_join boolean) returns table(actor uuid,today date)
language plpgsql security definer set search_path='' as $$
declare u public.users;c public.cities;begin
 u:=private.require_actor();
 if u.role not in ('cleaner','admin') then raise exception 'FORBIDDEN';end if;
 if p_city is null then raise exception 'VALIDATION_ERROR';end if;
 select * into c from public.cities where id=p_city and active;
 if not found then raise exception 'NOT_FOUND';end if;
 if u.role='cleaner' and p_city is distinct from u.approved_city_id then raise exception 'CITY_MISMATCH';end if;
 -- Backups take Bloom jobs, so joining needs Bloom opportunities on. Viewing and leaving do not.
 if p_join and u.role='cleaner' and not u.bloom_network_enabled then raise exception 'FORBIDDEN';end if;
 actor:=u.id;today:=(clock_timestamp() at time zone coalesce(c.notification_timezone,'America/Detroit'))::date;
 return next;
end$$;

-- One week for the actor: their own state plus the other cleaners on call each day, in queue order.
create function private.on_call_week_dto(p_actor uuid,p_city uuid,p_week date) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'start',p_week,'end',p_week+6,
  'youIn',mine.cleaner_id is not null,
  'daysOff',coalesce((select jsonb_agg(d order by d) from unnest(mine.days_off) d),'[]'::jsonb),
  'days',(select jsonb_agg(coalesce((select jsonb_agg(jsonb_build_object('id',q.cleaner_id,'name',q.display_name) order by q.joined_at,q.cleaner_id)
     from private.on_call_queue(p_city,p_week+d) q where q.cleaner_id<>p_actor),'[]'::jsonb) order by d) from generate_series(0,6) d))
 from (select 1) x left join private.on_call_weeks mine on mine.cleaner_id=p_actor and mine.week_start=p_week and mine.city_id=p_city
$$;

create function public.bloom_on_call_weeks(p_city uuid,p_from date,p_to date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s record;begin
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>124 then raise exception 'VALIDATION_ERROR';end if;
 select * into s from private.on_call_scope(p_city,false);
 return jsonb_build_object('today',s.today,'weeks',(select coalesce(jsonb_agg(private.on_call_week_dto(s.actor,p_city,w::date) order by w),'[]'::jsonb)
  from generate_series(p_from-extract(dow from p_from)::integer,p_to,interval '7 days') w));
end$$;

-- Join a week, or update the days off of a week already joined. Queue position is kept on update.
create function public.bloom_on_call_join(p_city uuid,p_week date,p_days_off smallint[],p_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s record;r jsonb;off smallint[];input jsonb:=jsonb_build_object('city',p_city,'week',p_week,'daysOff',p_days_off);begin
 if p_week is null or extract(dow from p_week)<>0 or p_days_off is null or array_position(p_days_off,null) is not null
  or not (p_days_off <@ array[0,1,2,3,4,5,6]::smallint[]) then raise exception 'VALIDATION_ERROR';end if;
 select * into s from private.on_call_scope(p_city,true);
 r:=private.receipt('on_call_join',p_key,input);if r is not null then return r;end if;
 if p_week+6<s.today then raise exception 'INVALID_STATE';end if;
 select coalesce(array_agg(distinct d order by d),'{}') into off from unnest(p_days_off) d;
 insert into private.on_call_weeks as w(cleaner_id,city_id,week_start,days_off) values(s.actor,p_city,p_week,off)
 on conflict(cleaner_id,week_start) do update set days_off=excluded.days_off,city_id=excluded.city_id,updated_at=clock_timestamp(),
  joined_at=case when w.city_id=excluded.city_id then w.joined_at else clock_timestamp() end;
 return private.save_receipt('on_call_join',p_key,input,private.on_call_week_dto(s.actor,p_city,p_week));
end$$;

create function public.bloom_on_call_leave(p_city uuid,p_week date,p_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s record;r jsonb;input jsonb:=jsonb_build_object('city',p_city,'week',p_week);begin
 if p_week is null or extract(dow from p_week)<>0 then raise exception 'VALIDATION_ERROR';end if;
 select * into s from private.on_call_scope(p_city,false);
 r:=private.receipt('on_call_leave',p_key,input);if r is not null then return r;end if;
 if p_week+6<s.today then raise exception 'INVALID_STATE';end if;
 delete from private.on_call_weeks where cleaner_id=s.actor and week_start=p_week and city_id=p_city;
 return private.save_receipt('on_call_leave',p_key,input,private.on_call_week_dto(s.actor,p_city,p_week));
end$$;

revoke all on function private.on_call_queue(uuid,date),private.on_call_scope(uuid,boolean),private.on_call_week_dto(uuid,uuid,date) from public,anon,authenticated;
revoke all on function public.bloom_on_call_weeks(uuid,date,date),public.bloom_on_call_join(uuid,date,smallint[],text),public.bloom_on_call_leave(uuid,date,text) from public,anon;
grant execute on function public.bloom_on_call_weeks(uuid,date,date),public.bloom_on_call_join(uuid,date,smallint[],text),public.bloom_on_call_leave(uuid,date,text) to authenticated;
commit;
