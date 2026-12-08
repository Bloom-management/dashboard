'use client';
import {LocationDropdown} from './location-dropdown';
import { useCallback, useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import type { CleanerPayouts as PayoutData, PayoutPayment } from '../../contracts/payouts';
import { request } from './api';
import { formatDate, money } from './dates';
import { Empty, ErrorNotice, Loading, useResource } from './primitives';
import { SelectorPill } from './selector-pill';
import './cleaner-payouts.css';

function cleanerPaymentBadge(payment:PayoutPayment){
  if(payment.voidedAt)return <span className="cp-badge cp-review">Voided</span>;
  if(payment.rail==='ach'){
    if(payment.settlementStatus==='processing'||payment.settlementStatus==='pending')return <span className="cp-badge">ACH processing</span>;
    if(payment.settlementStatus==='failed'||payment.settlementStatus==='returned')return <span className="cp-badge cp-review">ACH failed</span>;
    return <span className="cp-badge cp-paid">ACH deposited</span>;
  }
  return <span className="cp-badge cp-paid">Paid</span>;
}

export function CleanerPayouts() {
  const load = useCallback((signal:AbortSignal) => request<PayoutData>('/cleaner/payouts', {signal}), []);
  const resource = useResource(load, true);
  const {reload} = resource;
  const [payer,setPayer]=useState<string|null>(()=>typeof window==='undefined'?null:new URLSearchParams(window.location.search).get('payer'));
  const [history,setHistory] = useState<'earnings'|'payments'>(()=>typeof window!=='undefined'&&new URLSearchParams(window.location.search).get('history')==='payments'?'payments':'earnings');
  useEffect(() => {
    const refresh = () => { if(document.visibilityState === 'visible') reload(); };
    const timer = window.setInterval(refresh,30000);
    window.addEventListener('focus',refresh);
    window.addEventListener('bloom:payouts-changed',refresh);
    return () => {clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('bloom:payouts-changed',refresh);};
  },[reload]);
  const response=resource.data;
  const groups=response?.payers??(response?[{payerId:null,payerName:'Bloom Cleaning',payerType:'bloom' as const,detail:response}]:[]);
  const selected=groups.find(group=>(group.payerId??'bloom')===payer)??groups.find(group=>group.detail.cleanings.length>0)??groups[0];
  const data=response&&selected?{...response,...selected.detail}:undefined;
  if(!data) return resource.error ? <ErrorNotice error={resource.error} retry={reload}/> : <Loading/>;
  const earned=data.cleanings.reduce((sum,row)=>sum+(row.originalEarningsCents===null?0:row.originalEarningsCents+row.adjustmentCents),0);
  const paid=data.payments.filter(row=>!row.voidedAt).reduce((sum,row)=>sum+row.amountCents,0);
  const now=DateTime.now().setZone(data.payoutTimezone);
  const months=Array.from({length:6},(_,index)=>{
    const month=now.minus({months:5-index});
    return {key:month.toFormat('yyyy-MM'),label:month.toFormat('MMM'),full:month.toFormat('MMMM yyyy'),amount:data.cleanings.filter(row=>row.cleaningDate.startsWith(month.toFormat('yyyy-MM'))).reduce((sum,row)=>sum+(row.originalEarningsCents===null?0:row.originalEarningsCents+row.adjustmentCents),0)};
  });
  const max=Math.max(1,...months.map(month=>month.amount));
  const next=DateTime.fromISO(data.nextPayoutAt).setZone(data.payoutTimezone);
  const account=data.payoutAccount;
  const bankConnected=account?.status==='verified'&&account.payoutsEnabled;
  return <section className="cleaner-payouts" aria-label="My payouts">
    <header className="cp-heading"><div><h1>Payouts</h1><p>Your earnings and recorded payments by payer</p></div><button className="bloom-button secondary" onClick={reload} disabled={resource.loading}>{resource.loading?'Refreshing…':'Refresh'}</button></header>
    {!!resource.error&&<ErrorNotice error={resource.error} retry={reload}/>}
    <div className="cp-card cp-payer-picker"><span>Payer</span><LocationDropdown label="Choose payer" searchLabel="Search payers" emptyLabel="No payers found." value={selected?.payerId??'bloom'} onValueChange={setPayer} locations={groups.map(group=>({id:group.payerId??'bloom',name:group.payerName}))}/></div>
    <p>{selected?.payerType==='owner'?'This owner pays you directly. These amounts are not owed by Bloom.':'Bloom is responsible for the earnings shown below.'}</p>
    <div className="cp-summary">
      <article className="cp-card"><h2>Total earned</h2><strong>{money(earned)}</strong><p>Completed cleanings, including adjustments</p></article>
      <article className="cp-card"><h2>Paid to date</h2><strong>{money(paid)}</strong><p>Payments recorded by this payer</p></article>
      <article className="cp-card cp-balance"><h2>Awaiting payout</h2><strong>{money(data.totalDueCents)}</strong><p>{data.totalDueCents?'Unpaid balance across all completed cleanings':'You’re all caught up'}</p></article>
    </div>
    {data.reviewCount>0&&<p className="bloom-notice" role="status">{data.reviewCount} completed {data.reviewCount===1?'cleaning needs':'cleanings need'} payout review. Missing earnings are excluded from these totals until resolved.</p>}
    <div className="cp-overview cp-card">
      <div><h2>Earnings history</h2><p>Last 6 months · By cleaning date</p><div className="cp-chart" role="img" aria-label={months.map(month=>`${month.full}: ${money(month.amount)}`).join('; ')}>{months.map((month,index)=><div className="cp-month" key={month.key}><span className="cp-bar-value">{money(month.amount)}</span><div className="cp-bar-track"><div className={`cp-bar cp-bar-${index}`} style={{height:`${Math.max(month.amount?3:0,month.amount/max*100)}%`}}/></div><span>{month.label}</span></div>)}</div></div>
      {selected?.payerType==='bloom'?<aside className="cp-schedule"><h2>Next regular payout</h2><strong>{next.toFormat('MMM d, yyyy')}</strong><p>Monday · 8:00 AM · Detroit time</p><div className="cp-schedule-detail"><span>Current balance expected</span><b>{money(data.totalDueCents)}</b></div><div className="cp-ach-box"><div><span>Direct deposit (ACH)</span><b>{bankConnected?`${account.bankName??'Bank'} •••• ${account.bankLast4??''}`:'Coming soon'}</b></div><p>{bankConnected?'Your bank account is connected for direct payouts.':'Direct deposit to your bank account is coming soon. Until then, Bloom sends payouts via your preferred method.'}</p></div><p>Payments may arrive earlier, including on the day of a job. Early and partial payments reduce your balance as soon as Admin records them.</p>{data.preferredMethod&&<p>Preferred method: <b>{data.preferredMethod}</b></p>}</aside>:<aside className="cp-schedule"><h2>Owner-paid cleaning</h2><strong>{selected?.payerName}</strong><p>Arrange payment directly with this owner. Bloom records payments and adjustments; it does not transfer money.</p>{data.preferredMethod&&<p>Preferred method: <b>{data.preferredMethod}</b></p>}</aside>}
    </div>
    <section className="cp-card cp-history"><div className="cp-heading"><h2>Your activity</h2><SelectorPill aria-label="Payout history">{(['earnings','payments'] as const).map(tab=><button key={tab} className={`vt-btn${history===tab?' active':''}`} aria-pressed={history===tab} onClick={()=>setHistory(tab)}>{tab==='earnings'?'Cleanings':'Payments'}</button>)}</SelectorPill></div>
    {history==='earnings'?data.cleanings.length?<div className="cp-rows">{data.cleanings.map(row=><article className="cp-row" key={row.id}><div className="cp-row-head"><div><h3>{row.propertyName}</h3><p>{formatDate(row.cleaningDate)} · {row.participation==='solo'?'Solo':'Shared'}</p></div><span className={`cp-badge cp-${row.status}`}>{({review:'Needs review',paid:'Paid',partial:'Partially paid',unpaid:'Awaiting payout'})[row.status]}</span></div>{row.originalEarningsCents===null?<p>{row.reviewReason}</p>:<dl><div><dt>Earned</dt><dd>{money(row.originalEarningsCents+row.adjustmentCents)}</dd></div><div><dt>Paid</dt><dd>{money(row.paidCents)}</dd></div><div><dt>Remaining</dt><dd>{money(row.remainingCents??0)}</dd></div></dl>}{row.adjustments.length>0&&<details><summary>Adjustments ({row.adjustments.length})</summary>{row.adjustments.map(item=><p key={item.id}>{money(item.amountCents)} · {item.reason}</p>)}</details>}</article>)}</div>:<Empty title="No earnings yet">Completed cleanings will appear here with your finalized pay.</Empty>:data.payments.length?<div className="cp-rows">{data.payments.map(payment=><article className="cp-row" key={payment.id}><div className="cp-row-head"><h3>{money(payment.amountCents)} · {payment.method}</h3>{cleanerPaymentBadge(payment)}</div><p>{formatDate(payment.paymentDate)}{payment.estimatedArrivalDate?` · Est. arrival ${formatDate(payment.estimatedArrivalDate)}`:''}</p>{payment.failureMessage&&<p className="bloom-notice" role="alert">{payment.failureMessage}</p>}{payment.note&&<p>{payment.note}</p>}{payment.allocations.map(item=><p key={item.cleaningId}>{item.propertyName} · {formatDate(item.cleaningDate)} · {money(item.amountCents)}</p>)}{payment.voidedAt&&<p>Removed from paid totals: {payment.voidReason}</p>}</article>)}</div>:<Empty title="No payments recorded yet">Payments will appear here when the payer records them.</Empty>}
    </section>
  </section>;
}
