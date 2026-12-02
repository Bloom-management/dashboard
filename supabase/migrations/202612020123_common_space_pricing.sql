begin;
-- Bloom prices common-space cleanings per house: what the host is charged and what the cleaners are paid.
-- On a Bloom-managed visit the owner only chooses the shared spaces; the switch uses this price. Admins may still
-- override it per visit. Owner-managed visits keep the owner's own pay.
create table public.house_common_pricing(
 house_id uuid primary key references public.houses,
 host_cents integer not null check(host_cents between 0 and 100000000),
 pool_cents integer not null check(pool_cents between 2 and 100000000 and pool_cents%2=0),
 revision integer not null default 0,
 updated_by uuid references public.users,updated_at timestamptz not null default now()
);
alter table public.house_common_pricing enable row level security;
revoke all on public.house_common_pricing from public,anon,authenticated;

-- Admins read and set a house's common-space price through any of its listings.
create function public.bloom_house_common_pricing(p_property uuid,p_rules jsonb default null,p_revision integer default null,p_key text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare u public.users;h uuid;v public.house_common_pricing;old_value jsonb;r jsonb;input jsonb:=jsonb_build_object('property',p_property,'rules',p_rules,'revision',p_revision);begin
 u:=private.require_actor();if u.role<>'admin' then raise exception 'FORBIDDEN';end if;
 select house_id into h from public.properties where id=p_property;if h is null then raise exception 'NOT_FOUND';end if;
 perform pg_advisory_xact_lock(hashtextextended('house-common-pricing:'||h,0));
 select * into v from public.house_common_pricing where house_id=h for update;
 if p_rules is not null then
  r:=private.receipt('house_common_pricing',p_key,input);if r is not null then return r;end if;
  if p_revision is distinct from coalesce(v.revision,0) then raise exception 'CONFLICT';end if;
  if jsonb_typeof(p_rules) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_rules))<>2
   or exists(select 1 from jsonb_each(p_rules) e where e.key not in ('hostCents','poolCents') or jsonb_typeof(e.value) is distinct from 'number' or (e.value#>>'{}')!~'^\d{1,9}$') then raise exception 'VALIDATION_ERROR';end if;
  if (p_rules->>'hostCents')::integer>100000000 or (p_rules->>'poolCents')::integer not between 2 and 100000000 or (p_rules->>'poolCents')::integer%2<>0 then raise exception 'VALIDATION_ERROR';end if;
  old_value:=coalesce(to_jsonb(v),'{}');
  insert into public.house_common_pricing(house_id,host_cents,pool_cents,revision,updated_by,updated_at)
   values(h,(p_rules->>'hostCents')::integer,(p_rules->>'poolCents')::integer,1,u.id,now())
   on conflict(house_id) do update set host_cents=excluded.host_cents,pool_cents=excluded.pool_cents,revision=public.house_common_pricing.revision+1,updated_by=u.id,updated_at=now()
   returning * into v;
  insert into private.house_pricing_history(house_id,actor_id,before_snapshot,after_snapshot) values(h,u.id,jsonb_build_object('commonSpace',old_value),jsonb_build_object('commonSpace',to_jsonb(v)));
 end if;
 r:=jsonb_build_object('hostCents',v.host_cents,'poolCents',v.pool_cents,'revision',coalesce(v.revision,0));
 if p_rules is not null then return private.save_receipt('house_common_pricing',p_key,input,r);end if;return r;
end$$;
revoke all on function public.bloom_house_common_pricing(uuid,jsonb,integer,text) from public,anon,service_role;
grant execute on function public.bloom_house_common_pricing(uuid,jsonb,integer,text) to authenticated;

-- Managers of a Bloom visit see the house's common-space price (null until an admin sets it).
alter function public.bloom_room_visit(uuid) rename to bloom_room_visit_before_common_pricing;
create function public.bloom_room_visit(p_job uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r jsonb;j public.jobs;begin
 r:=public.bloom_room_visit_before_common_pricing(p_job);
 if not coalesce((r->>'canManage')::boolean,false) then return r;end if;
 select * into j from public.jobs where id=p_job;
 return r||jsonb_build_object('commonPricing',case when j.cleaning_management='bloom' then
  (select jsonb_build_object('hostCents',c.host_cents,'poolCents',c.pool_cents) from public.house_common_pricing c where c.house_id=j.house_id) end);
end$$;
revoke all on function public.bloom_room_visit_before_common_pricing(uuid) from public,anon,authenticated,service_role;
revoke all on function public.bloom_room_visit(uuid) from public,anon,service_role;
grant execute on function public.bloom_room_visit(uuid) to authenticated;

do $$declare def text;changed text;f regprocedure;begin
 -- Bloom visits: owners send only the spaces and get the house price; admins may send their own pay and charge.
 def:=pg_get_functiondef('public.bloom_room_visit_action(uuid,text,jsonb,integer,text)'::regprocedure);
 changed:=replace(def,$n$ if not private.visit_access(j.id,true) then raise exception 'FORBIDDEN';end if;$n$,
  $r$ if not private.visit_access(j.id,true) then raise exception 'FORBIDDEN';end if;
 if j.cleaning_management='bloom' and jsonb_typeof(p_data)='object' then
  if p_data ? 'payCents' or p_data ? 'hostChargeCents' then
   if u.role<>'admin' then raise exception 'FORBIDDEN';end if;
  else
   select jsonb_build_object('payCents',c.pool_cents,'hostChargeCents',c.host_cents)||p_data into p_data from public.house_common_pricing c where c.house_id=j.house_id;
   if p_data is null then raise exception 'VALIDATION_ERROR';end if;
  end if;
 end if;$r$);
 if changed=def then raise exception 'general cleaning access check not found';end if;
 execute changed;

 -- "General cleaning" is now "Common-space cleaning" wherever the database writes it.
 for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','private') and (p.prosrc like '%general cleaning of the shared areas%' or p.prosrc like '%'' General cleaning''%') loop
  def:=pg_get_functiondef(f);
  changed:=replace(replace(def,'is now a general cleaning of the shared areas.','is now a common-space cleaning.'),''' General cleaning''',''' Common-space cleaning''');
  if changed<>def then execute changed;end if;
 end loop;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and (p.prosrc like '%general cleaning of the shared areas%' or p.prosrc like '%'' General cleaning''%')) then raise exception 'general cleaning copy remains';end if;
end$$;
revoke all on function public.bloom_room_visit_action(uuid,text,jsonb,integer,text) from public,anon,service_role;
grant execute on function public.bloom_room_visit_action(uuid,text,jsonb,integer,text) to authenticated;
commit;
