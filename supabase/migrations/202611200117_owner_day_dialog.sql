begin;
-- Owners open the same day dialog and job dialog as admins and cleaners. Their calendar cleanings carry the
-- shared job record (cancelled ones included, for the collapsed Cancelled section), and owners get pins for
-- their own properties' cleanings on the day map.
create or replace function public.bloom_calendar_add_cleanings(p_from date,p_to date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u public.users;begin
 u:=private.require_actor();if u.role not in ('owner','admin') then raise exception 'FORBIDDEN';end if;
 if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to-p_from not between 0 and 2192 then raise exception 'VALIDATION_ERROR';end if;
 return coalesce((select jsonb_agg(private.calendar_add_cleaning(j)||jsonb_build_object('job',private.job_dto(j.id)) order by j.checkout_date,j.id)
  from public.jobs j where private.calendar_add_access(j.property_id) and j.checkout_date between p_from and p_to and (j.status<>'cancelled' or u.role='owner')),'[]'::jsonb);
end$$;

alter function public.bloom_day_pins(date) rename to bloom_day_pins_before_owner;
create function public.bloom_day_pins(p_date date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u public.users;begin
 u:=private.require_actor();
 if u.role<>'owner' then return public.bloom_day_pins_before_owner(p_date);end if;
 if p_date is null then raise exception 'VALIDATION_ERROR';end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('jobId',j.id,'latitude',coalesce(h.latitude,p.latitude),'longitude',coalesce(h.longitude,p.longitude))),'[]')
  from public.jobs j
  left join public.houses h on h.id=j.house_id and h.pin_confirmed_at is not null
  left join private.property_pins p on p.property_id=j.property_id and j.house_id is null
  where j.checkout_date=p_date and j.status<>'cancelled' and private.calendar_add_access(j.property_id) and coalesce(h.latitude,p.latitude) is not null);
end$$;
revoke all on function public.bloom_day_pins_before_owner(date) from public,anon,authenticated,service_role;
revoke all on function public.bloom_day_pins(date) from public,anon;
grant execute on function public.bloom_day_pins(date) to authenticated,service_role;
commit;
