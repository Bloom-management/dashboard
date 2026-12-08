begin;
-- Allow switching an open (non-cancelled, unstarted) room visit to a common-space cleaning even when
-- rooms are still scheduled for that checkout day. Existing turnover cleanup immediately below removes
-- same-day room turnovers from the visit and preserves any moved checkouts on their new day.
do $$declare def text;changed text;guard text;begin
 def:=pg_get_functiondef('public.bloom_room_visit_action(uuid,text,jsonb,integer,text)'::regprocedure);
 guard:=$g$ if exists(select 1 from private.room_turnovers where job_id=j.id and ((included and state<>'review') or (not included and state in ('pending','unresolved') and checkout_date=j.checkout_date))) then raise exception 'CONFLICT';end if;$g$;
 changed:=replace(def,guard,'');
 if changed=def then raise exception 'room turnover conflict guard not found';end if;
 execute changed;
end$$;
revoke all on function public.bloom_room_visit_action(uuid,text,jsonb,integer,text) from public,anon,service_role;
grant execute on function public.bloom_room_visit_action(uuid,text,jsonb,integer,text) to authenticated;
commit;
