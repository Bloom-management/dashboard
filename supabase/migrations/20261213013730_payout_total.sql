begin;
-- Convert the requested total after the cleaner lock and receipt lookup. Keep the
-- original request as the retry identity and append only the difference to the ledger.
do $migration$
declare
 definition text := pg_get_functiondef('private.payout_action(uuid,uuid,text,jsonb,text)'::regprocedure);
 marker text := 'elsif p_action = ''adjustment'' then';
begin
 if strpos(definition,marker)=0 then raise exception 'Missing payout adjustment branch';end if;
 execute replace(definition,marker,marker || $body$
    if p_data ? 'totalCents' then
      if p_data ? 'amountCents' or jsonb_typeof(p_data->'totalCents') is distinct from 'number'
         or p_data->>'totalCents' !~ '^[0-9]+$' then raise exception 'VALIDATION_ERROR';end if;
      select * into balance from private.payout_balances
       where id=(p_data->>'cleaningId')::uuid and cleaner_id=p_cleaner and payer_owner_id is not distinct from p_payer;
      if not found then raise exception 'NOT_FOUND';end if;
      if balance.completed_pay_cents is null then raise exception 'REVIEW_REQUIRED';end if;
      total := (p_data->>'totalCents')::bigint;
      p_data := (p_data - 'totalCents') || jsonb_build_object('amountCents',total-balance.completed_pay_cents-balance.adjustment_cents);
    end if;
$body$);
end $migration$;
commit;
