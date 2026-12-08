begin;
-- ACH-ready payout & owner billing schema.
-- Keeps existing manual external-payment ledger intact while adding:
--  1. Rail and settlement lifecycle metadata on cleaner payout records (manual vs ACH).
--  2. Cleaner payout accounts (bank / Stripe Connect readiness).
--  3. Owner billing payment methods (ACH direct debit / autopay readiness).
--  4. Owner billing ledger (Bloom charges and payments collected from owners).

alter table private.payout_preferences drop constraint if exists payout_preferences_method_check;
alter table private.payout_preferences add constraint payout_preferences_method_check
  check(method in ('ACH','Zelle','Cash App','Venmo','PayPal','Cash','Bank transfer','Other'));

alter table private.owner_payout_preferences drop constraint if exists owner_payout_preferences_method_check;
alter table private.owner_payout_preferences add constraint owner_payout_preferences_method_check
  check(method in ('ACH','Zelle','Cash App','Venmo','PayPal','Cash','Bank transfer','Other'));

alter table private.payout_payments drop constraint if exists payout_payments_method_check;
alter table private.payout_payments add constraint payout_payments_method_check
  check(method in ('ACH','Zelle','Cash App','Venmo','PayPal','Cash','Bank transfer','Other'));

-- Existing rows were external manual payments; they default to manual / settled.
alter table private.payout_payments
  add column if not exists rail text not null default 'manual' check(rail in ('manual','ach')),
  add column if not exists settlement_status text not null default 'settled' check(settlement_status in ('pending','processing','settled','failed','returned')),
  add column if not exists provider text not null default 'none' check(provider in ('none','stripe')),
  add column if not exists provider_transfer_id text,
  add column if not exists estimated_arrival_date date,
  add column if not exists failure_code text,
  add column if not exists failure_message text check(failure_message is null or length(failure_message) <= 500);

create index if not exists payout_payments_settlement_idx on private.payout_payments(rail, settlement_status);

create table if not exists private.cleaner_payout_accounts (
  cleaner_id uuid primary key references public.users,
  provider text not null default 'stripe' check(provider in ('stripe')),
  provider_account_id text,
  onboarding_status text not null default 'not_connected' check(onboarding_status in ('not_connected','onboarding','verified','restricted')),
  payouts_enabled boolean not null default false,
  bank_name text check(bank_name is null or length(bank_name) <= 120),
  bank_last4 text check(bank_last4 is null or bank_last4 ~ '^[0-9]{4}$'),
  updated_at timestamptz not null default now()
);

create table if not exists private.owner_billing_methods (
  owner_id uuid primary key references public.users,
  provider text not null default 'stripe' check(provider in ('stripe')),
  provider_customer_id text,
  provider_payment_method_id text,
  mandate_status text not null default 'not_connected' check(mandate_status in ('not_connected','pending','active','revoked')),
  autopay_enabled boolean not null default false,
  bank_name text check(bank_name is null or length(bank_name) <= 120),
  bank_last4 text check(bank_last4 is null or bank_last4 ~ '^[0-9]{4}$'),
  updated_at timestamptz not null default now()
);

create table if not exists private.owner_billing_charges (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users,
  property_id uuid references public.properties,
  job_id uuid references public.jobs,
  kind text not null check(kind in ('cleaning','cohosting','adjustment')),
  description text not null check(length(trim(description)) between 1 and 500),
  service_date date not null,
  amount_cents integer not null check(amount_cents <> 0 and abs(amount_cents::bigint) <= 100000000),
  entered_by uuid not null references public.users,
  created_at timestamptz not null default now()
);

create table if not exists private.owner_billing_payments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users,
  amount_cents integer not null check(amount_cents between 1 and 100000000),
  rail text not null default 'manual' check(rail in ('manual','ach')),
  method text not null check(method in ('ACH','Zelle','Cash App','Venmo','PayPal','Cash','Bank transfer','Other')),
  settlement_status text not null default 'settled' check(settlement_status in ('pending','processing','settled','failed','returned')),
  provider text not null default 'none' check(provider in ('none','stripe')),
  provider_payment_id text,
  payment_date date not null,
  estimated_arrival_date date,
  note text check(note is null or length(note) <= 1000),
  failure_code text,
  failure_message text check(failure_message is null or length(failure_message) <= 500),
  entered_by uuid not null references public.users,
  created_at timestamptz not null default now()
);

create table if not exists private.owner_billing_allocations (
  payment_id uuid not null references private.owner_billing_payments,
  charge_id uuid not null references private.owner_billing_charges,
  amount_cents integer not null check(amount_cents between 1 and 100000000),
  primary key(payment_id, charge_id)
);

create table if not exists private.owner_billing_voids (
  payment_id uuid primary key references private.owner_billing_payments,
  reason text not null check(length(trim(reason)) between 1 and 1000),
  entered_by uuid not null references public.users,
  created_at timestamptz not null default now()
);

create index if not exists owner_billing_charges_owner_idx on private.owner_billing_charges(owner_id, service_date desc);
create index if not exists owner_billing_payments_owner_idx on private.owner_billing_payments(owner_id, payment_date desc);
create index if not exists owner_billing_allocations_charge_idx on private.owner_billing_allocations(charge_id);

do $$ declare t text; begin
  foreach t in array array['cleaner_payout_accounts','owner_billing_methods','owner_billing_charges','owner_billing_payments','owner_billing_allocations','owner_billing_voids'] loop
    execute format('alter table private.%I enable row level security', t);
    execute format('revoke all on private.%I from public,anon,authenticated,service_role', t);
  end loop;
  foreach t in array array['owner_billing_charges','owner_billing_payments','owner_billing_allocations','owner_billing_voids'] loop
    execute format('drop trigger if exists immutable on private.%I', t);
    execute format('create trigger immutable before update or delete on private.%I for each row execute function private.immutable()', t);
  end loop;
end $$;

create or replace function private.payout_account_json(p_cleaner uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(
    (select jsonb_build_object(
      'status', a.onboarding_status,
      'payoutsEnabled', a.payouts_enabled,
      'bankName', a.bank_name,
      'bankLast4', a.bank_last4
    ) from private.cleaner_payout_accounts a where a.cleaner_id = p_cleaner),
    jsonb_build_object('status','not_connected','payoutsEnabled',false,'bankName',null,'bankLast4',null)
  );
$$;

create or replace function private.payout_detail(p_cleaner uuid, p_payer uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r jsonb; begin
  select jsonb_build_object(
    'id', u.id,
    'name', coalesce(nullif(u.display_name,''),'Unnamed cleaner'),
    'preferredMethod', case when p_payer is null then pref.method else (select method from private.owner_payout_preferences op where op.payer_owner_id=p_payer and op.cleaner_id=u.id) end,
    'totalDueCents', coalesce((select sum(remaining_cents) from private.payout_balances where cleaner_id=u.id and payer_owner_id is not distinct from p_payer),0),
    'paidToDateCents', coalesce((select sum(pp.amount_cents) from private.payout_payments pp where pp.cleaner_id=u.id and pp.payer_owner_id is not distinct from p_payer and not exists(select 1 from private.payout_voids v where v.payment_id=pp.id)),0),
    'reviewCount', (select count(*) from private.payout_balances where cleaner_id=u.id and payer_owner_id is not distinct from p_payer and completed_pay_cents is null),
    'payoutAccount', private.payout_account_json(u.id)
  ) into r
  from public.users u
  left join private.payout_preferences pref on pref.cleaner_id=u.id
  where u.id=p_cleaner;

  return r || jsonb_build_object(
    'cleanings', coalesce((select jsonb_agg(jsonb_build_object(
      'id', b.id, 'jobId', b.job_id, 'propertyName', b.property_name, 'cleaningDate', b.checkout_date,
      'participation', b.participation, 'originalEarningsCents', b.completed_pay_cents,
      'adjustmentCents', b.adjustment_cents, 'paidCents', b.paid_cents, 'remainingCents', b.remaining_cents,
      'status', case when b.completed_pay_cents is null then 'review' when b.remaining_cents=0 then 'paid' when b.paid_cents>0 then 'partial' else 'unpaid' end,
      'reviewReason', case when b.completed_pay_cents is null then 'Completed cleaning has no saved participant earnings. Review required; no amount has been inferred.' end,
      'comments', b.comments,
      'adjustments', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'amountCents',a.amount_cents,'reason',a.reason,'enteredBy',u.display_name,'createdAt',a.created_at) order by a.created_at,a.id) from private.payout_adjustments a join public.users u on u.id=a.entered_by where a.assignment_id=b.id),'[]'::jsonb)
    ) order by b.checkout_date desc, b.id) from private.payout_balances b where b.cleaner_id=p_cleaner and b.payer_owner_id is not distinct from p_payer),'[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'amountCents', p.amount_cents, 'method', p.method, 'rail', p.rail,
      'settlementStatus', p.settlement_status, 'estimatedArrivalDate', p.estimated_arrival_date,
      'failureMessage', p.failure_message, 'paymentDate', p.payment_date, 'note', p.note,
      'enteredBy', u.display_name, 'createdAt', p.created_at,
      'voidedAt', v.created_at, 'voidedBy', vu.display_name, 'voidReason', v.reason,
      'allocations', (select jsonb_agg(jsonb_build_object('cleaningId',a.assignment_id,'amountCents',a.amount_cents,'propertyName',b.property_name,'cleaningDate',b.checkout_date) order by b.checkout_date,b.id) from private.payout_allocations a join private.payout_balances b on b.id=a.assignment_id where a.payment_id=p.id)
    ) order by p.payment_date desc, p.created_at desc, p.id)
    from private.payout_payments p
    join public.users u on u.id=p.entered_by
    left join private.payout_voids v on v.payment_id=p.id
    left join public.users vu on vu.id=v.entered_by
    where p.cleaner_id=p_cleaner and p.payer_owner_id is not distinct from p_payer),'[]'::jsonb)
  );
end $$;

create or replace function private.payout_summary(p_payer uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  return jsonb_build_object(
    'people', coalesce((select jsonb_agg(jsonb_build_object(
      'id', u.id,
      'name', coalesce(nullif(u.display_name,''),'Unnamed cleaner'),
      'preferredMethod', case when p_payer is null then pref.method else (select method from private.owner_payout_preferences op where op.payer_owner_id=p_payer and op.cleaner_id=u.id) end,
      'totalDueCents', coalesce(b.cents,0),
      'paidToDateCents', coalesce(paid.cents,0),
      'reviewCount', coalesce(b.reviews,0),
      'payoutAccount', private.payout_account_json(u.id)
    ) order by lower(u.display_name), u.id)
    from public.users u
    left join private.payout_preferences pref on pref.cleaner_id=u.id
    left join lateral (
      select sum(remaining_cents) cents, count(*) filter(where completed_pay_cents is null) reviews
      from private.payout_balances
      where cleaner_id=u.id and payer_owner_id is not distinct from p_payer
    ) b on true
    left join lateral (
      select sum(pp.amount_cents) cents
      from private.payout_payments pp
      where pp.cleaner_id=u.id and pp.payer_owner_id is not distinct from p_payer
        and not exists(select 1 from private.payout_voids v where v.payment_id=pp.id)
    ) paid on true
    where (p_payer is null and u.role='cleaner')
      or exists(select 1 from private.payout_balances where cleaner_id=u.id and payer_owner_id is not distinct from p_payer)),'[]'::jsonb),
    'totalOutstandingCents', coalesce((select sum(remaining_cents) from private.payout_balances where payer_owner_id is not distinct from p_payer),0),
    'paidToDateCents', coalesce((select sum(pp.amount_cents) from private.payout_payments pp where pp.payer_owner_id is not distinct from p_payer and not exists(select 1 from private.payout_voids v where v.payment_id=pp.id)),0),
    'reviewCount', (select count(*) from private.payout_balances where payer_owner_id is not distinct from p_payer and completed_pay_cents is null)
      + (select count(*) from public.jobs j where j.payer_owner_id is not distinct from p_payer and status='completed' and not exists(select 1 from public.assignments a where a.job_id=j.id and a.ended_at is null)),
    'unassignedReviewCount', (select count(*) from public.jobs j where j.payer_owner_id is not distinct from p_payer and status='completed' and not exists(select 1 from public.assignments a where a.job_id=j.id and a.ended_at is null)),
    'achEnabled', false
  );
end $$;

create or replace function private.payout_action(p_payer uuid, p_cleaner uuid, p_action text, p_data jsonb, p_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor public.users; r jsonb; input jsonb := jsonb_build_object('cleaner',p_cleaner,'action',p_action,'data',p_data); v jsonb; balance private.payout_balances; payment private.payout_payments; new_id uuid; amount integer; total bigint; method text; paid_on date;
begin
  actor := private.require_actor();
  if (p_payer is null and actor.role <> 'admin') or (p_payer is not null and (actor.id <> p_payer or actor.role not in ('owner','admin'))) then raise exception 'FORBIDDEN'; end if;
  if p_payer is not null and not exists(select 1 from private.payout_balances where cleaner_id=p_cleaner and payer_owner_id=p_payer) then raise exception 'NOT_FOUND'; end if;
  perform 1 from public.users where id=p_cleaner for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  r := private.receipt(case when p_payer is null then 'admin_payout' else 'owner_payout' end, p_key, input);
  if r is not null then return r; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'VALIDATION_ERROR'; end if;
  if p_action = 'payment' then
    if exists(select 1 from jsonb_object_keys(p_data) k where k not in ('amountCents','method','paymentDate','note','allocations')) then raise exception 'VALIDATION_ERROR'; end if;
    if jsonb_typeof(p_data->'amountCents') is distinct from 'number' or (p_data->>'amountCents') !~ '^[0-9]+$' then raise exception 'VALIDATION_ERROR'; end if;
    amount := (p_data->>'amountCents')::integer; method := p_data->>'method';
    if amount not between 1 and 100000000 or method is null or method not in ('ACH','Zelle','Cash App','Venmo','PayPal','Cash','Bank transfer','Other') or coalesce(p_data->>'paymentDate','') !~ '^\d{4}-\d{2}-\d{2}$' or (p_data ? 'note' and jsonb_typeof(p_data->'note') not in ('string','null')) or length(coalesce(p_data->>'note','')) > 1000 then raise exception 'VALIDATION_ERROR'; end if;
    paid_on := (p_data->>'paymentDate')::date; if paid_on > current_date then raise exception 'VALIDATION_ERROR'; end if;
    if jsonb_typeof(p_data->'allocations') is distinct from 'array' or jsonb_array_length(p_data->'allocations') not between 1 and 100 then raise exception 'VALIDATION_ERROR'; end if;
    if exists(select 1 from jsonb_array_elements(p_data->'allocations') x group by x->>'cleaningId' having count(*) > 1) then raise exception 'VALIDATION_ERROR'; end if;
    total := 0;
    for v in select value from jsonb_array_elements(p_data->'allocations') loop
      if jsonb_typeof(v) <> 'object' or exists(select 1 from jsonb_object_keys(v) k where k not in ('cleaningId','amountCents')) or jsonb_typeof(v->'amountCents') is distinct from 'number' or (v->>'amountCents') !~ '^[0-9]+$' or (v->>'amountCents')::bigint not between 1 and 100000000 then raise exception 'VALIDATION_ERROR'; end if;
      select * into balance from private.payout_balances where id=(v->>'cleaningId')::uuid and cleaner_id=p_cleaner and payer_owner_id is not distinct from p_payer;
      if not found then raise exception 'NOT_FOUND'; end if;
      if balance.completed_pay_cents is null then raise exception 'REVIEW_REQUIRED'; end if;
      if (v->>'amountCents')::bigint > balance.remaining_cents then raise exception 'CONFLICT'; end if;
      total := total + (v->>'amountCents')::bigint;
    end loop;
    if total <> amount then raise exception 'VALIDATION_ERROR'; end if;
    insert into private.payout_payments(payer_owner_id,cleaner_id,amount_cents,method,rail,settlement_status,payment_date,note,entered_by)
      values(p_payer,p_cleaner,amount,method,'manual','settled',paid_on,nullif(trim(p_data->>'note'),''),actor.id) returning id into new_id;
    insert into private.payout_allocations(payment_id,assignment_id,amount_cents)
      select new_id,(x->>'cleaningId')::uuid,(x->>'amountCents')::integer from jsonb_array_elements(p_data->'allocations') x;
  elsif p_action = 'adjustment' then
    if exists(select 1 from jsonb_object_keys(p_data) k where k not in ('cleaningId','amountCents','reason')) or jsonb_typeof(p_data->'amountCents') is distinct from 'number' or (p_data->>'amountCents') !~ '^-?[0-9]+$' or jsonb_typeof(p_data->'reason') is distinct from 'string' or coalesce(length(trim(p_data->>'reason')),0) not between 1 and 1000 then raise exception 'VALIDATION_ERROR'; end if;
    amount := (p_data->>'amountCents')::integer; if amount = 0 or abs(amount::bigint) > 100000000 then raise exception 'VALIDATION_ERROR'; end if;
    select * into balance from private.payout_balances where id=(p_data->>'cleaningId')::uuid and cleaner_id=p_cleaner and payer_owner_id is not distinct from p_payer;
    if not found then raise exception 'NOT_FOUND'; end if;
    if balance.completed_pay_cents is null then raise exception 'REVIEW_REQUIRED'; end if;
    if balance.remaining_cents + amount < 0 then raise exception 'CONFLICT'; end if;
    insert into private.payout_adjustments(assignment_id,amount_cents,reason,entered_by) values(balance.id,amount,trim(p_data->>'reason'),actor.id) returning id into new_id;
  elsif p_action = 'void' then
    if exists(select 1 from jsonb_object_keys(p_data) k where k not in ('paymentId','reason')) or jsonb_typeof(p_data->'reason') is distinct from 'string' or coalesce(length(trim(p_data->>'reason')),0) not between 1 and 1000 then raise exception 'VALIDATION_ERROR'; end if;
    select * into payment from private.payout_payments where id=(p_data->>'paymentId')::uuid and cleaner_id=p_cleaner and payer_owner_id is not distinct from p_payer;
    if not found then raise exception 'NOT_FOUND'; end if;
    if exists(select 1 from private.payout_voids where payment_id=payment.id) then raise exception 'CONFLICT'; end if;
    insert into private.payout_voids(payment_id,reason,entered_by) values(payment.id,trim(p_data->>'reason'),actor.id); new_id := payment.id;
  elsif p_action = 'preference' then
    if exists(select 1 from jsonb_object_keys(p_data) k where k <> 'method') or not (p_data ? 'method') then raise exception 'VALIDATION_ERROR'; end if;
    method := p_data->>'method';
    if method is not null and method not in ('ACH','Zelle','Cash App','Venmo','PayPal','Cash','Bank transfer','Other') then raise exception 'VALIDATION_ERROR'; end if;
    if p_payer is null then
      insert into private.payout_preferences(cleaner_id,method,updated_by) values(p_cleaner,method,actor.id)
        on conflict(cleaner_id) do update set method=excluded.method,updated_by=excluded.updated_by,updated_at=clock_timestamp();
    else
      insert into private.owner_payout_preferences(payer_owner_id,cleaner_id,method,updated_by) values(p_payer,p_cleaner,method,actor.id)
        on conflict(payer_owner_id,cleaner_id) do update set method=excluded.method,updated_by=excluded.updated_by,updated_at=clock_timestamp();
    end if;
    new_id := p_cleaner;
  else raise exception 'VALIDATION_ERROR'; end if;
  return private.save_receipt(case when p_payer is null then 'admin_payout' else 'owner_payout' end, p_key, input, jsonb_build_object('id',new_id));
exception when numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then raise exception 'VALIDATION_ERROR';
end $$;

create or replace function public.bloom_owner_billing(p_owner uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.users; target uuid; begin
  actor := private.require_actor();
  if actor.role not in ('owner','admin') then raise exception 'FORBIDDEN'; end if;
  if actor.role = 'owner' then
    if p_owner is not null and p_owner <> actor.id then raise exception 'FORBIDDEN'; end if;
    target := actor.id;
  else
    target := p_owner;
  end if;

  if target is null then
    return jsonb_build_object(
      'achEnabled', false,
      'totalOutstandingCents', coalesce((
        select sum(c.amount_cents) - coalesce((select sum(a.amount_cents) from private.owner_billing_allocations a where not exists(select 1 from private.owner_billing_voids v where v.payment_id=a.payment_id)),0)
        from private.owner_billing_charges c
      ),0),
      'collectedToDateCents', coalesce((
        select sum(p.amount_cents) from private.owner_billing_payments p where not exists(select 1 from private.owner_billing_voids v where v.payment_id=p.id)
      ),0),
      'owners', coalesce((select jsonb_agg(jsonb_build_object(
        'id', u.id,
        'name', coalesce(nullif(u.display_name,''),'Owner'),
        'balanceDueCents', coalesce(ch.cents,0) - coalesce(al.cents,0),
        'paidToDateCents', coalesce(pm.cents,0),
        'billingMethod', coalesce((select jsonb_build_object('status',m.mandate_status,'autopayEnabled',m.autopay_enabled,'bankName',m.bank_name,'bankLast4',m.bank_last4) from private.owner_billing_methods m where m.owner_id=u.id),
          jsonb_build_object('status','not_connected','autopayEnabled',false,'bankName',null,'bankLast4',null))
      ) order by lower(u.display_name), u.id)
      from public.users u
      left join lateral (select sum(amount_cents)::bigint cents from private.owner_billing_charges where owner_id=u.id) ch on true
      left join lateral (select sum(a.amount_cents)::bigint cents from private.owner_billing_allocations a join private.owner_billing_charges c on c.id=a.charge_id where c.owner_id=u.id and not exists(select 1 from private.owner_billing_voids v where v.payment_id=a.payment_id)) al on true
      left join lateral (select sum(p.amount_cents)::bigint cents from private.owner_billing_payments p where p.owner_id=u.id and not exists(select 1 from private.owner_billing_voids v where v.payment_id=p.id)) pm on true
      where u.role = 'owner' or exists(select 1 from private.owner_billing_charges c where c.owner_id=u.id)),'[]'::jsonb)
    );
  end if;

  return jsonb_build_object(
    'achEnabled', false,
    'ownerId', target,
    'balanceDueCents', coalesce((select sum(amount_cents) from private.owner_billing_charges where owner_id=target),0)
      - coalesce((select sum(a.amount_cents) from private.owner_billing_allocations a join private.owner_billing_charges c on c.id=a.charge_id where c.owner_id=target and not exists(select 1 from private.owner_billing_voids v where v.payment_id=a.payment_id)),0),
    'paidToDateCents', coalesce((select sum(p.amount_cents) from private.owner_billing_payments p where p.owner_id=target and not exists(select 1 from private.owner_billing_voids v where v.payment_id=p.id)),0),
    'billingMethod', coalesce((select jsonb_build_object('status',m.mandate_status,'autopayEnabled',m.autopay_enabled,'bankName',m.bank_name,'bankLast4',m.bank_last4) from private.owner_billing_methods m where m.owner_id=target),
      jsonb_build_object('status','not_connected','autopayEnabled',false,'bankName',null,'bankLast4',null)),
    'charges', coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'kind', c.kind, 'description', c.description, 'serviceDate', c.service_date,
      'propertyName', p.name, 'amountCents', c.amount_cents,
      'paidCents', coalesce(al.cents,0),
      'remainingCents', c.amount_cents - coalesce(al.cents,0),
      'status', case when c.amount_cents - coalesce(al.cents,0) <= 0 then 'paid' when coalesce(al.cents,0) > 0 then 'partial' else 'unpaid' end,
      'createdAt', c.created_at
    ) order by c.service_date desc, c.id)
    from private.owner_billing_charges c
    left join public.properties p on p.id=c.property_id
    left join lateral (select sum(a.amount_cents)::bigint cents from private.owner_billing_allocations a where a.charge_id=c.id and not exists(select 1 from private.owner_billing_voids v where v.payment_id=a.payment_id)) al on true
    where c.owner_id=target),'[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'amountCents', p.amount_cents, 'method', p.method, 'rail', p.rail,
      'settlementStatus', p.settlement_status, 'paymentDate', p.payment_date,
      'estimatedArrivalDate', p.estimated_arrival_date, 'note', p.note,
      'failureMessage', p.failure_message, 'voidedAt', v.created_at, 'voidReason', v.reason,
      'createdAt', p.created_at
    ) order by p.payment_date desc, p.created_at desc, p.id)
    from private.owner_billing_payments p
    left join private.owner_billing_voids v on v.payment_id=p.id
    where p.owner_id=target),'[]'::jsonb)
  );
end $$;

revoke all on function private.payout_account_json(uuid) from public,anon,authenticated,service_role;
revoke all on function private.payout_detail(uuid,uuid), private.payout_summary(uuid), private.payout_action(uuid,uuid,text,jsonb,text) from public,anon,authenticated,service_role;
revoke all on function public.bloom_owner_billing(uuid) from public,anon,service_role;
grant execute on function public.bloom_owner_billing(uuid) to authenticated;
commit;
