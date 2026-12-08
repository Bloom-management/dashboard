begin;
-- One-time cleanup of the 3628 Trumbull paused-cleaning backlog after 202612070127_calendar_sync_fixes.sql.
-- Safe no-op on any database where these exact property/job rows do not exist.
-- Leaves the 3 older Sep/Oct 2026 jobs (2026-09-21, 2026-09-23, 2026-10-07) untouched.
do $$
declare
  pid constant uuid := 'aca13f01-9336-4fa8-856f-146db0279610';
  overlap_dates constant date[] := array[
    date '2027-01-18', date '2027-01-23', date '2027-02-23', date '2027-02-28',
    date '2027-03-14', date '2027-03-29', date '2027-04-06', date '2027-04-11',
    date '2027-04-18', date '2027-05-19', date '2027-05-23', date '2027-06-01',
    date '2027-06-10', date '2027-06-13', date '2027-07-09', date '2027-09-19'
  ];
  cancel_dates constant date[] := array[
    date '2026-12-10', date '2027-02-14', date '2027-08-31'
  ];
  j public.jobs;
  b jsonb;
  t timestamptz := clock_timestamp();
begin
  -- 1. Unpause the 16 false-positive calendar_overlap jobs (unstarted, open).
  for j in
    select * from public.jobs
    where property_id = pid
      and status = 'open'
      and review_required
      and started_at is null
      and checkout_date = any(overlap_dates)
    order by checkout_date
    for update
  loop
    b := private.job_snapshot(j.id);
    update public.jobs
    set review_required = false,
        review_resolved_at = t,
        version = version + 1,
        updated_at = t
    where id = j.id;
    update public.calendar_changes
    set acknowledged_at = t
    where job_id = j.id and acknowledged_at is null;
    insert into public.job_history(job_id, actor_id, action, before_snapshot, after_snapshot, request_id)
    values(j.id, null, 'keep', b, private.job_snapshot(j.id), 'trumbull-cleanup-overlap-20261207:' || j.id);
  end loop;

  -- 2. Cancel the 3 confirmed-cancellation calendar_hold jobs (unstarted, open).
  for j in
    select * from public.jobs
    where property_id = pid
      and status = 'open'
      and review_required
      and started_at is null
      and checkout_date = any(cancel_dates)
    order by checkout_date
    for update
  loop
    b := private.job_snapshot(j.id);
    update public.assignments
    set ended_at = t, end_reason = 'cancelled'
    where job_id = j.id and ended_at is null;
    update public.jobs
    set status = 'cancelled',
        cancellation_origin = 'calendar',
        review_required = false,
        version = version + 1,
        updated_at = t
    where id = j.id;
    update public.calendar_changes
    set acknowledged_at = t
    where job_id = j.id and acknowledged_at is null;
    insert into public.job_history(job_id, actor_id, action, before_snapshot, after_snapshot, request_id)
    values(j.id, null, 'cancel', b, private.job_snapshot(j.id), 'trumbull-cleanup-cancelled-20261207:' || j.id);
  end loop;
end $$;
commit;
