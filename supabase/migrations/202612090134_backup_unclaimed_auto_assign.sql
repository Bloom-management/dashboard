begin;
-- Auto-assign unclaimed open Bloom cleanings to the next eligible on-call backup
-- 12 hours before start_at, and notify them that they were assigned as a backup.

create or replace function private.backup_take_over(p_job uuid, p_slot smallint, p_from uuid, p_at timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare j public.jobs; p public.properties; backup uuid; aid uuid; begin
  select * into j from public.jobs where id = p_job;
  select * into p from public.properties where id = j.property_id;
  if j.cleaning_management <> 'bloom' or j.status <> 'open' or j.started_at is not null
     or j.review_required or j.setup_required or p_at >= j.end_at then
    return null;
  end if;
  if exists(select 1 from public.assignments where job_id = j.id and slot = p_slot and ended_at is null) then
    return null;
  end if;
  select q.cleaner_id into backup
  from private.on_call_queue(p.city_id, j.checkout_date) q
  join public.users u on u.id = q.cleaner_id
  where q.cleaner_id is distinct from p_from
    and u.role = 'cleaner'
    and u.bloom_network_enabled
    and not exists(
      select 1 from public.assignments a
      where a.job_id = j.id and a.cleaner_id = q.cleaner_id and a.ended_at is null
    )
    and not exists(
      select 1 from public.assignments a
      join public.jobs o on o.id = a.job_id
      where a.cleaner_id = q.cleaner_id and a.ended_at is null
        and o.status = 'open' and o.id <> j.id
        and o.start_at < j.end_at and o.end_at > j.start_at
    )
  order by q.joined_at, q.cleaner_id
  limit 1;
  if backup is null then return null; end if;
  begin
    insert into public.assignments(job_id, cleaner_id, slot, claimed_at)
    values (j.id, backup, p_slot, p_at)
    returning id into aid;
  exception when others then
    return null;
  end;
  update private.notification_events
  set kind = 'backup_assigned',
      payload = payload || case
        when p_from is null then jsonb_build_object('reason', 'unclaimed')
        else jsonb_build_object('withdrawnBy', p_from)
      end
  where event_key = 'assignment:' || aid and user_id = backup;
  return aid;
end $$;

create or replace function private.assign_unclaimed_backups(p_now timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare j record; begin
  for j in
    select jb.id
    from public.jobs jb
    join public.properties p on p.id = jb.property_id and p.active and p.deleted_at is null
    where jb.cleaning_management = 'bloom'
      and jb.status = 'open'
      and jb.started_at is null
      and not jb.review_required
      and not jb.setup_required
      and jb.start_at <= p_now + interval '12 hours'
      and jb.end_at > p_now
      and not exists(
        select 1 from public.assignments a
        where a.job_id = jb.id and a.ended_at is null
      )
    order by jb.start_at, jb.id
  loop
    perform private.backup_take_over(j.id, 1::smallint, null, p_now);
  end loop;
end $$;

create or replace function private.notification_content_before_unfinished(p_event uuid, p_now timestamptz, p_push boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare e private.notification_events; u public.users; j public.jobs; p public.properties; days text; label text; begin
  select * into e from private.notification_events where id = p_event;
  if e.kind not in ('backup_week', 'backup_assigned') then
    return private.notification_content_before_backup(p_event, p_now, p_push);
  end if;
  select * into u from public.users where id = e.user_id;
  if u.id is null or e.expires_at <= p_now or (p_push and not coalesce(private.notification_preference(u.id, e.category), false)) then
    return null;
  end if;
  if e.kind = 'backup_week' then
    if not exists(select 1 from private.on_call_weeks where cleaner_id = u.id and week_start = (e.payload->>'weekStart')::date) then
      return null;
    end if;
    days := to_char((e.payload->>'weekStart')::date, 'Mon FMDD') || '–' || to_char((e.payload->>'weekStart')::date + 6, 'Mon FMDD');
    return jsonb_build_object(
      'body', 'You’re a backup this week (' || days || '). If a cleaning goes unclaimed or a cleaner withdraws, you’ll be assigned automatically.',
      'url', '/cleaner?view=calendar&date=' || (e.payload->>'weekStart')
    );
  end if;
  select * into j from public.jobs where id = e.job_id;
  select * into p from public.properties where id = j.property_id and active and deleted_at is null;
  if j.id is null or p.id is null or j.status <> 'open'
     or not exists(select 1 from public.assignments where id = (e.payload->>'assignmentId')::uuid and cleaner_id = u.id and ended_at is null) then
    return null;
  end if;
  label := coalesce((select h.name from public.houses h where h.id = j.house_id), p.name);
  return jsonb_build_object(
    'body', case
      when e.payload->>'reason' = 'unclaimed'
        then 'You’ve been assigned to ' || label || ' on ' || to_char(j.checkout_date, 'Mon FMDD') || ' as a backup.'
      else 'A cleaner withdrew, so you’ve been assigned to ' || label || ' on ' || to_char(j.checkout_date, 'Mon FMDD') || ' as the backup.'
    end,
    'url', '/cleaner?view=upcoming&date=' || j.checkout_date || '&job=' || j.id
  );
end $$;

create or replace function public.bloom_push_tick(p_now timestamptz default now())
returns integer language plpgsql security definer set search_path='' as $$
begin
  perform private.assign_unclaimed_backups(p_now);
  perform private.notify_unfinished_cleanings(p_now);
  return public.bloom_push_tick_before_unfinished(p_now);
end $$;

revoke all on function private.backup_take_over(uuid, smallint, uuid, timestamptz),
  private.assign_unclaimed_backups(timestamptz),
  private.notification_content_before_unfinished(uuid, timestamptz, boolean) from public, anon, authenticated, service_role;
revoke all on function public.bloom_push_tick(timestamptz) from public, anon, authenticated;
grant execute on function public.bloom_push_tick(timestamptz) to service_role;
commit;
