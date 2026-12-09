begin;
-- Allow standalone common-area cleanings on any day, separate from a house's room turnover visit.
drop index if exists public.one_house_visit_day;
create unique index one_house_visit_day on public.jobs using btree (house_id, checkout_date)
  where (house_id is not null and general_since is null);

-- Include house grouping metadata and common-space pricing in Add-to-calendar options,
-- and scope Bloom cleaner payout rates strictly to admins so owners never receive cleaner pay.
create or replace function public.bloom_calendar_add_options()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u public.users; begin
  u := private.require_actor();
  if u.role not in ('owner','admin') then raise exception 'FORBIDDEN'; end if;
  return jsonb_build_object('properties', coalesce((select jsonb_agg(jsonb_build_object(
    'id', p.id, 'name', p.name, 'timezone', p.timezone,
    'houseId', p.house_id, 'houseName', h.name, 'houseAddress', coalesce(h.address, p.address),
    'commonPricing', case when p.house_id is not null then (
      select jsonb_build_object('hostCents', cp.host_cents, 'poolCents', case when u.role = 'admin' then cp.pool_cents else null end)
      from public.house_common_pricing cp where cp.house_id = p.house_id
    ) end,
    'defaultStartTime', to_char(p.cleaning_start_time, 'HH24:MI'),
    'defaultEndTime', to_char(p.cleaning_end_time, 'HH24:MI'),
    'management', p.cleaning_management,
    'bloomApproved', p.bloom_approved,
    'bloomAvailable', c.cleaning_coverage = 'available',
    'bloomRequestStatus', p.bloom_request_status,
    'payerName', case when p.cleaning_management = 'bloom' then 'Bloom' else coalesce(payer.display_name, 'Property owner') end,
    'privatePayerName', payer.display_name,
    'canEditPrivateCompensation', not p.is_bloom_owned and payer.id is not null,
    'canAssignBloom', u.role = 'admin',
    'bloomCleaners', case when u.role = 'admin' then coalesce((
      select jsonb_agg(jsonb_build_object('id', cu.id, 'name', cu.display_name) order by cu.display_name, cu.id)
      from public.users cu
      where cu.role = 'cleaner' and cu.approved_city_id = p.city_id
        and cu.bloom_network_enabled and cu.bloom_pool_approved and cu.onboarding_completed_at is not null
    ), '[]'::jsonb) else '[]'::jsonb end,
    'capacity', p.private_capacity,
    'totalCents', p.private_total_cents,
    'soloRateCents', case when u.role = 'admin' then p.solo_rate_cents else null end,
    'sharedRateCents', case when u.role = 'admin' then p.solo_rate_cents / 2 else null end,
    'teamMembers', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.cleaner_id, 'name', cu.display_name, 'defaultAssigned', m.default_assigned, 'individualAmountCents', m.individual_amount_cents) order by cu.display_name, m.cleaner_id)
      from private.property_cleaner_members m
      join public.users cu on cu.id = m.cleaner_id
      where m.property_id = p.id and m.active and cu.role = 'cleaner' and cu.onboarding_completed_at is not null
    ), '[]'::jsonb)
  ) order by p.name, p.id)
  from public.properties p
  join public.cities c on c.id = p.city_id
  left join public.houses h on h.id = p.house_id
  left join public.users payer on payer.id = coalesce(p.private_payer_id, (select owner_id from public.property_owners where property_id = p.id order by owner_id limit 1))
  where private.calendar_add_access(p.id) and p.active and p.deleted_at is null and p.archived_at is null), '[]'::jsonb));
end $$;

-- Support standalone common-area cleanings (cleaningScope = 'common_area') for houses and whole units.
create or replace function public.bloom_calendar_add(p_input jsonb, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare hid uuid; common_area boolean; eff jsonb; r jsonb; jid uuid; cp public.house_common_pricing;
begin
  select house_id into hid from public.properties where id = (p_input->>'propertyId')::uuid;
  common_area := p_input->>'kind' = 'cleaning' and p_input->>'cleaningScope' = 'common_area';
  if hid is not null then
    perform pg_advisory_xact_lock(hashtextextended('house-visit:' || hid, 0));
    if p_input->>'action' = 'move' then raise exception 'REVIEW_REQUIRED'; end if;
    if not common_area and jsonb_array_length(coalesce(p_input->'cleaners', '[]')) > 0
      and exists(select 1 from public.jobs where house_id = hid and checkout_date = (p_input->>'date')::date and general_since is null) then
      raise exception 'REVIEW_REQUIRED';
    end if;
  end if;
  eff := case when common_area then p_input || jsonb_build_object('additionalAcknowledged', true, 'inStayAcknowledged', true) else p_input end;
  r := public.bloom_calendar_add_before_visits(eff, p_key);
  if common_area and r->>'status' in ('created', 'requested') and r->>'cleaningId' is not null then
    jid := (r->>'cleaningId')::uuid;
    if hid is not null then
      select * into cp from public.house_common_pricing where house_id = hid;
      update public.jobs set
        house_id = hid,
        general_since = clock_timestamp(),
        review_required = false,
        setup_required = false,
        scope_revision = scope_revision + 1,
        solo_rate_cents_snapshot = case when cleaning_management = 'bloom' and cp.pool_cents is not null then cp.pool_cents else solo_rate_cents_snapshot end,
        host_charge_cents_snapshot = case when cleaning_management = 'bloom' and cp.host_cents is not null then cp.host_cents else host_charge_cents_snapshot end,
        updated_at = clock_timestamp()
      where id = jid;
      update public.jobs set cleaning_config = private.visit_general_config(jid) where id = jid;
    else
      update public.jobs set
        general_since = clock_timestamp(),
        review_required = false,
        updated_at = clock_timestamp()
      where id = jid;
    end if;
  end if;
  return r;
end $$;

revoke all on function public.bloom_calendar_add_options(), public.bloom_calendar_add(jsonb, text) from public, anon, service_role;
grant execute on function public.bloom_calendar_add_options(), public.bloom_calendar_add(jsonb, text) to authenticated;
commit;
