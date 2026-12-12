begin;
-- Maintenance can replace a subscription, never create or restore account consent.
create function public.bloom_push_refresh(p_device text,p_user uuid,p_session text,p_action text,p_hash text,
 p_endpoint_hash text,p_fingerprint text,p_subscription text) returns boolean
language plpgsql security definer set search_path='' as $$
declare d private.push_devices;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_device,0));
 select * into d from private.push_devices where id=p_device for update;
 if not found or not d.verified then return false;end if;
 perform 1 from private.push_device_accounts a join private.push_preferences p on p.user_id=a.user_id
 where a.device_id=p_device and a.user_id=p_user and a.enabled and p.push_enabled for share of a,p;
 if not found then return false;end if;
 if p_action='start' and d.transport='native' and d.native_fingerprint=p_fingerprint then return false;end if;
 perform public.bloom_push_enrollment(p_device,p_user,p_session,p_action,p_hash,p_endpoint_hash,p_fingerprint,p_subscription);
 return true;
end $$;
revoke all on function public.bloom_push_refresh(text,uuid,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.bloom_push_refresh(text,uuid,text,text,text,text,text,text) to service_role;
commit;
