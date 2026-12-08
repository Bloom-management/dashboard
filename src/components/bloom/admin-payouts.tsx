'use client';
import {Select} from '../ui/select';
import {SelectorPill} from './selector-pill';

import {createContext,useContext,useCallback,useRef,useState,type FormEvent} from 'react';
import {paymentMethods,type AdminOwnerBillingSummary,type OwnerBillingDetail,type PaymentMethod,type PayoutAccountSummary,type PayoutSummary,type PayoutDetail,type PayoutCleaning,type PayoutPayment} from '../../contracts/payouts';
import {request} from './api';
import {Modal,Loading,ErrorNotice,Empty,useResource} from './primitives';
import {DatePicker} from './date-picker';
import {money,formatDate} from './dates';
import './admin-payouts.css';

export function payoutCents(value:string):number|null {
  if(!/^-?\d+(?:\.\d{1,2})?$/.test(value.trim()))return null;
  const negative=value.trim().startsWith('-');const [whole,fraction='']=value.trim().replace('-','').split('.');
  const result=(Number(whole)*100+Number(fraction.padEnd(2,'0')))*(negative?-1:1);
  return Number.isSafeInteger(result)?result:null;
}
function usePayoutMutation(){
  const[busy,setBusy]=useState(false),[error,setError]=useState<unknown>();
  const lock=useRef(false),receipt=useRef<{input:string;key:string}|null>(null);
  async function run(path:string,body:unknown,done:()=>void){
    if(lock.current)return;lock.current=true;setBusy(true);setError(undefined);
    const input=JSON.stringify([path,body]);if(receipt.current?.input!==input)receipt.current={input,key:crypto.randomUUID()};
    try{await request(path,{body,key:receipt.current.key});receipt.current=null;window.dispatchEvent(new Event('bloom:payouts-changed'));done();}catch(error){setError(error);}finally{lock.current=false;setBusy(false);}
  }
  return{busy,error,run};
}
const PayoutScope=createContext<'admin'|'owner'>('admin');
function usePayoutBase(){const scope=useContext(PayoutScope);return useCallback((id:string)=>`/${scope}/payouts/${encodeURIComponent(id)}`,[scope]);}
const timestamp=(value:string)=>new Date(value).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'});
function MethodSelect({value,onChange,optional=false,label='Method'}:{value:string;onChange:(value:string)=>void;optional?:boolean;label?:string}){
  return <Select aria-label={label} value={value} required={!optional} onChange={event=>onChange(event.target.value)}><option value="">{optional?'Not set':'Choose method'}</option>{paymentMethods.map(method=><option key={method}>{method}</option>)}</Select>;
}
function bankBadge(account?:PayoutAccountSummary){
  if(!account||account.status==='not_connected')return <span className="payout-ach-pill muted">ACH not linked</span>;
  if(account.status==='verified'&&account.payoutsEnabled)return <span className="payout-ach-pill connected">{account.bankName??'Bank'}{account.bankLast4?` •••• ${account.bankLast4}`:''}</span>;
  if(account.status==='onboarding')return <span className="payout-ach-pill">Bank setup in progress</span>;
  return <span className="payout-ach-pill">Bank action needed</span>;
}
function paymentBadge(payment:PayoutPayment){
  if(payment.voidedAt)return <span className="payout-status review">Voided</span>;
  if(payment.rail==='ach'){
    if(payment.settlementStatus==='processing'||payment.settlementStatus==='pending')return <span className="payout-status processing">ACH processing</span>;
    if(payment.settlementStatus==='failed'||payment.settlementStatus==='returned')return <span className="payout-status review">ACH failed</span>;
    return <span className="payout-status paid">ACH settled</span>;
  }
  return <span className="payout-status paid">Recorded</span>;
}
function HowPayoutsWork({scope}:{scope:'admin'|'owner'}){
  return <div className="payout-flow-card" aria-label="How cleaner payouts work">
    <div className="payout-flow-step"><span className="payout-flow-num">1</span><div><strong>Earnings lock on completion</strong><span>{scope==='owner'?'Private cleaning rates finalize when the job completes.':'Bloom-managed rates finalize at completion (solo or split).'}</span></div></div>
    <div className="payout-flow-step"><span className="payout-flow-num">2</span><div><strong>Adjust before paying</strong><span>Add bonuses or corrections on any cleaning while keeping the original snapshot.</span></div></div>
    <div className="payout-flow-step"><span className="payout-flow-num">3</span><div><strong>Settle outside Bloom (ACH ready)</strong><span>Record external payments today. Direct ACH bank transfers will plug into this same ledger.</span></div></div>
  </div>;
}
export function AdminPayouts(props:{initialCleanerId?:string|null;onCloseLinkedCleaner?:()=>void;scope?:'admin'|'owner'}={}){
  const scope=props.scope??'admin';
  const [section,setSection]=useState<'cleaners'|'owners'>('cleaners');
  return <PayoutScope.Provider value={scope}><div className="admin-payouts-shell">
    {scope==='admin'&&<div className="payout-header-bar"><div className="payout-header-copy"><p>Manage Bloom cleaner payouts and track owner billing on one ACH-ready ledger.</p></div><SelectorPill aria-label="Payout ledger">{(['cleaners','owners'] as const).map(tab=><button type="button" key={tab} className={`vt-btn${section===tab?' active':''}`} aria-pressed={section===tab} onClick={()=>setSection(tab)}>{tab==='cleaners'?'Cleaner payouts':'Owner billing'}</button>)}</SelectorPill></div>}
    {scope==='admin'&&section==='owners'?<AdminOwnerBilling/>:<PayoutsContent {...props}/>}
  </div></PayoutScope.Provider>;
}
function PayoutsContent({initialCleanerId=null,onCloseLinkedCleaner}:{initialCleanerId?:string|null;onCloseLinkedCleaner?:()=>void}){
  const scope=useContext(PayoutScope);
  const load=useCallback((signal:AbortSignal)=>request<PayoutSummary>(`/${scope}/payouts`,{signal}),[scope]),data=useResource(load);
  const[search,setSearch]=useState(''),[outstanding,setOutstanding]=useState(false),[selected,setSelected]=useState<string|null>(initialCleanerId);
  const people=data.data?.people.filter(person=>(!outstanding||person.totalDueCents>0)&&person.name.toLowerCase().includes(search.trim().toLowerCase()))??[];
  const paidToDate=data.data?.paidToDateCents??data.data?.people.reduce((sum,p)=>sum+(p.paidToDateCents??0),0)??0;
  return <section className="admin-payouts" aria-label="Cleaner payouts">
    <p>{scope==='owner'?'Amounts you owe your private cleaners. ':'Bloom-paid cleaning earnings. '}Track completed earnings and payments made outside Bloom. Recording a payment does not transfer money.</p>
    <HowPayoutsWork scope={scope}/>
    {data.loading?<Loading/>:data.error?<ErrorNotice error={data.error} retry={data.reload}/>:data.data&&<>
      <div className="payout-kpi-grid">
        <div className={`payout-summary${data.data.totalOutstandingCents>0?' payout-summary-due':''}`}><span>Total outstanding</span><strong>{money(data.data.totalOutstandingCents)}</strong><small>All unpaid completed work · USD · All time</small></div>
        <div className="payout-summary"><span>Paid to date</span><strong>{money(paidToDate)}</strong><small>Settled &amp; recorded payouts across {data.data.people.length} {data.data.people.length===1?'cleaner':'cleaners'}</small></div>
        <div className="payout-summary"><span>Payout rail</span><strong>{data.data.achEnabled?'Direct ACH':'Manual ledger'}</strong><span className={`payout-ach-pill${data.data.achEnabled?' connected':''}`}>{data.data.achEnabled?'ACH active':'ACH direct deposit ready'}</span><small>{scope==='owner'?'Schedule & method arranged directly with your team.':'Regular Bloom run: Mondays 8:00 AM Detroit time.'}</small></div>
      </div>
      {!!data.data.reviewCount&&<p className="bloom-notice">{data.data.reviewCount} completed cleaning {data.data.reviewCount===1?'entry needs':'entries need'} payout review. Unknown earnings are excluded from the total.{data.data.unassignedReviewCount>0&&` ${data.data.unassignedReviewCount} could not be linked to a cleaner.`}</p>}
      <div className="payout-toolbar"><label>Search cleaners<input type="search" placeholder="Search by name" value={search} onChange={event=>setSearch(event.target.value)}/></label><label className="payout-check"><input type="checkbox" checked={outstanding} onChange={event=>setOutstanding(event.target.checked)}/>Outstanding only</label><button className="bloom-button secondary" onClick={data.reload}>Refresh</button></div>
      <div className="payout-table-wrap"><table className="payout-table"><thead><tr><th scope="col">Name</th><th scope="col">Amount due</th><th scope="col">Method</th></tr></thead><tbody>{people.map(person=><tr key={person.id} onClick={()=>setSelected(person.id)}><th scope="row"><button className="payout-person" onClick={()=>setSelected(person.id)}>{person.name}</button>{person.reviewCount>0&&<small className="payout-review">{person.reviewCount} need review</small>}</th><td className={`payout-due-cell${person.totalDueCents>0?' has-due':''}`}>{money(person.totalDueCents)}</td><td><div className="payout-method-cell"><span>{person.preferredMethod??'Not set'}</span>{person.payoutAccount&&bankBadge(person.payoutAccount)}</div></td></tr>)}</tbody></table>{!people.length&&<p className="payout-empty">No cleaners match these filters.</p>}</div>
    </>}{selected&&<Modal className="cleaner-day-dialog payout-dialog" title="Cleaner payout details" onClose={()=>{setSelected(null);if(initialCleanerId)onCloseLinkedCleaner?.();}}><PayoutDetails id={selected} onChanged={data.reload}/></Modal>}
  </section>;
}
function AdminOwnerBilling(){
  const load=useCallback((signal:AbortSignal)=>request<AdminOwnerBillingSummary>('/admin/billing',{signal}),[]);
  const data=useResource(load);
  const [search,setSearch]=useState('');
  const owners=data.data?.owners.filter(owner=>owner.name.toLowerCase().includes(search.trim().toLowerCase()))??[];
  return <section className="admin-payouts" aria-label="Owner billing">
    <p>Track what owners owe Bloom for Bloom-managed cleanings and co-hosting fees. Once ACH direct debit is activated, you can charge connected owner bank accounts directly from here.</p>
    {data.loading?<Loading/>:data.error?<ErrorNotice error={data.error} retry={data.reload}/>:data.data&&<>
      <div className="payout-kpi-grid">
        <div className={`payout-summary${data.data.totalOutstandingCents>0?' payout-summary-due':''}`}><span>Owed by owners</span><strong>{money(data.data.totalOutstandingCents)}</strong><small>Unpaid cleaning &amp; co-hosting charges</small></div>
        <div className="payout-summary"><span>Collected to date</span><strong>{money(data.data.collectedToDateCents)}</strong><small>Settled owner payments</small></div>
        <div className="payout-summary"><span>Owner charging</span><strong>{data.data.achEnabled?'ACH debit active':'ACH debit ready'}</strong><span className={`payout-ach-pill${data.data.achEnabled?' connected':''}`}>{data.data.achEnabled?'Autopay enabled':'Connect Stripe ACH to charge'}</span><small>Owners link checking accounts with NACHA authorization.</small></div>
      </div>
      <div className="payout-toolbar"><label>Search owners<input type="search" placeholder="Search by owner name" value={search} onChange={event=>setSearch(event.target.value)}/></label><button className="bloom-button secondary" onClick={data.reload}>Refresh</button></div>
      <div className="payout-table-wrap"><table className="payout-table"><thead><tr><th scope="col">Owner</th><th scope="col">Balance due</th><th scope="col">Paid to date</th><th scope="col">ACH billing</th></tr></thead><tbody>{owners.map(owner=><tr key={owner.id}><th scope="row"><span className="payout-person">{owner.name}</span></th><td className={`payout-due-cell${owner.balanceDueCents>0?' has-due':''}`}>{money(owner.balanceDueCents)}</td><td>{money(owner.paidToDateCents)}</td><td><span className={`payout-ach-pill${owner.billingMethod.status==='active'?' connected':' muted'}`}>{owner.billingMethod.status==='active'?`${owner.billingMethod.bankName??'Bank'}${owner.billingMethod.bankLast4?` •••• ${owner.billingMethod.bankLast4}`:''}${owner.billingMethod.autopayEnabled?' · Autopay':''}`:'Not linked'}</span></td></tr>)}</tbody></table>{!owners.length&&<p className="payout-empty">No owner billing records yet.</p>}</div>
    </>}
  </section>;
}
export function OwnerBloomBilling(){
  const load=useCallback((signal:AbortSignal)=>request<OwnerBillingDetail>('/owner/billing',{signal}),[]);
  const data=useResource(load);
  return <section className="admin-payouts" aria-label="Bloom billing">
    <p>Charges from Bloom for Bloom-managed cleanings and co-hosting services. Private team cleanings are tracked separately under Private cleaners.</p>
    {data.loading?<Loading/>:data.error?<ErrorNotice error={data.error} retry={data.reload}/>:data.data&&<>
      <div className="payout-kpi-grid">
        <div className={`payout-summary${data.data.balanceDueCents>0?' payout-summary-due':''}`}><span>Balance due to Bloom</span><strong>{money(data.data.balanceDueCents)}</strong><small>Unpaid Bloom cleaning &amp; service charges</small></div>
        <div className="payout-summary"><span>Paid to Bloom</span><strong>{money(data.data.paidToDateCents)}</strong><small>Recorded &amp; settled payments</small></div>
        <div className="payout-summary"><span>Payment method</span><strong>{data.data.billingMethod.status==='active'?(data.data.billingMethod.bankName??'Bank account'):'Not connected'}</strong><span className={`payout-ach-pill${data.data.billingMethod.status==='active'?' connected':''}`}>{data.data.billingMethod.status==='active'?`•••• ${data.data.billingMethod.bankLast4??''}${data.data.billingMethod.autopayEnabled?' · Autopay on':''}`:'ACH bank debit coming soon'}</span><small>Link a bank account once direct ACH billing is live.</small></div>
      </div>
      <div className="billing-method-banner">
        <div><h3>Direct ACH bank payments</h3><p>{data.data.achEnabled?'Connect a checking account to pay Bloom invoices automatically via ACH.':'Direct ACH billing is built into the ledger and will turn on once Bloom activates bank connections.'}</p></div>
        <button type="button" className="bloom-button secondary" disabled>{data.data.achEnabled?'Connect bank account':'ACH coming soon'}</button>
      </div>
      <section className="payout-section"><h3>Bloom charges</h3>{data.data.charges.length?data.data.charges.map(charge=><article className="payout-cleaning" key={charge.id}><div className="payout-card-heading"><div><h4>{charge.propertyName??charge.description}</h4><p>{formatDate(charge.serviceDate)} · {charge.kind==='cohosting'?'Co-hosting':charge.kind==='adjustment'?'Adjustment':'Bloom cleaning'} · {charge.description}</p></div><span className={`payout-status ${charge.status==='paid'?'paid':charge.status==='partial'?'processing':''}`}>{charge.status==='paid'?'Paid':charge.status==='partial'?'Partially paid':'Unpaid'}</span></div><dl className="payout-amounts"><div><dt>Charge</dt><dd>{money(charge.amountCents)}</dd></div><div><dt>Paid</dt><dd>{money(charge.paidCents)}</dd></div><div><dt>Remaining</dt><dd>{money(charge.remainingCents)}</dd></div></dl></article>):<Empty title="No Bloom charges yet">Charges for Bloom-managed cleanings and co-hosting will appear here.</Empty>}</section>
      <section className="payout-section"><h3>Payment history</h3>{data.data.payments.length?data.data.payments.map(payment=><article className="payout-cleaning" key={payment.id}><div className="payout-card-heading"><div><h4>{money(payment.amountCents)} · {payment.method}</h4><p>{formatDate(payment.paymentDate)}{payment.rail==='ach'?' · ACH transfer':''}</p></div><span className={`payout-status ${payment.voidedAt?'review':payment.settlementStatus==='settled'?'paid':'processing'}`}>{payment.voidedAt?'Voided':payment.settlementStatus==='settled'?'Paid':'Processing'}</span></div>{payment.note&&<p className="payout-comments">{payment.note}</p>}</article>):<Empty title="No Bloom payments yet">Payments you make to Bloom will appear here with settlement status.</Empty>}</section>
    </>}
  </section>;
}
function PayoutDetails({id,onChanged}:{id:string;onChanged:()=>void}){
  const base=usePayoutBase();
  const load=useCallback((signal:AbortSignal)=>request<PayoutDetail>(base(id),{signal}),[id,base]),resource=useResource(load);
  const payment=usePayoutMutation();
  function confirmPayment(detail:PayoutDetail,cleaning?:PayoutCleaning){
    if(!detail.preferredMethod){setMode('preference');setMessage('Choose a preferred payment method first, then confirm payment.');return;}
    const balances=(cleaning?[cleaning]:detail.cleanings).filter(item=>item.status!=='review'&&(item.remainingCents??0)>0);
    const amountCents=balances.reduce((sum,item)=>sum+(item.remainingCents??0),0);
    if(!amountCents)return;
    const now=new Date(),paymentDate=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
    void payment.run(`${base(id)}/payments`,{amountCents,method:detail.preferredMethod,paymentDate,allocations:balances.map(item=>({cleaningId:item.id,amountCents:item.remainingCents}))},()=>reload('Payment confirmed.'));
  }
  const[mode,setMode]=useState<'payment'|'preference'|null>(null),[message,setMessage]=useState('');
  const reload=(notice:string)=>{setMode(null);setMessage(notice);resource.reload();onChanged();};
  return <div className="admin-payouts">{resource.loading?<Loading/>:resource.error?<ErrorNotice error={resource.error} retry={resource.reload}/>:resource.data&&<>
    <header className="payout-detail-heading"><p className="payout-eyebrow">Completed cleaning earnings</p><h2>{resource.data.name}</h2><div className="payout-detail-totals"><div><span>Total due</span><strong>{money(resource.data.totalDueCents)}</strong></div><div><span>Preferred method</span><strong>{resource.data.preferredMethod??'Not set'}</strong></div><div><span>Direct deposit (ACH)</span>{bankBadge(resource.data.payoutAccount)}</div></div></header>
    <div className="payout-actions"><button className="bloom-button" disabled={payment.busy||resource.data.totalDueCents<=0} onClick={()=>confirmPayment(resource.data!)}>{payment.busy?'Confirming…':'Confirm payment made'}</button><button className="bloom-button secondary" disabled={payment.busy} onClick={()=>setMode(mode==='payment'?null:'payment')}>Edit / adjust</button><button className="bloom-button secondary" onClick={()=>setMode(mode==='preference'?null:'preference')}>Edit preferred method</button><button type="button" className="bloom-button secondary" disabled title="Direct ACH payouts activate once bank linking is enabled">Pay via ACH (soon)</button></div>
    {!!payment.error&&<ErrorNotice error={payment.error}/>} {message&&<p role="status">{message}</p>}{mode==='payment'&&<PaymentForm detail={resource.data} done={()=>reload('External payment recorded. No money was transferred by Bloom.')} cancel={()=>setMode(null)}/>}{mode==='preference'&&<PreferenceForm detail={resource.data} done={()=>reload('Preferred method saved. Past payments keep their recorded method.')} cancel={()=>setMode(null)}/>}
    <section className="payout-section"><h3>Completed cleanings</h3><p>All time. Each cleaning keeps its finalized earnings; unfinished work is excluded.</p>{resource.data.cleanings.length?resource.data.cleanings.map(cleaning=><CleaningCard key={cleaning.id} cleanerId={id} cleaning={cleaning} paymentBusy={payment.busy} confirmPayment={()=>confirmPayment(resource.data!,cleaning)} done={()=>reload('Adjustment recorded. Original earnings are preserved.')}/>):<p>No completed cleanings yet.</p>}</section>
    <section className="payout-section"><h3>Payment history</h3>{resource.data.payments.length?resource.data.payments.map(payment=><PaymentCard key={payment.id} cleanerId={id} payment={payment} done={()=>reload('Payment voided. Its cleaning balances are available again. Record a replacement payment if needed.')}/>):<p>No external payments recorded.</p>}</section>
  </>}</div>;
}
function PreferenceForm({detail,done,cancel}:{detail:PayoutDetail;done:()=>void;cancel:()=>void}){
  const base=usePayoutBase();
  const[value,setValue]=useState<string>(detail.preferredMethod??''),mutation=usePayoutMutation();
  return <form className="payout-form" onSubmit={event=>{event.preventDefault();void mutation.run(`${base(detail.id)}/preference`,{method:value||null},done);}}><fieldset disabled={mutation.busy}><legend>Preferred payment method</legend><label>Method<MethodSelect optional value={value} onChange={setValue}/></label><p>This is a default for new records. It does not change previous payments.</p><FormActions busy={mutation.busy} label="Save preferred method" cancel={cancel}/></fieldset>{!!mutation.error&&<ErrorNotice error={mutation.error}/>}</form>;
}
function FormActions({busy,label,cancel,disabled=false}:{busy:boolean;label:string;cancel:()=>void;disabled?:boolean}){return <div className="payout-actions"><button className="bloom-button" disabled={busy||disabled}>{busy?'Saving…':label}</button><button type="button" className="bloom-button secondary" disabled={busy} onClick={cancel}>Cancel</button></div>;}
function PaymentForm({detail,initialCleaning,done,cancel}:{detail:PayoutDetail;initialCleaning?:PayoutCleaning;done:()=>void;cancel:()=>void}){
  const base=usePayoutBase();
  const[amount,setAmount]=useState(initialCleaning?((initialCleaning.remainingCents??0)/100).toFixed(2):''),[method,setMethod]=useState<string>(detail.preferredMethod??''),[date,setDate]=useState(()=>{const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;}),[note,setNote]=useState(''),[confirmed,setConfirmed]=useState(false);
  const mutation=usePayoutMutation(),balances=detail.cleanings.filter(cleaning=>(cleaning.remainingCents??0)>0&&cleaning.status!=='review');
  const cents=payoutCents(amount);
  let remaining=cents??0;
  const allocations:Record<string,string>={};
  for(const cleaning of [...balances].filter(item=>!initialCleaning||item.id===initialCleaning.id).sort((a,b)=>a.cleaningDate.localeCompare(b.cleaningDate)||a.id.localeCompare(b.id))){
    const paid=Math.min(Math.max(remaining,0),cleaning.remainingCents??0);
    if(paid>0){allocations[cleaning.id]=(paid/100).toFixed(2);remaining-=paid;}
  }
  const entries=Object.entries(allocations),total=entries.reduce((sum,[,value])=>sum+(payoutCents(value)??0),0);
  const valid=entries.length>0&&entries.every(([id,value])=>{const valueCents=payoutCents(value);return valueCents!==null&&valueCents>0&&valueCents<=(balances.find(item=>item.id===id)?.remainingCents??0);})&&cents!==null&&cents>0&&total===cents&&!!method&&!!date&&confirmed;
  function submit(event:FormEvent){event.preventDefault();if(!valid)return;void mutation.run(`${base(detail.id)}/payments`,{amountCents:cents,method:method as PaymentMethod,paymentDate:date,note:note.trim()||undefined,allocations:entries.map(([cleaningId,value])=>({cleaningId,amountCents:payoutCents(value)}))},done);}
  return <form className="payout-form" onSubmit={submit}><fieldset disabled={mutation.busy}><legend>Record an external payment</legend><p>For extra pay or a reduction, use Edit / adjust on the cleaning below first. Use this form only to record a partial payment or change payment details.</p>
    <div className="payout-form-grid"><label>Payment amount (USD)<input inputMode="decimal" required value={amount} onChange={event=>setAmount(event.target.value)}/></label><label>Actual payment method<MethodSelect label="Actual payment method" value={method} onChange={setMethod}/></label><DatePicker label="Payment date" value={date} onChange={setDate}/><label>Transaction reference or note (optional)<textarea maxLength={1000} value={note} onChange={event=>setNote(event.target.value)}/></label></div><p>Payments cover the oldest unpaid cleanings first.</p>{cents!==null&&cents>total&&<p role="status">This exceeds the unpaid balance. Add an earnings adjustment to the cleaning before recording extra pay.</p>}<label className="payout-check"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>I confirm this payment was made outside Bloom. Saving only records it; no money will be transferred.</label><FormActions busy={mutation.busy} label="Confirm payment made" disabled={!valid} cancel={cancel}/></fieldset>{!!mutation.error&&<ErrorNotice error={mutation.error}/>}</form>;
}
function CleaningCard({cleanerId,cleaning,confirmPayment,done,paymentBusy=false}:{paymentBusy?:boolean;cleanerId:string;cleaning:PayoutCleaning;confirmPayment:()=>void;done:()=>void}){
  const base=usePayoutBase();
  const[adjust,setAdjust]=useState(false),[amount,setAmount]=useState(''),[reason,setReason]=useState(''),mutation=usePayoutMutation();const cents=payoutCents(amount);
  return <article className="payout-cleaning" aria-label={`${cleaning.propertyName} ${cleaning.cleaningDate}`}><div className="payout-card-heading"><div><h4>{cleaning.propertyName}</h4><p>{formatDate(cleaning.cleaningDate)} · {cleaning.participation==='solo'?'Solo':'Shared'} participation</p></div><span className={`payout-status ${cleaning.status}`}>{({unpaid:'Unpaid',partial:'Partially paid',paid:'Paid',review:'Needs review'})[cleaning.status]}</span></div>
    {cleaning.status==='review'?<p className="bloom-notice">{cleaning.reviewReason??'No reliable finalized payout snapshot. An admin must review the source record before this work can be paid.'}</p>:<dl className="payout-amounts"><div><dt>Finalized earnings</dt><dd>{money(cleaning.originalEarningsCents??0)}</dd></div><div><dt>Adjustments</dt><dd>{money(cleaning.adjustmentCents)}</dd></div><div><dt>Paid</dt><dd>{money(cleaning.paidCents)}</dd></div><div><dt>Remaining</dt><dd>{money(cleaning.remainingCents??0)}</dd></div></dl>}
    {cleaning.comments&&<div className="payout-comments"><h5>Completion comments</h5><p>{cleaning.comments}</p></div>}{cleaning.adjustments.length>0&&<details><summary>Adjustment history ({cleaning.adjustments.length})</summary>{cleaning.adjustments.map(adjustment=><div className="payout-audit" key={adjustment.id}><strong>{money(adjustment.amountCents)}</strong><p>{adjustment.reason}</p><small>{adjustment.enteredBy} · {timestamp(adjustment.createdAt)}</small></div>)}</details>}
    <div className="payout-actions">{cleaning.status!=='review'&&(cleaning.remainingCents??0)>0&&<button className="bloom-button secondary" disabled={paymentBusy} onClick={confirmPayment}>Confirm payment made</button>}
    {cleaning.status!=='review'&&!adjust&&<button className="bloom-button secondary" onClick={()=>setAdjust(true)}>Edit / adjust</button>}</div>{adjust&&<form className="payout-form" onSubmit={event=>{event.preventDefault();if(cents===null||cents===0||!reason.trim())return;void mutation.run(`${base(cleanerId)}/adjustments`,{cleaningId:cleaning.id,amountCents:cents,reason:reason.trim()},()=>{setAdjust(false);done();});}}><fieldset disabled={mutation.busy}><legend>Adjust this cleaning</legend><p>Add extra pay for more time or a deep clean, or reduce pay for a correction. Enter a positive amount to add pay or a negative amount to subtract it. Save the adjustment, then confirm payment.</p><label>Adjustment (USD)<input required inputMode="decimal" value={amount} onChange={event=>setAmount(event.target.value)}/></label><label>Reason (required)<textarea required maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></label><FormActions busy={mutation.busy} disabled={cents===null||cents===0||!reason.trim()} label="Record adjustment" cancel={()=>setAdjust(false)}/></fieldset>{!!mutation.error&&<ErrorNotice error={mutation.error}/>}</form>}
  </article>;
}
function PaymentCard({cleanerId,payment,done}:{cleanerId:string;payment:PayoutPayment;done:()=>void}){
  const base=usePayoutBase();
  const[voiding,setVoiding]=useState(false),[reason,setReason]=useState(''),mutation=usePayoutMutation();
  return <article className="payout-cleaning" aria-label={`Payment ${payment.paymentDate} ${payment.id}`}><div className="payout-card-heading"><h4>{money(payment.amountCents)} · {payment.method}</h4><div className="payout-badges">{payment.rail==='ach'&&<span className="payout-ach-pill">ACH</span>}{paymentBadge(payment)}</div></div><p>{formatDate(payment.paymentDate)}{payment.estimatedArrivalDate?` · Est. arrival ${formatDate(payment.estimatedArrivalDate)}`:''}</p>{payment.failureMessage&&<p className="bloom-notice" role="alert">{payment.failureMessage}</p>}{payment.note&&<p className="payout-comments">{payment.note}</p>}<ul className="payout-history-allocations">{payment.allocations.map(item=><li key={item.cleaningId}><span>{item.propertyName} · {formatDate(item.cleaningDate)}</span><strong>{money(item.amountCents)}</strong></li>)}</ul><small className="payout-recorded-by">Recorded by {payment.enteredBy} · {timestamp(payment.createdAt)}</small>
    {payment.voidedAt?<div className="payout-audit"><p>Void reason: {payment.voidReason}</p><small>Voided by {payment.voidedBy} · {timestamp(payment.voidedAt)}</small></div>:!voiding?<button className="bloom-button secondary" onClick={()=>setVoiding(true)}>Correct / void record</button>:<form className="payout-form" onSubmit={event=>{event.preventDefault();if(reason.trim())void mutation.run(`${base(cleanerId)}/payments/${encodeURIComponent(payment.id)}/void`,{reason:reason.trim()},done);}}><fieldset disabled={mutation.busy}><legend>Void this payment record</legend><p>This keeps the original record and restores the unpaid balances. It does not reverse a real transfer. After voiding, record the corrected payment if needed.</p><label>Reason (required)<textarea required maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></label><FormActions busy={mutation.busy} disabled={!reason.trim()} label="Void payment record" cancel={()=>setVoiding(false)}/></fieldset>{!!mutation.error&&<ErrorNotice error={mutation.error}/>}</form>}
  </article>;
}
