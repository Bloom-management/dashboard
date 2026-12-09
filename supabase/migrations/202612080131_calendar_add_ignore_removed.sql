begin;
-- Cancelled/removed calendar events must not occupy a unit in Add-to-calendar availability checks,
-- even if a legacy removed row still carries missing_reason = 'horizon_unknown'.
update public.calendar_events
set missing_reason = null
where source_status = 'removed' and missing_reason is not null;

create or replace function private.calendar_add_stays(p_property uuid)
returns table(id uuid, start_date date, end_date date, label text)
language sql stable security definer set search_path='' as $$
  select e.id, e.start_local_date, e.end_local_date,
    case s.provider when 'airbnb' then 'Airbnb' when 'vrbo' then 'Vrbo' else 'Calendar stay' end
  from public.calendar_events e
  join public.calendar_sources s on s.id = e.source_id
  where s.property_id = p_property
    and e.source_status = 'active'
  union all
  select b.id, b.check_in, b.checkout, 'Direct booking'
  from private.manual_bookings b
  where b.property_id = p_property and b.status = 'active'
$$;

revoke all on function private.calendar_add_stays(uuid) from public,anon,authenticated,service_role;
commit;
