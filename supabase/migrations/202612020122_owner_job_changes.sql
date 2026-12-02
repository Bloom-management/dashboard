begin;
-- Owners change their own cleanings the way admins do: cancel a job, resolve a calendar review (keep, reschedule or
-- cancel) and switch a room visit to a general cleaning, whether Bloom or their own team manages it.
-- Reassigning and assigning cleaners stay admin only.

-- Admins, or an owner of the listing (of every room in a room visit).
create function private.job_manager(p_job uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.is_admin() or exists(select 1 from public.jobs j join public.property_owners o on o.property_id=j.property_id
  where j.id=p_job and o.owner_id=(private.actor()).id and private.people_access(j.property_id,o.owner_id)
   and (j.house_id is null or private.visit_access(j.id,true)))
$$;
revoke all on function private.job_manager(uuid) from public,anon,authenticated,service_role;

do $$declare def text;changed text;begin
 -- Innermost lifecycle function.
 def:=pg_get_functiondef('private.job_action_v1(uuid,text,text,integer,jsonb)'::regprocedure);
 changed:=replace(def,$n$ if p_action in ('cancel','reassign','keep','reschedule') then if u.role<>'admin' then raise exception 'FORBIDDEN';end if;$n$,
  $r$ if p_action='reassign' then if u.role<>'admin' then raise exception 'FORBIDDEN';end if;
 elsif p_action in ('cancel','keep','reschedule') then if not private.job_manager(p_job) then raise exception 'FORBIDDEN';end if;$r$);
 if changed=def then raise exception 'job action role check not found';end if;
 execute changed;

 -- Property-locking layer; a manual cancellation keeps its 'admin' (manager) origin so calendar sync leaves it cancelled.
 def:=pg_get_functiondef('public.bloom_job_action_before_room_visits(uuid,text,text,integer,jsonb)'::regprocedure);
 changed:=replace(def,$n$ perform private.require_actor('admin');select property_id into pid$n$,
  $r$ if p_action='reassign' then perform private.require_actor('admin');elsif not private.job_manager(p_job) then raise exception 'FORBIDDEN';end if;select property_id into pid$r$);
 if changed=def then raise exception 'property lock role check not found';end if;
 execute changed;

 -- Room-visit layer.
 def:=pg_get_functiondef('public.bloom_job_action_before_admin_assign(uuid,text,text,integer,jsonb)'::regprocedure);
 changed:=replace(def,$n$ if p_action in ('cancel','reassign','keep','reschedule') then perform private.require_actor('admin');elsif$n$,
  $r$ if p_action='reassign' then perform private.require_actor('admin');
 elsif p_action in ('cancel','keep','reschedule') then if not private.job_manager(p_job) then raise exception 'FORBIDDEN';end if;elsif$r$);
 if changed=def then raise exception 'room visit role check not found';end if;
 execute changed;

 -- General cleaning: any manager of the visit, not only owners of owner-managed visits.
 def:=pg_get_functiondef('public.bloom_room_visit_action(uuid,text,jsonb,integer,text)'::regprocedure);
 changed:=replace(def,$n$ if not private.visit_access(j.id,true) or (u.role<>'admin' and j.cleaning_management<>'private') then raise exception 'FORBIDDEN';end if;$n$,
  $r$ if not private.visit_access(j.id,true) then raise exception 'FORBIDDEN';end if;$r$);
 if changed=def then raise exception 'general cleaning role check not found';end if;
 execute changed;
end$$;

revoke all on function private.job_action_v1(uuid,text,text,integer,jsonb),public.bloom_job_action_before_room_visits(uuid,text,text,integer,jsonb),public.bloom_job_action_before_admin_assign(uuid,text,text,integer,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.bloom_job_action(uuid,text,text,integer,jsonb),public.bloom_room_visit_action(uuid,text,jsonb,integer,text) from public,anon,service_role;
grant execute on function public.bloom_job_action(uuid,text,text,integer,jsonb),public.bloom_room_visit_action(uuid,text,jsonb,integer,text) to authenticated;
commit;
