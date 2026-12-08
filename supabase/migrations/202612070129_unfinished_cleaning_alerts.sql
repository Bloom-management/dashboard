begin;
-- One-time alert to admins and property owners when a cleaning was started but is still not completed
-- (no photo-submission completion) 30 minutes after the cleaning window ends (and at least 30 minutes
-- after start, so late-starting cleaners uploading photos are not falsely flagged).
-- Scoped to recent jobs (checkout_date >= property-local today - 1) so historical jobs never fire retroactively.

create function private.notify_unfinished_cleanings(p_now timestamptz) returns void
language plpgsql security definer set search_path='' as $$
declare
  j record;
  u record;
  event_key text;
begin
  for j in
    select job.id, job.property_id, job.house_id, job.checkout_date
    from public.jobs job
    join public.properties p on p.id = job.property_id and p.active and p.deleted_at is null
    where job.status = 'open'
      and job.started_at is not null
      and job.checkout_date >= (p_now at time zone job.timezone_snapshot)::date - 1
      and p_now >= greatest(job.end_at, job.started_at) + interval '30 minutes'
      and not exists(
        select 1 from private.notification_events e
        where e.event_key = 'unfinished-cleaning:' || job.id
      )
  loop
    event_key := 'unfinished-cleaning:' || j.id;
    for u in
      select distinct actor.id
      from public.users actor
      where actor.role = 'admin'
         or (
           actor.role = 'owner'
           and (
             exists(select 1 from public.property_owners po where po.property_id = j.property_id and po.owner_id = actor.id)
             or (
               j.house_id is not null
               and exists(
                 select 1 from private.room_turnovers rt
                 join public.property_owners po on po.property_id = rt.property_id
                 where rt.job_id = j.id and rt.included and po.owner_id = actor.id
               )
             )
           )
         )
    loop
      perform private.notification_emit(
        event_key,
        u.id,
        'completions',
        'unfinished_cleaning',
        j.id,
        j.property_id,
        jsonb_build_object('audience', 'manager', 'date', j.checkout_date),
        p_now + interval '7 days'
      );
    end loop;
  end loop;
end $$;

alter function private.notification_content(uuid, timestamptz, boolean) rename to notification_content_before_unfinished;
create function private.notification_content(p_event uuid, p_now timestamptz, p_push boolean default true) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  e private.notification_events;
  u public.users;
  j public.jobs;
  p public.properties;
  label text;
begin
  select * into e from private.notification_events where id = p_event;
  if e.kind is distinct from 'unfinished_cleaning' then
    return private.notification_content_before_unfinished(p_event, p_now, p_push);
  end if;
  select * into u from public.users where id = e.user_id;
  if u.id is null or u.role not in ('admin', 'owner') or e.expires_at <= p_now
     or (p_push and not coalesce(private.notification_preference(u.id, e.category), false)) then
    return null;
  end if;
  select * into j from public.jobs where id = e.job_id;
  select * into p from public.properties where id = e.property_id and active and deleted_at is null;
  if j.id is null or p.id is null or j.status <> 'open' or j.started_at is null then
    return null;
  end if;
  if u.role = 'owner' and not (
    exists(select 1 from public.property_owners po where po.property_id = j.property_id and po.owner_id = u.id)
    or (
      j.house_id is not null
      and exists(
        select 1 from private.room_turnovers rt
        join public.property_owners po on po.property_id = rt.property_id
        where rt.job_id = j.id and rt.included and po.owner_id = u.id
      )
    )
  ) then
    return null;
  end if;
  label := coalesce((select split_part(h.name, ',', 1) from public.houses h where h.id = j.house_id), p.name);
  return jsonb_build_object(
    'body', label || ' cleaning on ' || to_char(j.checkout_date, 'Mon FMDD') || ' was started but has not been completed.',
    'url', case when u.role = 'owner'
                then '/owner?view=calendar&date=' || j.checkout_date
                else '/admin?view=jobs&date=' || j.checkout_date || '&job=' || j.id
           end
  );
end $$;

alter function public.bloom_push_tick(timestamptz) rename to bloom_push_tick_before_unfinished;
create function public.bloom_push_tick(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path='' as $$
begin
  perform private.notify_unfinished_cleanings(p_now);
  return public.bloom_push_tick_before_unfinished(p_now);
end $$;

revoke all on function private.notify_unfinished_cleanings(timestamptz),
  private.notification_content_before_unfinished(uuid, timestamptz, boolean),
  private.notification_content(uuid, timestamptz, boolean),
  public.bloom_push_tick_before_unfinished(timestamptz)
from public, anon, authenticated, service_role;

revoke all on function public.bloom_push_tick(timestamptz) from public, anon, authenticated;
grant execute on function public.bloom_push_tick(timestamptz) to service_role;
commit;
