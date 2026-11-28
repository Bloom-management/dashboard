begin;
-- General cleanings only cover shared spaces, so their names drop the "Shared" prefix ("Shared living_room" → "Living room").
create function private.general_space_name(p_label text) returns text language sql immutable set search_path='' as $$
 select upper(left(n,1))||substr(n,2) from (select btrim(replace(regexp_replace(p_label,'^\s*shared\s+','','i'),'_',' ')) n) s
$$;

create or replace function private.general_space_options(p_house uuid) returns table(id uuid,label text,kind text) language sql stable security definer set search_path='' as $$
 select sp.id,private.general_space_name(sp.label),sp.kind from public.house_spaces sp
 where sp.house_id=p_house and sp.property_id is null and sp.kind in ('bathroom','kitchen','living_room')
 order by sp.kind,sp.label,sp.id
$$;

create or replace function private.visit_general_config(p_job uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('version',j.scope_revision,'supplies','[]'::jsonb,'rooms',coalesce(jsonb_agg(jsonb_build_object('id',sp.id,'label',private.general_space_name(sp.label),'type',case sp.kind when 'bathroom' then 'bathrooms' else sp.kind end,'requiredPhoto',true) order by sp.kind,sp.id) filter(where sp.id is not null),'[]'))
 from public.jobs j left join public.house_spaces sp on sp.house_id=j.house_id and sp.property_id is null and sp.kind in ('bathroom','kitchen','living_room')
  and (j.general_spaces is null or sp.id=any(j.general_spaces))
 where j.id=p_job group by j.scope_revision
$$;

revoke all on function private.general_space_name(text),private.general_space_options(uuid),private.visit_general_config(uuid) from public,anon,authenticated,service_role;
commit;
