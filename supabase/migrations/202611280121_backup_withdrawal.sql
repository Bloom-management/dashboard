begin;
-- With an on-call backup free that day, an assigned cleaner may pass a Bloom cleaning to the backup up to two hours
-- before start, instead of the usual six-hour withdrawal cutoff.

-- Someone is on call for the job's city and property-local day and isn't already working this job.
create function private.backup_available(p_job uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.jobs j join public.properties p on p.id=j.property_id
  cross join lateral private.on_call_queue(p.city_id,j.checkout_date) q
  where j.id=p_job and not exists(select 1 from public.assignments a where a.job_id=j.id and a.cleaner_id=q.cleaner_id and a.ended_at is null))
$$;

do $$declare def text;changed text;begin
 def:=pg_get_functiondef('private.job_action_v1(uuid,text,text,integer,jsonb)'::regprocedure);
 changed:=replace(def,
  'if j.cleaning_management=''bloom'' and not private.withdrawal_allowed(t,j.start_at) and not private.practice_withdrawal(j.id,u.id) then',
  'if j.cleaning_management=''bloom'' and not private.withdrawal_allowed(t,j.start_at) and not (t<=j.start_at-interval ''2 hours'' and private.backup_available(j.id)) and not private.practice_withdrawal(j.id,u.id) then');
 if changed=def then raise exception 'withdraw deadline check not found';end if;
 execute changed;
end$$;

-- Assigned cleaners see whether a backup can take their place.
alter function private.job_dto(uuid) rename to job_dto_before_backup;
create function private.job_dto(p_job uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select private.job_dto_before_backup(p_job)||jsonb_build_object('backupAvailable',
  j.cleaning_management='bloom' and j.status='open' and j.started_at is null
  and exists(select 1 from public.assignments a where a.job_id=j.id and a.cleaner_id=(private.actor()).id and a.ended_at is null)
  and private.backup_available(j.id))
 from public.jobs j where j.id=p_job
$$;

revoke all on function private.backup_available(uuid),private.job_dto_before_backup(uuid),private.job_dto(uuid) from public,anon,authenticated,service_role;
commit;
