begin;
-- Managers choose which shared spaces a general cleaning covers (all of them unless some are turned off).
alter table public.jobs add column general_spaces uuid[];

-- The house's shared spaces a cleaning can cover, in display order.
create function private.general_space_options(p_house uuid) returns table(id uuid,label text,kind text) language sql stable security definer set search_path='' as $$
 select sp.id,sp.label,sp.kind from public.house_spaces sp
 where sp.house_id=p_house and sp.property_id is null and sp.kind in ('bathroom','kitchen','living_room')
 order by sp.kind,sp.label,sp.id
$$;

create or replace function private.visit_general_config(p_job uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('version',j.scope_revision,'supplies','[]'::jsonb,'rooms',coalesce(jsonb_agg(jsonb_build_object('id',sp.id,'label',sp.label,'type',case sp.kind when 'bathroom' then 'bathrooms' else sp.kind end,'requiredPhoto',true) order by sp.kind,sp.id) filter(where sp.id is not null),'[]'))
 from public.jobs j left join public.house_spaces sp on sp.house_id=j.house_id and sp.property_id is null and sp.kind in ('bathroom','kitchen','living_room')
  and (j.general_spaces is null or sp.id=any(j.general_spaces))
 where j.id=p_job group by j.scope_revision
$$;

-- Managers see each shared space and whether the general cleaning covers it.
alter function public.bloom_room_visit(uuid) rename to bloom_room_visit_before_spaces;
create function public.bloom_room_visit(p_job uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r jsonb;j public.jobs;begin
 r:=public.bloom_room_visit_before_spaces(p_job);
 if not coalesce((r->>'canManage')::boolean,false) then return r;end if;
 select * into j from public.jobs where id=p_job;
 return r||jsonb_build_object('generalSpaces',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'label',o.label,'kind',o.kind,'selected',j.general_spaces is null or o.id=any(j.general_spaces)))
  from private.general_space_options(j.house_id) o),'[]'::jsonb));
end$$;

-- The switch accepts the chosen spaces; leaving a general cleaning forgets them.
do $$declare def text;changed text;begin
 def:=pg_get_functiondef('public.bloom_room_visit_action(uuid,text,jsonb,integer,text)'::regprocedure);
 changed:=replace(def,'declare u public.users;j public.jobs;','declare spaces uuid[];u public.users;j public.jobs;');
 if changed=def then raise exception 'general action declare not found';end if;def:=changed;
 changed:=replace(def,$n$k not in ('payCents','hostChargeCents'))$n$,$r$k not in ('payCents','hostChargeCents','spaces'))$r$);
 if changed=def then raise exception 'general action keys not found';end if;def:=changed;
 changed:=replace(def,$n$ pay:=(p_data->>'payCents')::integer;$n$,$r$ pay:=(p_data->>'payCents')::integer;
 if p_data ? 'spaces' then
  if jsonb_typeof(p_data->'spaces') is distinct from 'array' or jsonb_array_length(p_data->'spaces') not between 1 and 50
   or exists(select 1 from jsonb_array_elements(p_data->'spaces') e where jsonb_typeof(e)<>'string' or (e#>>'{}')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then raise exception 'VALIDATION_ERROR';end if;
  select array_agg(distinct (e#>>'{}')::uuid) into spaces from jsonb_array_elements(p_data->'spaces') e;
  if cardinality(spaces)<>jsonb_array_length(p_data->'spaces') or exists(select 1 from unnest(spaces) s where s not in (select o.id from private.general_space_options(j.house_id) o)) then raise exception 'VALIDATION_ERROR';end if;
 end if;$r$);
 if changed=def then raise exception 'general action pay not found';end if;def:=changed;
 changed:=replace(def,'update public.jobs set general_since=clock_timestamp(),','update public.jobs set general_since=clock_timestamp(),general_spaces=spaces,');
 if changed=def then raise exception 'general action update not found';end if;
 execute changed;
 def:=pg_get_functiondef('private.visit_refresh(uuid)'::regprocedure);
 changed:=replace(def,'update public.jobs set general_since=null where id=p_job','update public.jobs set general_since=null,general_spaces=null where id=p_job');
 if changed=def then raise exception 'visit refresh reset not found';end if;
 execute changed;
end$$;

revoke all on function private.general_space_options(uuid),private.visit_general_config(uuid),public.bloom_room_visit_before_spaces(uuid) from public,anon,authenticated,service_role;
revoke all on function public.bloom_room_visit(uuid) from public,anon,service_role;
grant execute on function public.bloom_room_visit(uuid) to authenticated;
commit;
