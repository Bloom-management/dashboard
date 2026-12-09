begin;
-- Return the next eligible on-call backup cleaner in queue for an open Bloom job.
create or replace function private.next_backup(p_job uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select (
    select jsonb_build_object('id', q.cleaner_id, 'name', q.display_name)
    from public.properties p
    cross join lateral private.on_call_queue(p.city_id, j.checkout_date) q
    where p.id = j.property_id
      and not exists(
        select 1 from public.assignments a
        where a.job_id = j.id and a.cleaner_id = q.cleaner_id and a.ended_at is null
      )
    limit 1
  )
  from public.jobs j
  where j.id = p_job
    and j.cleaning_management = 'bloom'
    and j.status = 'open'
    and j.started_at is null
$$;

create or replace function private.job_dto(p_job uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select private.job_dto_before_calendar_fixes(p_job) || jsonb_build_object(
    'movedToDate', j.moved_to_date,
    'nextBackup', private.next_backup(j.id)
  )
  from public.jobs j where j.id = p_job
$$;

revoke all on function private.next_backup(uuid), private.job_dto(uuid) from public, anon, authenticated, service_role;
commit;
