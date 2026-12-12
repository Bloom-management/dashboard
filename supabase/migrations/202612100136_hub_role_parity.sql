begin;
-- Allow admins using Cleaner Hub to toggle Bloom opportunities just like cleaners.
create or replace function public.bloom_cleaner_network(p_enabled boolean, p_city uuid DEFAULT NULL::uuid, p_key text DEFAULT NULL::text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u public.users; r jsonb; input jsonb := jsonb_build_object('enabled', p_enabled, 'city', p_city); begin
  u := private.require_actor();
  if u.role not in ('cleaner', 'admin') then raise exception 'FORBIDDEN'; end if;
  select * into u from public.users where id = u.id for update;
  if p_key is not null then
    r := private.receipt('cleaner_network', p_key, input);
    if r is not null then return r; end if;
  end if;
  if p_enabled is null then raise exception 'VALIDATION_ERROR'; end if;
  if p_enabled and u.role = 'cleaner' then
    if u.initial_city_selected_at is null then
      if p_city is null or not exists(select 1 from public.cities where id = p_city and active) then raise exception 'VALIDATION_ERROR'; end if;
      update public.users set approved_city_id = p_city, initial_city_selected_at = now() where id = u.id;
    elsif p_city is not null and p_city is distinct from u.approved_city_id then
      raise exception 'CONFLICT';
    elsif not exists(select 1 from public.cities where id = u.approved_city_id and active) then
      raise exception 'CITY_MISMATCH';
    end if;
  elsif p_enabled and u.role = 'admin' and p_city is not null then
    if not exists(select 1 from public.cities where id = p_city and active) then raise exception 'VALIDATION_ERROR'; end if;
    update public.users set approved_city_id = p_city, initial_city_selected_at = coalesce(initial_city_selected_at, now()) where id = u.id;
  end if;
  update public.users set bloom_network_enabled = p_enabled where id = u.id;
  if p_key is not null then return private.save_receipt('cleaner_network', p_key, input, public.bloom_me()); end if;
  return public.bloom_me();
end $$;

-- Allow admins using Owner Hub to walk through and submit the owner listing creation wizard
-- without violating public.property_owners's owner-only trigger.
create or replace function public.bloom_owner_listing_create(p_input jsonb, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u public.users; r jsonb; pid uuid; v text; n numeric; listing jsonb; begin
  u := private.require_actor();
  if u.role not in ('owner', 'admin') then raise exception 'FORBIDDEN'; end if;
  r := private.receipt('owner_listing_create', p_key, p_input);
  if r is not null then return r; end if;
  perform 1 from public.users where id = u.id and role in ('owner', 'admin') for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  if p_input is null or jsonb_typeof(p_input) <> 'object'
     or exists(select 1 from jsonb_object_keys(p_input) k where k not in ('name', 'address', 'cityId', 'timezone', 'bedroomCount', 'bathroomCount')) then
    raise exception 'VALIDATION_ERROR';
  end if;
  if jsonb_typeof(p_input->'name') is distinct from 'string' or length(trim(p_input->>'name')) not between 1 and 200
     or jsonb_typeof(p_input->'address') is distinct from 'string' or length(trim(p_input->>'address')) not between 1 and 500
     or jsonb_typeof(p_input->'timezone') is distinct from 'string' or not exists(select 1 from pg_timezone_names where name = p_input->>'timezone')
     or jsonb_typeof(p_input->'cityId') is distinct from 'string' then
    raise exception 'VALIDATION_ERROR';
  end if;
  foreach v in array array['bedroomCount', 'bathroomCount'] loop
    if jsonb_typeof(p_input->v) is distinct from 'number' then raise exception 'VALIDATION_ERROR'; end if;
    n := (p_input->>v)::numeric;
    if n <> trunc(n) or n not between 0 and 20 then raise exception 'VALIDATION_ERROR'; end if;
  end loop;
  perform 1 from public.cities where id = (p_input->>'cityId')::uuid for share;
  if not found then raise exception 'VALIDATION_ERROR'; end if;
  insert into public.properties(city_id, name, address, timezone, is_bloom_owned, owner_created, bedroom_count, bathroom_count, private_payer_id)
  values (
    (p_input->>'cityId')::uuid, trim(p_input->>'name'), trim(p_input->>'address'), p_input->>'timezone',
    u.role = 'admin', u.role = 'owner',
    ((p_input->>'bedroomCount')::numeric)::integer, ((p_input->>'bathroomCount')::numeric)::integer,
    case when u.role = 'owner' then u.id else null end
  ) returning id into pid;
  if u.role = 'owner' then
    insert into public.property_owners(property_id, owner_id) values (pid, u.id);
  end if;
  listing := jsonb_build_object(
    'id', pid, 'name', trim(p_input->>'name'), 'timezone', p_input->>'timezone', 'active', true, 'setupRequired', true,
    'bedroomCount', ((p_input->>'bedroomCount')::numeric)::integer,
    'bathroomCount', ((p_input->>'bathroomCount')::numeric)::integer,
    'supplies', '[]'::jsonb, 'sources', '[]'::jsonb, 'nightlyGuestRateCents', null, 'hostPayoutCents', null, 'currency', 'USD'
  );
  return private.save_receipt('owner_listing_create', p_key, p_input, jsonb_build_object('listing', listing));
end $$;

revoke all on function public.bloom_cleaner_network(boolean, uuid, text), public.bloom_owner_listing_create(jsonb, text) from public, anon, service_role;
grant execute on function public.bloom_cleaner_network(boolean, uuid, text), public.bloom_owner_listing_create(jsonb, text) to authenticated;
commit;
