begin;

-- Calendar, visit and job-action responses all embed the same job record.
alter function private.job_dto(uuid) rename to job_dto_before_owner_privacy;
create function private.job_dto(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r jsonb := private.job_dto_before_owner_privacy(p_job);
begin
 if r->>'management'='bloom' and (private.actor()).role='owner' then
  return r - array['soloRateCents','sharedRateCents','myAgreedPayCents','myCompletedPayCents'];
 end if;
 return r;
end $$;

alter function private.manual_preview(uuid,jsonb) rename to manual_preview_before_owner_privacy;
create function private.manual_preview(p_property uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r jsonb := private.manual_preview_before_owner_privacy(p_property,p_data);
begin
 if (private.actor()).role='owner' then return r #- '{defaults,soloRateCents}';end if;
 return r;
end $$;

alter function public.bloom_room_visit(uuid) rename to bloom_room_visit_before_owner_privacy;
create function public.bloom_room_visit(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r jsonb := public.bloom_room_visit_before_owner_privacy(p_job);
begin
 if r#>>'{job,management}'='bloom' and (private.actor()).role='owner' then
  r:=r #- '{commonPricing,poolCents}';
  r:=jsonb_set(r,'{proposals}',(select coalesce(jsonb_agg(item - 'oldPoolCents' - 'newPoolCents' order by pos),'[]')
   from jsonb_array_elements(r->'proposals') with ordinality as a(item,pos)));
 end if;
 return r;
end $$;

-- Hosts can still edit their charges without receiving or resubmitting the pool.
create function private.saved_room_pool(p_property uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('firstPoolCents',v.first_pool_cents,'additionalPoolCents',v.additional_pool_cents)
 from public.properties p join public.house_visit_pricing v on v.house_id=coalesce(p.house_id,p.former_house_id)
 where p.id=p_property and private.people_access(p.id,(private.actor()).id)
$$;
revoke all on function private.saved_room_pool(uuid) from public,anon,authenticated,service_role;

alter function public.bloom_house_pricing(uuid,jsonb,integer,text) rename to bloom_house_pricing_before_owner_privacy;
create function public.bloom_house_pricing(p_property uuid,p_rules jsonb default null,p_revision integer default null,p_key text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
 if (private.actor()).role='owner' then
  if p_rules is not null then
   p_rules:=p_rules || private.saved_room_pool(p_property);
   if p_rules is null then raise exception 'NOT_FOUND';end if;
  end if;
  r:=public.bloom_house_pricing_before_owner_privacy(p_property,p_rules,p_revision,p_key);
  return r - 'firstPoolCents' - 'additionalPoolCents';
 end if;
 return public.bloom_house_pricing_before_owner_privacy(p_property,p_rules,p_revision,p_key);
end $$;

alter function public.bloom_room_setup(uuid,text,jsonb,text) rename to bloom_room_setup_before_owner_privacy;
create function public.bloom_room_setup(p_property uuid,p_action text default 'read',p_data jsonb default null,p_key text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; owner_view boolean := (private.actor()).role='owner';
begin
 if owner_view and p_action='pricing' then
  p_data:=p_data || coalesce(private.saved_room_pool(p_property),'{}'::jsonb);
 end if;
 r:=public.bloom_room_setup_before_owner_privacy(p_property,p_action,p_data,p_key);
 if owner_view then
  return r #- '{pricing,firstPoolCents}' #- '{pricing,additionalPoolCents}';
 end if;
 return r;
end $$;

alter function public.bloom_rental_model(uuid,text,jsonb,text) rename to bloom_rental_model_before_owner_privacy;
create function public.bloom_rental_model(p_property uuid,p_action text default 'read',p_data jsonb default null,p_key text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; owner_view boolean := (private.actor()).role='owner';
begin
 if owner_view and p_action='split' and jsonb_typeof(p_data->'pricing')='object' then
  p_data:=jsonb_set(p_data,'{pricing}',(p_data->'pricing') || coalesce(private.saved_room_pool(p_property),'{}'::jsonb));
 end if;
 r:=public.bloom_rental_model_before_owner_privacy(p_property,p_action,p_data,p_key);
 if owner_view then
  if r#>>'{splitDefaults,pricing,additionalPoolCents}' is not null then
   r:=jsonb_set(r,'{splitDefaults,poolConfigured}','true');
  end if;
  return r #- '{house,pricing,firstPoolCents}' #- '{house,pricing,additionalPoolCents}'
           #- '{splitDefaults,pricing,firstPoolCents}' #- '{splitDefaults,pricing,additionalPoolCents}';
 end if;
 return r;
end $$;

revoke all on function private.job_dto(uuid),private.manual_preview(uuid,jsonb),
 public.bloom_room_visit_before_owner_privacy(uuid),public.bloom_house_pricing_before_owner_privacy(uuid,jsonb,integer,text),
 public.bloom_room_setup_before_owner_privacy(uuid,text,jsonb,text),public.bloom_rental_model_before_owner_privacy(uuid,text,jsonb,text)
 from public,anon,authenticated,service_role;
revoke all on function public.bloom_room_visit(uuid),public.bloom_house_pricing(uuid,jsonb,integer,text),
 public.bloom_room_setup(uuid,text,jsonb,text),public.bloom_rental_model(uuid,text,jsonb,text) from public,anon,service_role;
grant execute on function public.bloom_room_visit(uuid),public.bloom_house_pricing(uuid,jsonb,integer,text),
 public.bloom_room_setup(uuid,text,jsonb,text),public.bloom_rental_model(uuid,text,jsonb,text) to authenticated;
commit;
