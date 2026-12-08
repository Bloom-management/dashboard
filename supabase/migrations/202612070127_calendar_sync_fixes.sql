begin;
-- Calendar sync policy fixes (3628 Trumbull spec):
-- 1. Overlap conflicts only compare confirmed reservations (blocked/unknown spans never pause cleanings).
-- 2. Missing future bookings require two consecutive absent sync runs before cancelling; past stays never cancel.
-- 3. Confirmed cancellations void open unstarted cleanings into Cancelled (reusing existing cleaner notifications).
-- 4. Extensions reuse the cancel mechanic: void old-date cleaning into Cancelled with moved_to_date, stand new date.
-- 5. Human resolutions stay sticky and one job's overlap never cascades to sibling jobs whose reservation didn't change.
-- 6. Surface before/after dates and conflict reasons in calendar_changes, admin/owner calendars, and job review reasons.

alter table public.calendar_events add column missing_sync_count integer not null default 0;
alter table public.jobs add column moved_to_date date;
alter table public.jobs add column review_resolved_at timestamptz;

create function private.calendar_change_dto(c public.calendar_changes) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object(
    'id', c.id,
    'type', c.type,
    'beforeStartDate', c.before_start_date,
    'beforeEndDate', c.before_end_date,
    'afterStartDate', c.after_start_date,
    'afterEndDate', c.after_end_date,
    'message', case
      when c.type = 'removed' then
        case
          when c.before_start_date is not null and c.before_end_date is not null
          then 'Booking cancelled (' || to_char(c.before_start_date, 'Mon FMDD') || '–' || to_char(c.before_end_date, 'Mon FMDD') || ').'
          else 'Booking cancelled.'
        end
      when c.type = 'changed' then
        case
          when c.before_end_date is not null and c.after_end_date is not null and c.after_end_date > c.before_end_date
          then 'Stay extended: ' || to_char(c.before_end_date, 'Mon FMDD') || ' → ' || to_char(c.after_end_date, 'Mon FMDD') || '.'
          when c.before_end_date is not null and c.after_end_date is not null and c.after_end_date < c.before_end_date
          then 'Checkout moved earlier: ' || to_char(c.before_end_date, 'Mon FMDD') || ' → ' || to_char(c.after_end_date, 'Mon FMDD') || '.'
          when c.before_start_date is not null and c.after_start_date is not null and c.before_start_date <> c.after_start_date
          then 'Check-in changed: ' || to_char(c.before_start_date, 'Mon FMDD') || ' → ' || to_char(c.after_start_date, 'Mon FMDD') || '.'
          else 'Calendar dates changed.'
        end
      when c.notice_key like '%:conflict:overlap:%' then 'Overlapping reservations detected. Review the schedule.'
      when c.notice_key like '%:conflict:protected_turnover' then 'Another reservation matched this protected cleaning date.'
      else 'Calendar conflict needs review.'
    end,
    'acknowledged', c.acknowledged_at is not null
  )
$$;

create or replace function private.job_changes(p_job uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(private.calendar_change_dto(c) order by c.created_at, c.id), '[]')
  from public.calendar_changes c where c.job_id = p_job
$$;

create or replace function public.bloom_owner_calendar_before_manual(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u public.users; begin
  u := private.require_actor('owner');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then raise exception 'VALIDATION_ERROR'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'propertyId', p.id, 'propertyName', p.name, 'timezone', p.timezone,
      'startDate', e.start_local_date, 'endDate', e.end_local_date,
      'providers', jsonb_build_array(s.provider), 'kind', e.kind, 'removed', e.source_status = 'removed',
      'changes', (select coalesce(jsonb_agg(private.calendar_change_dto(c) order by c.created_at, c.id), '[]')
                  from public.calendar_changes c where c.event_id = e.id and c.job_id is null)
    ) order by e.start_local_date, e.id), '[]')
    from public.calendar_events e
    join public.calendar_sources s on s.id = e.source_id
    join public.properties p on p.id = s.property_id
    where p.deleted_at is null
      and exists(select 1 from public.property_owners po where po.property_id = p.id and po.owner_id = u.id)
      and e.start_local_date <= p_to and e.end_local_date >= p_from
  );
end $$;

create or replace function public.bloom_admin_property_calendar_events_before_manual(p_property uuid, p_cursor uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; begin
  perform private.require_actor('admin');
  if not exists(select 1 from public.properties where id = p_property and deleted_at is null) then raise exception 'NOT_FOUND'; end if;
  with page as (
    select e.id, e.source_id, s.provider, e.start_local_date, e.end_local_date, e.kind, e.evidence, e.source_status, e.review_required, e.missing_reason
    from public.calendar_events e join public.calendar_sources s on s.id = e.source_id
    where s.property_id = p_property and (p_cursor is null or e.id > p_cursor)
    order by e.id limit 101
  ), shown as (select * from page order by id limit 100)
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object(
      'id', e.id, 'sourceId', e.source_id, 'provider', e.provider,
      'startDate', e.start_local_date, 'endDate', e.end_local_date,
      'kind', e.kind, 'evidence', e.evidence, 'status', e.source_status,
      'reviewRequired', e.review_required, 'missingReason', e.missing_reason,
      'changes', (select coalesce(jsonb_agg(private.calendar_change_dto(c) order by c.created_at, c.id), '[]')
                  from public.calendar_changes c where c.event_id = e.id and c.job_id is null)
    ) order by e.id) from shown e), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) > 100 then (select max(id::text) from shown) else null end
  ) into result;
  return result;
end $$;

create or replace function public.bloom_calendar_add_cleanings(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u public.users; begin
  u := private.require_actor();
  if u.role not in ('owner', 'admin') then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to - p_from not between 0 and 2192 then raise exception 'VALIDATION_ERROR'; end if;
  return coalesce((
    select jsonb_agg(private.calendar_add_cleaning(j) || jsonb_build_object('job', private.job_dto(j.id)) order by j.checkout_date, j.id)
    from public.jobs j
    where private.calendar_add_access(j.property_id) and j.checkout_date between p_from and p_to
  ), '[]'::jsonb);
end $$;

create or replace function private.job_review_reason(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare j public.jobs; c public.calendar_changes; e public.calendar_events; kind text; rooms text[]; begin
  select * into j from public.jobs where id = p_job;
  if j.id is null or not j.review_required then return null; end if;
  if j.house_id is not null then
    select array_agg(distinct p.room_identifier) filter(where p.room_identifier is not null),
      case
        when bool_or(coalesce(ev.event_status = 'cancelled', false) or coalesce(b.status = 'cancelled', false)) then 'cancelled'
        when bool_or(coalesce(ev.source_status = 'removed', false)) then 'removed'
        when bool_or(t.checkout_date > j.checkout_date) then 'extended'
        when bool_or(t.checkout_date < j.checkout_date) then 'shortened'
      end
    into rooms, kind
    from private.room_turnovers t join public.properties p on p.id = t.property_id
    left join public.calendar_events ev on ev.id = t.event_id
    left join private.manual_bookings b on b.id = t.booking_id
    where t.job_id = j.id and t.state = 'review';
  else
    select * into c from public.calendar_changes where job_id = j.id and acknowledged_at is null order by created_at desc limit 1;
    if c.id is not null then select * into e from public.calendar_events where id = c.event_id; end if;
    kind := case
      when c.id is null then null
      when c.type = 'conflict' then 'conflict'
      when c.type = 'removed' then case when e.event_status = 'cancelled' then 'cancelled' else 'removed' end
      when c.after_end_date > c.before_end_date then 'extended'
      when c.after_end_date < c.before_end_date then 'shortened'
    end;
  end if;
  return jsonb_build_object('kind', coalesce(kind, 'changed'), 'rooms', coalesce(to_jsonb(rooms), '[]'::jsonb));
end $$;

create or replace function private.job_review_message(p_job uuid) returns text
language plpgsql stable security definer set search_path='' as $$
declare j public.jobs; r jsonb; subject text; day text; begin
  select * into j from public.jobs where id = p_job;
  r := private.job_review_reason(p_job);
  if r is null then return null; end if;
  subject := case
    when j.house_id is not null and jsonb_array_length(r->'rooms') > 0
    then (select h.name from public.houses h where h.id = j.house_id) || ' ' || (select string_agg(x, ' & ' order by x) from jsonb_array_elements_text(r->'rooms') x)
    else (select name from public.properties where id = j.property_id)
  end;
  day := to_char(j.checkout_date, 'Mon FMDD');
  return case r->>'kind'
    when 'conflict' then 'Overlapping reservations at ' || subject || '. Review the ' || day || ' cleaning.'
    when 'cancelled' then 'Guest cancelled at ' || subject || '. Review the ' || day || ' cleaning.'
    when 'removed' then subject || ' booking was removed from the calendar. Review the ' || day || ' cleaning.'
    when 'extended' then 'Guest extended their stay at ' || subject || '. Move or cancel the ' || day || ' cleaning.'
    when 'shortened' then 'Guest checks out earlier at ' || subject || '. Move the ' || day || ' cleaning.'
    else subject || ' booking changed. Review the ' || day || ' cleaning.'
  end;
end $$;

alter function private.job_dto(uuid) rename to job_dto_before_calendar_fixes;
create function private.job_dto(p_job uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.job_dto_before_calendar_fixes(p_job) || jsonb_build_object('movedToDate', j.moved_to_date)
  from public.jobs j where j.id = p_job
$$;

do $$ declare def text; changed text; begin
  def := pg_get_functiondef('private.job_action_v1(uuid,text,text,integer,jsonb)'::regprocedure);
  changed := replace(def, 'update public.jobs set review_required=false where id=j.id;', 'update public.jobs set review_required=false,review_resolved_at=t where id=j.id;');
  if changed = def then raise exception 'job_action_v1 review_required update not found'; end if;
  execute changed;
end $$;

create or replace function private.calendar_apply_before_room_visits(p_source uuid, p_run uuid, p_actor uuid, p_snapshot jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  p public.properties; item jsonb; e public.calendar_events; old_e public.calendar_events; j public.jobs; b jsonb; pair record;
  changed uuid[] := '{}'; n_created integer := 0; n_updated integer := 0; n_removed integer := 0; n_unchanged integer := 0; n_conflicts integer := 0;
  was_new boolean; notice_type text; note boolean; today_local date; was_confirmed_stay boolean;
begin
  select p0.* into p from public.properties p0 join public.calendar_sources s on s.property_id = p0.id where s.id = p_source;
  today_local := (clock_timestamp() at time zone p.timezone)::date;

  for item in select value from jsonb_array_elements(p_snapshot->'events') loop
    select * into old_e from public.calendar_events where source_id = p_source and uid = item->>'uid' and recurrence_key = item->>'recurrenceKey';
    was_new := not found;
    if not was_new and private.calendar_event_value(old_e) = item and old_e.missing_reason is null then
      update public.calendar_events set last_seen_run_id = p_run, missing_sync_count = 0 where id = old_e.id;
      n_unchanged := n_unchanged + 1;
      continue;
    end if;
    if was_new then
      insert into public.calendar_events(source_id, uid, recurrence_key, start_local_date, end_local_date, kind, content_hash, event_status, source_status, evidence, review_required, missing_sync_count, last_seen_run_id)
      values(p_source, item->>'uid', item->>'recurrenceKey', (item->>'startDate')::date, (item->>'endDate')::date, item->>'kind', item->>'contentHash', item->>'status',
             case when item->>'status' = 'cancelled' then 'removed' else 'active' end, item->>'evidence', (item->>'reviewRequired')::boolean, 0, p_run)
      returning * into e;
      n_created := n_created + 1;
    else
      update public.calendar_events
      set start_local_date = (item->>'startDate')::date, end_local_date = (item->>'endDate')::date,
          kind = item->>'kind', content_hash = item->>'contentHash', event_status = item->>'status',
          source_status = case when item->>'status' = 'cancelled' then 'removed' else 'active' end,
          evidence = item->>'evidence', review_required = (item->>'reviewRequired')::boolean,
          missing_reason = null, missing_sync_count = 0, last_seen_run_id = p_run,
          transition_version = transition_version + 1, updated_at = clock_timestamp()
      where id = old_e.id returning * into e;
      if e.event_status = 'cancelled' then n_removed := n_removed + 1; else n_updated := n_updated + 1; end if;
    end if;
    insert into public.calendar_event_history(event_id, run_id, before_snapshot, after_snapshot)
    values(e.id, p_run, case when was_new then '{}'::jsonb else to_jsonb(old_e) end, to_jsonb(e));
    changed := array_append(changed, e.id);
    if not was_new or not private.calendar_job_eligible(e) or e.event_status = 'cancelled' then
      perform private.calendar_notice(e.id, null, p_run, case when e.source_status = 'removed' then 'removed' when was_new then 'conflict' else 'changed' end);
    end if;
  end loop;

  -- Missing-twice = cancelled, future-only: past stays naturally fall off feeds after checkout and are ignored.
  for old_e in select * from public.calendar_events where source_id = p_source and source_status = 'active' and last_seen_run_id is distinct from p_run loop
    if old_e.end_local_date < today_local then
      continue;
    end if;
    if old_e.missing_sync_count = 0 then
      update public.calendar_events set missing_sync_count = 1, updated_at = clock_timestamp() where id = old_e.id;
      continue;
    end if;
    update public.calendar_events
    set source_status = 'removed', event_status = 'cancelled', missing_reason = null,
        missing_sync_count = old_e.missing_sync_count + 1, transition_version = transition_version + 1, updated_at = clock_timestamp()
    where id = old_e.id returning * into e;
    insert into public.calendar_event_history(event_id, run_id, before_snapshot, after_snapshot) values(e.id, p_run, to_jsonb(old_e), to_jsonb(e));
    changed := array_append(changed, e.id);
    n_removed := n_removed + 1;
    perform private.calendar_notice(e.id, null, p_run, 'removed');
  end loop;

  -- Preserve external provenance, including identical-date feedback loops.
  for pair in
    select ce.id event_id, ce.transition_version, ce.uid, ce.start_local_date, ce.end_local_date, mb.id booking_id, mb.version booking_version, mb.check_in, mb.checkout
    from public.calendar_events ce
    join private.manual_bookings mb on mb.property_id = p.id and mb.status = 'active' and mb.check_in < ce.end_local_date and ce.start_local_date < mb.checkout
    where ce.source_id = p_source and ce.source_status = 'active' order by ce.id, mb.id
  loop
    insert into private.calendar_returns(event_id, booking_id, state, event_version, booking_version)
    values(pair.event_id, pair.booking_id,
           case when pair.uid = 'bloom-booking-' || pair.booking_id || '@bloomcleaning.org' and pair.start_local_date = pair.check_in and pair.end_local_date = pair.checkout then 'confirmed' else 'ambiguous' end,
           pair.transition_version, pair.booking_version)
    on conflict(event_id) do update
    set state = case when private.calendar_returns.event_version = excluded.event_version and private.calendar_returns.booking_version = excluded.booking_version then private.calendar_returns.state else excluded.state end,
        event_version = excluded.event_version, booking_version = excluded.booking_version;
    if (select state = 'ambiguous' from private.calendar_returns where event_id = pair.event_id) then
      if private.calendar_notice(pair.event_id, null, p_run, 'conflict', 'manual:' || pair.booking_id || ':' || pair.booking_version) then n_conflicts := n_conflicts + 1; end if;
      for j in select * from public.jobs where manual_booking_id = pair.booking_id and status = 'open' and not review_required loop
        b := private.job_snapshot(j.id);
        update public.jobs set review_required = true, version = version + 1 where id = j.id;
        perform private.calendar_audit(j.id, p_run, p_actor, 'manual_import_overlap', b);
      end loop;
    end if;
  end loop;

  -- Reconcile existing linked jobs: cancellations void into Cancelled; extensions void old date with moved_to_date.
  for e in select * from public.calendar_events where id = any(changed) order by id loop
    notice_type := case when e.source_status = 'removed' then 'removed' else 'changed' end;
    was_confirmed_stay := exists(
      select 1 from public.calendar_event_history h
      where h.event_id = e.id and h.run_id = p_run
        and h.before_snapshot->>'kind' = 'reservation'
        and not coalesce((h.before_snapshot->>'review_required')::boolean, false)
    );
    for j in select j0.* from public.jobs j0 join public.job_events je on je.job_id = j0.id where je.event_id = e.id order by j0.id loop
      b := private.job_snapshot(j.id);
      note := private.calendar_notice(e.id, j.id, p_run, notice_type);
      if j.status = 'completed' then
        if note then perform private.calendar_audit(j.id, p_run, p_actor, 'calendar_completed_warning', b); end if;
      elsif j.status = 'open' and (j.started_at is not null or j.manual_date_override or j.creation_origin <> 'imported') then
        if not j.review_required then update public.jobs set review_required = true, version = version + 1, updated_at = clock_timestamp() where id = j.id; end if;
        if note then perform private.calendar_audit(j.id, p_run, p_actor, 'calendar_hold', b); end if;
      elsif j.status = 'open' and e.source_status = 'removed' then
        perform private.calendar_link(j.id, e.id, p_run, p_actor, 'unlinked');
        if not exists(
          select 1 from public.job_events je join public.calendar_events x on x.id = je.event_id
          where je.job_id = j.id and x.source_status = 'active' and private.calendar_job_eligible(x) and x.end_local_date = j.checkout_date
        ) then
          update public.assignments set ended_at = clock_timestamp(), end_reason = 'cancelled' where job_id = j.id and ended_at is null;
          update public.jobs set status = 'cancelled', cancellation_origin = 'calendar', review_required = false, moved_to_date = null, version = version + 1, updated_at = clock_timestamp() where id = j.id;
        end if;
        perform private.calendar_audit(j.id, p_run, p_actor, 'calendar_reconcile_cancelled', b);
      elsif j.status = 'open' and e.source_status = 'active' and private.calendar_job_eligible(e) and e.end_local_date <> j.checkout_date and was_confirmed_stay then
        perform private.calendar_link(j.id, e.id, p_run, p_actor, 'unlinked');
        if not exists(
          select 1 from public.job_events je join public.calendar_events x on x.id = je.event_id
          where je.job_id = j.id and x.source_status = 'active' and private.calendar_job_eligible(x) and x.end_local_date = j.checkout_date
        ) then
          update public.assignments set ended_at = clock_timestamp(), end_reason = 'cancelled' where job_id = j.id and ended_at is null;
          update public.jobs set status = 'cancelled', cancellation_origin = 'calendar', review_required = false, moved_to_date = e.end_local_date, version = version + 1, updated_at = clock_timestamp() where id = j.id;
        end if;
        perform private.calendar_audit(j.id, p_run, p_actor, case when e.end_local_date > j.checkout_date then 'guest_stay_extended' else 'guest_stay_shortened' end, b);
      elsif j.status = 'open' and (j.review_required or (e.source_status = 'active' and not private.calendar_job_eligible(e))) then
        if not j.review_required then update public.jobs set review_required = true, version = version + 1, updated_at = clock_timestamp() where id = j.id; end if;
        if note then perform private.calendar_audit(j.id, p_run, p_actor, 'calendar_hold', b); end if;
      elsif note then
        perform private.calendar_audit(j.id, p_run, p_actor, 'calendar_event_changed', b);
      end if;
    end loop;
  end loop;

  -- Create or link turnovers for active eligible reservations.
  for e in
    select x.* from public.calendar_events x join public.calendar_sources s on s.id = x.source_id
    where s.property_id = p.id and x.source_status = 'active' and private.calendar_job_eligible(x) and x.id = any(changed)
    order by x.end_local_date, x.id
  loop
    if exists(select 1 from public.job_events je join public.jobs z on z.id = je.job_id where je.event_id = e.id and (z.manual_date_override or z.creation_origin <> 'imported')) then continue; end if;
    if exists(select 1 from public.job_events je join public.jobs z on z.id = je.job_id where je.event_id = e.id and (z.status = 'completed' or (z.status = 'open' and (z.review_required or z.manual_date_override or z.creation_origin <> 'imported' or z.started_at is not null))) and z.checkout_date <> e.end_local_date) then continue; end if;
    select * into j from public.jobs where property_id = p.id and checkout_date = e.end_local_date and creation_origin = 'imported' and not manual_date_override;
    if found then
      if exists(select 1 from public.job_events where job_id = j.id and event_id = e.id) then
        if e.review_required and j.status = 'open' and not j.review_required then
          b := private.job_snapshot(j.id);
          update public.jobs set review_required = true, version = version + 1, updated_at = clock_timestamp() where id = j.id;
          perform private.calendar_audit(j.id, p_run, p_actor, 'calendar_hold', b);
        end if;
        continue;
      end if;
      b := private.job_snapshot(j.id);
      if j.status = 'completed' or j.review_required or exists(select 1 from public.assignments where job_id = j.id and ended_at is null) or (j.status = 'cancelled' and j.cancellation_origin is distinct from 'calendar') then
        note := private.calendar_notice(e.id, j.id, p_run, 'conflict', 'protected_turnover');
        if note then
          n_conflicts := n_conflicts + 1;
          perform private.calendar_link(j.id, e.id, p_run, p_actor, 'observed_protected');
          if j.status = 'open' and not j.review_required then update public.jobs set review_required = true, version = version + 1, updated_at = clock_timestamp() where id = j.id; end if;
          perform private.calendar_audit(j.id, p_run, p_actor, 'calendar_protected_provenance', b);
        end if;
        continue;
      end if;
      if j.status = 'cancelled' then
        update public.jobs set status = 'open', cancellation_origin = null, review_required = false, moved_to_date = null, version = version + 1, updated_at = clock_timestamp() where id = j.id;
      end if;
    else
      b := null;
      if (((e.end_local_date + time '11:00') at time zone p.timezone) at time zone p.timezone) is distinct from e.end_local_date + time '11:00'
        or (((e.end_local_date + time '15:00') at time zone p.timezone) at time zone p.timezone) is distinct from e.end_local_date + time '15:00' then
        perform private.calendar_error('VALIDATION_ERROR');
      end if;
      insert into public.jobs(property_id, checkout_date, start_at, end_at, timezone_snapshot, solo_rate_cents_snapshot, review_required)
      values(p.id, e.end_local_date, (e.end_local_date + time '11:00') at time zone p.timezone, (e.end_local_date + time '15:00') at time zone p.timezone, p.timezone, p.solo_rate_cents, e.review_required)
      returning * into j;
    end if;
    perform private.calendar_link(j.id, e.id, p_run, p_actor, 'linked');
    perform private.calendar_audit(j.id, p_run, p_actor, 'calendar_link_event', b);
  end loop;

  -- Overlap check: only confirmed reservations conflict; availability blocks never pause cleanings.
  -- Scoped to jobs whose own reservation changed; human resolutions stay sticky across sibling updates.
  for pair in
    select a.id a_id, b0.id b_id, a.transition_version a_version, b0.transition_version b_version,
           a.end_local_date a_end, b0.end_local_date b_end,
           (a.id = any(changed)) a_changed, (b0.id = any(changed)) b_changed
    from public.calendar_events a join public.calendar_sources sa on sa.id = a.source_id
    join public.calendar_events b0 on a.id < b0.id join public.calendar_sources sb on sb.id = b0.source_id
    where sa.property_id = p.id and sb.property_id = p.id
      and a.source_status = 'active' and b0.source_status = 'active'
      and a.kind = 'reservation' and not a.review_required
      and b0.kind = 'reservation' and not b0.review_required
      and (a.id = any(changed) or b0.id = any(changed))
      and (a.start_local_date, a.end_local_date) is distinct from (b0.start_local_date, b0.end_local_date)
      and ((a.start_local_date < b0.end_local_date and b0.start_local_date < a.end_local_date) or a.end_local_date = b0.end_local_date)
  loop
    for j in
      select * from public.jobs
      where property_id = p.id
        and ((pair.a_changed and checkout_date = pair.a_end) or (pair.b_changed and checkout_date = pair.b_end))
      order by id
    loop
      if j.review_resolved_at is not null
         and not exists(select 1 from public.job_events je where je.job_id = j.id and je.event_id = any(changed))
      then
        continue;
      end if;
      b := private.job_snapshot(j.id);
      note := private.calendar_notice(pair.a_id, j.id, p_run, 'conflict', 'overlap:' || pair.b_id || ':' || pair.b_version);
      note := private.calendar_notice(pair.b_id, j.id, p_run, 'conflict', 'overlap:' || pair.a_id || ':' || pair.a_version) or note;
      if note then
        n_conflicts := n_conflicts + 1;
        if j.status = 'open' and not j.review_required then
          update public.jobs set review_required = true, version = version + 1, updated_at = clock_timestamp() where id = j.id;
        end if;
        perform private.calendar_audit(j.id, p_run, p_actor, 'calendar_overlap', b);
      end if;
    end loop;
  end loop;

  return jsonb_build_object('runId', p_run, 'created', n_created, 'updated', n_updated, 'removed', n_removed, 'unchanged', n_unchanged, 'conflicts', n_conflicts, 'status', 'success');
end $$;

create or replace function private.calendar_apply(p_source uuid, p_run uuid, p_actor uuid, p_snapshot jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  p public.properties; item jsonb; e public.calendar_events; old_e public.calendar_events; t private.room_turnovers;
  jid uuid; created integer := 0; updated integer := 0; removed integer := 0; unchanged integer := 0; review_count integer := 0; today_local date;
begin
  select prop.* into p from public.properties prop join public.calendar_sources s on s.property_id = prop.id where s.id = p_source;
  if p.listing_type <> 'room' then return private.calendar_apply_before_room_visits(p_source, p_run, p_actor, p_snapshot); end if;
  perform pg_advisory_xact_lock(hashtextextended('house-visit:' || p.house_id, 0));
  today_local := (clock_timestamp() at time zone p.timezone)::date;

  for item in select value from jsonb_array_elements(p_snapshot->'events') loop
    select * into old_e from public.calendar_events where source_id = p_source and uid = item->>'uid' and recurrence_key = item->>'recurrenceKey';
    if old_e.id is not null and private.calendar_event_value(old_e) = item and old_e.missing_reason is null then
      update public.calendar_events set last_seen_run_id = p_run, missing_sync_count = 0 where id = old_e.id;
      unchanged := unchanged + 1;
      if not exists(select 1 from private.room_turnovers where event_id = old_e.id) then
        if old_e.source_status = 'active' and private.calendar_job_eligible(old_e) and p.draft_data is null then
          jid := private.room_turnover_attach(p.id, old_e.end_local_date, (old_e.end_local_date + greatest(p.cleaning_start_time, p.default_checkout_time)) at time zone p.timezone, (old_e.end_local_date + p.cleaning_end_time) at time zone p.timezone, old_e.id);
          insert into public.job_events(job_id, event_id) values(jid, old_e.id) on conflict do nothing;
        elsif old_e.kind = 'reservation' and (old_e.review_required or private.manual_import_conflict(old_e.id)) then
          if private.calendar_notice(old_e.id, null, p_run, 'conflict', 'room_booking_review') then review_count := review_count + 1; end if;
        end if;
      end if;
      continue;
    end if;
    if old_e.id is null then
      insert into public.calendar_events(source_id, uid, recurrence_key, start_local_date, end_local_date, kind, content_hash, event_status, source_status, evidence, review_required, missing_sync_count, last_seen_run_id)
      values(p_source, item->>'uid', item->>'recurrenceKey', (item->>'startDate')::date, (item->>'endDate')::date, item->>'kind', item->>'contentHash', item->>'status',
             case when item->>'status' = 'cancelled' then 'removed' else 'active' end, item->>'evidence', (item->>'reviewRequired')::boolean, 0, p_run)
      returning * into e;
      created := created + 1;
    else
      update public.calendar_events
      set start_local_date = (item->>'startDate')::date, end_local_date = (item->>'endDate')::date,
          kind = item->>'kind', content_hash = item->>'contentHash', event_status = item->>'status',
          source_status = case when item->>'status' = 'cancelled' then 'removed' else 'active' end,
          evidence = item->>'evidence', review_required = (item->>'reviewRequired')::boolean,
          missing_reason = null, missing_sync_count = 0, last_seen_run_id = p_run,
          transition_version = transition_version + 1, updated_at = clock_timestamp()
      where id = old_e.id returning * into e;
      updated := updated + 1;
    end if;
    insert into public.calendar_event_history(event_id, run_id, before_snapshot, after_snapshot) values(e.id, p_run, coalesce(to_jsonb(old_e), '{}'), to_jsonb(e));
    select * into t from private.room_turnovers where event_id = e.id;
    if e.event_status = 'cancelled' then
      if t.id is not null then perform private.room_turnover_cancel(t.id, 'calendar cancellation'); end if;
      removed := removed + 1;
    elsif private.calendar_job_eligible(e) and e.source_status = 'active' and p.draft_data is null then
      jid := private.room_turnover_attach(p.id, e.end_local_date, (e.end_local_date + greatest(p.cleaning_start_time, p.default_checkout_time)) at time zone p.timezone, (e.end_local_date + p.cleaning_end_time) at time zone p.timezone, e.id);
      insert into public.job_events(job_id, event_id) values(jid, e.id) on conflict do nothing;
    elsif t.id is not null then
      update private.room_turnovers set state = 'review', revision = revision + 1 where id = t.id;
      update public.jobs set review_required = true, version = version + 1 where id = t.job_id and status <> 'completed';
      perform private.visit_notice(t.job_id, 'unconfirmed:' || e.id || ':' || e.transition_version, 'Room booking changes need review.');
    elsif e.kind = 'reservation' and (e.review_required or private.manual_import_conflict(e.id)) then
      if private.calendar_notice(e.id, null, p_run, 'conflict', 'room_booking_review') then review_count := review_count + 1; end if;
    end if;
  end loop;

  for old_e in select * from public.calendar_events where source_id = p_source and source_status = 'active' and last_seen_run_id is distinct from p_run and coalesce((p_snapshot->>'complete')::boolean, false) loop
    if old_e.end_local_date < today_local then
      continue;
    end if;
    if old_e.missing_sync_count = 0 then
      update public.calendar_events set missing_sync_count = 1, updated_at = clock_timestamp() where id = old_e.id;
      continue;
    end if;
    update public.calendar_events
    set source_status = 'removed', event_status = 'cancelled', missing_reason = null,
        missing_sync_count = old_e.missing_sync_count + 1, transition_version = transition_version + 1, updated_at = clock_timestamp()
    where id = old_e.id returning * into e;
    insert into public.calendar_event_history(event_id, run_id, before_snapshot, after_snapshot) values(e.id, p_run, to_jsonb(old_e), to_jsonb(e));
    perform private.calendar_notice(e.id, null, p_run, 'removed');
    select * into t from private.room_turnovers where event_id = e.id;
    if t.id is not null then
      perform private.room_turnover_cancel(t.id, 'calendar cancellation');
    end if;
    removed := removed + 1;
  end loop;

  return jsonb_build_object('runId', p_run, 'created', created, 'updated', updated, 'removed', removed, 'unchanged', unchanged, 'conflicts', review_count + (select count(*) from private.room_turnovers where house_id = p.house_id and state in ('review', 'unresolved')), 'status', 'success');
end $$;

revoke all on function private.calendar_change_dto(public.calendar_changes),
  private.job_changes(uuid),
  private.job_review_reason(uuid),
  private.job_review_message(uuid),
  private.job_dto_before_calendar_fixes(uuid),
  private.job_dto(uuid),
  private.calendar_apply_before_room_visits(uuid, uuid, uuid, jsonb),
  private.calendar_apply(uuid, uuid, uuid, jsonb),
  public.bloom_owner_calendar_before_manual(date, date),
  public.bloom_admin_property_calendar_events_before_manual(uuid, uuid)
from public, anon, authenticated, service_role;

revoke all on function public.bloom_calendar_add_cleanings(date, date) from public, anon, service_role;
grant execute on function public.bloom_calendar_add_cleanings(date, date) to authenticated;
commit;
