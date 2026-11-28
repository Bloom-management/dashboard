begin;
-- A general cleaning remembers why its rooms dropped out ("Guest extended their stay. This will now be a general cleaning.").
alter table public.jobs add column general_reason text check (general_reason in ('cancelled','removed','extended','shortened','changed'));

do $$declare def text;changed text;begin
 def:=pg_get_functiondef('public.bloom_room_visit_action(uuid,text,jsonb,integer,text)'::regprocedure);
 changed:=replace(def,'declare spaces uuid[];','declare reason text;spaces uuid[];');
 if changed=def then raise exception 'general action declare not found';end if;def:=changed;
 -- Read before the switch moves rooms out and clears the review.
 changed:=replace(def,$n$ pay:=(p_data->>'payCents')::integer;$n$,$r$ pay:=(p_data->>'payCents')::integer;reason:=private.job_review_reason(j.id)->>'kind';$r$);
 if changed=def then raise exception 'general action pay not found';end if;def:=changed;
 changed:=replace(def,'update public.jobs set general_since=clock_timestamp(),general_spaces=spaces,','update public.jobs set general_since=clock_timestamp(),general_spaces=spaces,general_reason=reason,');
 if changed=def then raise exception 'general action update not found';end if;
 execute changed;
 def:=pg_get_functiondef('private.visit_refresh(uuid)'::regprocedure);
 changed:=replace(def,'general_since=null,general_spaces=null where id=p_job','general_since=null,general_spaces=null,general_reason=null where id=p_job');
 if changed=def then raise exception 'visit refresh reset not found';end if;
 execute changed;
end$$;

alter function private.job_dto(uuid) rename to job_dto_before_general_reason;
-- With its rooms gone, a general cleaning is titled "<house> General cleaning" rather than "<house> Review".
create function private.job_dto(p_job uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select private.job_dto_before_general_reason(p_job)||jsonb_build_object('generalReason',j.general_reason)
  ||case when j.general_since is not null and not exists(select 1 from private.room_turnovers t where t.job_id=j.id and t.included)
   then jsonb_build_object('propertyName',split_part(h.name,',',1)||' General cleaning') else '{}'::jsonb end
 from public.jobs j left join public.houses h on h.id=j.house_id where j.id=p_job
$$;
revoke all on function private.job_dto_before_general_reason(uuid),private.job_dto(uuid) from public,anon,authenticated,service_role;
commit;
