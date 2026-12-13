'use client';
import {Select} from '../ui/select';
import {SelectorPill} from './selector-pill';
import {BackButton} from './back-button';
import {PlanIcon} from './plan-badge';
import {CleanerAvatar} from './cleaner-identity';

import {createContext,useContext,useCallback,useRef,useState,type FormEvent} from 'react';
import {billingPlans,paymentMethods,type AdminOwnerBillingSummary,type OwnerBillingDetail,type PaymentMethod,type PayoutAccountSummary,type PayoutSummary,type PayoutDetail,type PayoutCleaning,type PayoutPayment} from '../../contracts/payouts';
import {request} from './api';
import {Modal,Loading,ErrorNotice,useResource} from './primitives';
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
function PayoutName({name,url}:{name:string;url?:string|null}){
  return <><span className="payout-avatar" aria-hidden="true"><CleanerAvatar name={name} url={url}/></span><span>{name}</span></>;
}
const PayoutScope=createContext<'admin'|'owner'>('admin');
function usePayoutBase(){const scope=useContext(PayoutScope);return useCallback((id:string)=>`/${scope}/payouts/${encodeURIComponent(id)}`,[scope]);}
const timestamp=(value:string)=>new Date(value).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'});
const shortDate=(value:string)=>new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(`${value}T12:00:00Z`));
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
export function AdminPayouts(props:{initialCleanerId?:string|null;onCloseLinkedCleaner?:()=>void;scope?:'admin'|'owner'}={}){
  const scope=props.scope??'admin';
  const [section,setSection]=useState<'cleaners'|'owners'>('cleaners');
  return <PayoutScope.Provider value={scope}><div className="admin-payouts-shell">
    {scope==='admin'&&<div className="payout-header-bar"><SelectorPill aria-label="Payout ledger">{(['cleaners','owners'] as const).map(tab=><button type="button" key={tab} className={`vt-btn${section===tab?' active':''}`} aria-pressed={section===tab} onClick={()=>setSection(tab)}>{tab==='cleaners'?'Cleaner payouts':'Owner billing'}</button>)}</SelectorPill></div>}
    {scope==='admin'&&section==='owners'?<AdminOwnerBilling/>:<PayoutsContent {...props}/>}
  </div></PayoutScope.Provider>;
}
function PayoutsContent({initialCleanerId=null,onCloseLinkedCleaner}:{initialCleanerId?:string|null;onCloseLinkedCleaner?:()=>void}){
  const scope=useContext(PayoutScope);
  const load=useCallback((signal:AbortSignal)=>request<PayoutSummary>(`/${scope}/payouts`,{signal}),[scope]),data=useResource(load,true);
  const[search,setSearch]=useState(''),[outstanding,setOutstanding]=useState(false),[selected,setSelected]=useState<string|null>(initialCleanerId);
  const people=data.data?.people.filter(person=>(!outstanding||person.totalDueCents>0)&&person.name.toLowerCase().includes(search.trim().toLowerCase()))??[];
  const paidToDate=data.data?.paidToDateCents??data.data?.people.reduce((sum,p)=>sum+(p.paidToDateCents??0),0)??0;
  return <section className="admin-payouts" aria-label="Cleaner payouts">
    {data.loading?<Loading/>:data.error?<ErrorNotice error={data.error} retry={data.reload}/>:data.data&&<>
      <div className="payout-kpi-grid">
        <div className={`payout-summary${data.data.totalOutstandingCents>0?' payout-summary-due':''}`}><span>Total outstanding</span><strong>{money(data.data.totalOutstandingCents)}</strong></div>
        <div className="payout-summary"><span>Paid to date</span><strong>{money(paidToDate)}</strong></div>
        <div className="payout-summary"><span>Payout rail</span><strong>{data.data.achEnabled?'Direct ACH':'Manual'}</strong><span className={`payout-ach-pill${data.data.achEnabled?' connected':''}`}>{data.data.achEnabled?'ACH active':'ACH ready'}</span></div>
      </div>
      {!!data.data.reviewCount&&<p className="bloom-notice">{data.data.reviewCount} {data.data.reviewCount===1?'entry needs':'entries need'} payout review.{data.data.unassignedReviewCount>0&&` ${data.data.unassignedReviewCount} unassigned.`}</p>}
      <div className="payout-toolbar"><label>Search cleaners<input type="search" placeholder="Search by name" value={search} onChange={event=>setSearch(event.target.value)}/></label><label className="payout-check"><input type="checkbox" checked={outstanding} onChange={event=>setOutstanding(event.target.checked)}/>Outstanding only</label><button className="bloom-button secondary" onClick={data.reload}>Refresh</button></div>
      <div className="payout-table-wrap"><table className="payout-table"><thead><tr><th scope="col">Name</th><th scope="col">Amount due</th><th scope="col">Method</th></tr></thead><tbody>{people.map(person=><tr key={person.id} onClick={()=>setSelected(person.id)}><th scope="row"><button className="payout-person" onClick={()=>setSelected(person.id)}><PayoutName name={person.name} url={person.avatarUrl}/></button>{person.reviewCount>0&&<small className="payout-review">{person.reviewCount} need review</small>}</th><td className={`payout-due-cell${person.totalDueCents>0?' has-due':''}`}>{money(person.totalDueCents)}</td><td><div className="payout-method-cell"><span>{person.preferredMethod??'Not set'}</span>{person.payoutAccount&&bankBadge(person.payoutAccount)}</div></td></tr>)}</tbody></table>{!people.length&&<p className="payout-empty">No cleaners match these filters.</p>}</div>
    </>}{selected&&<Modal className="cleaner-day-dialog payout-dialog" title="Cleaner payout details" onClose={()=>{setSelected(null);if(initialCleanerId)onCloseLinkedCleaner?.();}}><PayoutDetails id={selected} avatarUrl={data.data?.people.find(person=>person.id===selected)?.avatarUrl} onChanged={data.reload}/></Modal>}
  </section>;
}
function AdminOwnerBilling(){
  const load=useCallback((signal:AbortSignal)=>request<AdminOwnerBillingSummary>('/admin/billing',{signal}),[]);
  const data=useResource(load);
  const [search,setSearch]=useState('');
  const owners=data.data?.owners.filter(owner=>owner.name.toLowerCase().includes(search.trim().toLowerCase()))??[];
  return <section className="admin-payouts" aria-label="Owner billing">
    {data.loading?<Loading/>:data.error?<ErrorNotice error={data.error} retry={data.reload}/>:data.data&&<>
      <div className="payout-kpi-grid">
        <div className={`payout-summary${data.data.totalOutstandingCents>0?' payout-summary-due':''}`}><span>Owed by owners</span><strong>{money(data.data.totalOutstandingCents)}</strong></div>
        <div className="payout-summary"><span>Collected to date</span><strong>{money(data.data.collectedToDateCents)}</strong></div>
        <div className="payout-summary"><span>Owner charging</span><strong>{data.data.achEnabled?'Direct ACH':'Manual'}</strong><span className={`payout-ach-pill${data.data.achEnabled?' connected':''}`}>{data.data.achEnabled?'Autopay enabled':'ACH ready'}</span></div>
      </div>
      <div className="payout-toolbar"><label>Search owners<input type="search" placeholder="Search by owner name" value={search} onChange={event=>setSearch(event.target.value)}/></label><button className="bloom-button secondary" onClick={data.reload}>Refresh</button></div>
      <div className="payout-table-wrap"><table className="payout-table"><thead><tr><th scope="col">Owner</th><th scope="col">Balance due</th><th scope="col">Paid to date</th><th scope="col">ACH billing</th></tr></thead><tbody>{owners.map(owner=><tr key={owner.id}><th scope="row"><span className="payout-person"><PayoutName name={owner.name} url={owner.avatarUrl}/></span></th><td className={`payout-due-cell${owner.balanceDueCents>0?' has-due':''}`}>{money(owner.balanceDueCents)}</td><td>{money(owner.paidToDateCents)}</td><td><span className={`payout-ach-pill${owner.billingMethod.status==='active'?' connected':' muted'}`}>{owner.billingMethod.status==='active'?`${owner.billingMethod.bankName??'Bank'}${owner.billingMethod.bankLast4?` •••• ${owner.billingMethod.bankLast4}`:''}${owner.billingMethod.autopayEnabled?' · Autopay':''}`:'Not linked'}</span></td></tr>)}</tbody></table>{!owners.length&&<p className="payout-empty">No owner billing records yet.</p>}</div>
    </>}
  </section>;
}
export function OwnerBloomBilling(){
  const load=useCallback((signal:AbortSignal)=>request<OwnerBillingDetail>('/owner/billing',{signal}),[]);
  const data=useResource(load);
  const [selectedChargeId,setSelectedChargeId]=useState<string|null>(null);
  const [plansOpen,setPlansOpen]=useState(false);
  const selectedCharge=data.data?.charges.find(item=>item.id===selectedChargeId)??null;
  const method=data.data?.billingMethod;
  const connected=method?.status==='active';
  const plan=data.data?.plan??{id:'anthurium',name:'Anthurium',status:'active'};
  const houses=data.data?.houses??[];
  const houseIcon=<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7M5 9v12h14V9M9 21v-8h6v8"/></svg>;
  const bankIcon=<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 10h18M5 10v8M9 10v8M15 10v8M19 10v8M2 18h20M12 3l9 5H3l9-5Z"/></svg>;
  const checkIcon=<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 8.5 3.2 3.2L13 4.8"/></svg>;
  return <section className="admin-payouts billing-view" aria-label="Bloom billing">
    {data.loading?<Loading/>:data.error?<ErrorNotice error={data.error} retry={data.reload}/>:data.data&&(plansOpen?<div className="billing-invoice-modal">
      <BackButton onClick={()=>setPlansOpen(false)}>Back to billing</BackButton>
      <div className="billing-plans-grid">{billingPlans.map(option=>{
        const current=option.id===plan.id;
        return <article className="billing-plan-card" key={option.id} data-plan={option.id} data-current={current||undefined}>
          <div className="billing-plan-card-top">
            <span className="billing-plan-icon" data-plan={option.id}><PlanIcon plan={option.id} size={30}/></span>
            <div className="billing-plan-card-mobile-meta">
              <div className="billing-method-line">
                <strong>{option.name}</strong>
                {current&&<span className="payout-ach-pill connected">Active</span>}
              </div>
              <span className="billing-method-sub">{option.price}</span>
            </div>
            {(current||option.badge)&&<span className="payout-ach-pill connected billing-plan-card-badge">{current?'Active':option.badge}</span>}
          </div>
          <div className="billing-plan-card-body">
            <h4>{option.name}</h4>
            <p className="billing-plan-tagline">{option.tagline}</p>
            <strong className="billing-plan-price">{option.price}</strong>
            <p className="billing-plan-cadence">{option.cadence}</p>
            <button type="button" className={current?'bloom-button secondary billing-plan-cta':'bloom-button billing-plan-cta'} disabled>{current?'Current plan':`Choose ${option.name}`}</button>
            <hr className="billing-plan-divider"/>
            {option.leadIn&&<p className="billing-plan-lead">{option.leadIn}</p>}
            <ul className="billing-plan-features">{option.features.map(feature=><li key={feature}><span className="billing-plan-check">{checkIcon}</span><span>{feature}</span></li>)}</ul>
          </div>
        </article>;
      })}</div>
    </div>:selectedCharge?<div className="billing-invoice-modal">
      <BackButton onClick={()=>setSelectedChargeId(null)}>Back to invoices</BackButton>
      <div className="payout-card-heading">
        <div><h4>{selectedCharge.propertyName??selectedCharge.description}</h4><p>{formatDate(selectedCharge.serviceDate)} · {selectedCharge.kind==='cohosting'?'Co-hosting':selectedCharge.kind==='adjustment'?'Adjustment':'Bloom cleaning'}</p></div>
        <span className={`payout-status ${selectedCharge.status==='paid'?'paid':selectedCharge.status==='partial'?'processing':''}`}>{selectedCharge.status==='paid'?'Paid':selectedCharge.status==='partial'?'Partial':'Unpaid'}</span>
      </div>
      {selectedCharge.propertyName&&selectedCharge.description&&<p>{selectedCharge.description}</p>}
      <dl className="payout-amounts billing-invoice-amounts">
        <div><dt>Total</dt><dd>{money(selectedCharge.amountCents)}</dd></div>
        <div><dt>Paid</dt><dd>{money(selectedCharge.paidCents)}</dd></div>
        <div><dt>Remaining</dt><dd>{money(selectedCharge.remainingCents)}</dd></div>
      </dl>
    </div>:<>
      <section className="billing-plan-row" aria-label="Plan">
        <span className="billing-plan-icon" data-plan={plan.id}><PlanIcon plan={plan.id} size={30}/></span>
        <div className="billing-plan-meta">
          <div className="billing-method-line">
            <strong>{plan.name}</strong>
            <span className="payout-ach-pill connected">Active</span>
          </div>
          <span className="billing-method-sub">Plan</span>
        </div>
        <button type="button" className="bloom-button secondary billing-compact-btn" onClick={()=>setPlansOpen(true)}>Adjust plan</button>
      </section>
      <section className="billing-section" aria-label="Houses">
        <div className="billing-section-head">
          <h3>Houses</h3>
          <span className="payout-ach-pill muted">{houses.length}</span>
        </div>
        <div className="billing-houses-card">
          {houses.length?<ul className="billing-houses-list">{houses.map(house=><li key={house.id}><span className="billing-house-icon">{houseIcon}</span><div className="billing-house-meta"><strong>{house.address}</strong>{house.kind==='room_house'?<span>{house.roomCount} {house.roomCount===1?'room':'rooms'}</span>:house.name&&house.name!==house.address&&<span>{house.name}</span>}</div></li>)}</ul>:<p className="payout-empty">No houses assigned.</p>}
        </div>
      </section>
      <section className="billing-section" aria-label="Payment">
        <div className="billing-section-head">
          <h3>Payment</h3>
          <button type="button" className="bloom-button secondary billing-compact-btn" disabled={!data.data.achEnabled}>{connected?'Update':'Add payment method'}</button>
        </div>
        <div className="billing-payment-row">
          <span className="billing-method-icon">{bankIcon}</span>
          <div className="billing-method-meta">
            <div className="billing-method-line">
              <strong>{connected?`${method.bankName??'Bank account'}${method.bankLast4?` •••• ${method.bankLast4}`:''}`:'No payment method'}</strong>
              <span className={`payout-ach-pill${connected?' connected':' muted'}`}>{connected?'Default':'ACH coming soon'}</span>
            </div>
            {connected&&method.autopayEnabled&&<span className="billing-method-sub">Autopay enabled</span>}
          </div>
        </div>
      </section>
      <section className="billing-section" aria-label="Invoices">
        <div className="billing-section-head">
          <h3>Invoices</h3>
          {data.data.balanceDueCents>0&&<span className="billing-due-chip">Due {money(data.data.balanceDueCents)}</span>}
        </div>
        <div className="payout-table-wrap billing-invoices-wrap">
          {data.data.charges.length?<table className="payout-table billing-invoices-table">
            <thead><tr><th scope="col">Date</th><th scope="col">Total</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody>{data.data.charges.map(charge=><tr key={charge.id} onClick={()=>setSelectedChargeId(charge.id)}>
              <td>{shortDate(charge.serviceDate)}</td>
              <td className="billing-total-cell">{money(charge.amountCents)}</td>
              <td><span className={`billing-status-text ${charge.status}`}>{charge.status==='paid'?'Paid':charge.status==='partial'?'Partial':'Unpaid'}</span></td>
              <td><button type="button" className="billing-action-link" onClick={e=>{e.stopPropagation();setSelectedChargeId(charge.id);}}>View</button></td>
            </tr>)}</tbody>
          </table>:<p className="payout-empty">No invoices yet.</p>}
        </div>
      </section>
    </>)}
  </section>;
}
function PayoutDetails({id,avatarUrl,onChanged}:{id:string;avatarUrl?:string|null;onChanged:()=>void}){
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
    <header className="payout-detail-heading"><p className="payout-eyebrow">Completed cleaning earnings</p><h2><PayoutName name={resource.data.name} url={avatarUrl}/></h2><div className="payout-detail-totals"><div><span>Total due</span><strong>{money(resource.data.totalDueCents)}</strong></div><div><span>Preferred method</span><strong>{resource.data.preferredMethod??'Not set'}</strong></div><div><span>Direct deposit (ACH)</span>{bankBadge(resource.data.payoutAccount)}</div></div></header>
    <div className="payout-actions"><button className="bloom-button" disabled={payment.busy||resource.data.totalDueCents<=0} onClick={()=>confirmPayment(resource.data!)}>{payment.busy?'Confirming…':'Confirm payment made'}</button><button className="bloom-button secondary" disabled={payment.busy} onClick={()=>setMode(mode==='payment'?null:'payment')}>Record payment details</button><button className="bloom-button secondary" onClick={()=>setMode(mode==='preference'?null:'preference')}>Edit preferred method</button><button type="button" className="bloom-button secondary" disabled title="Direct ACH payouts activate once bank linking is enabled">Pay via ACH (soon)</button></div>
    {!!payment.error&&<ErrorNotice error={payment.error}/>} {message&&<p role="status">{message}</p>}{mode==='payment'&&<PaymentForm detail={resource.data} done={()=>reload('External payment recorded. No money was transferred by Bloom.')} cancel={()=>setMode(null)}/>}{mode==='preference'&&<PreferenceForm detail={resource.data} done={()=>reload('Preferred method saved. Past payments keep their recorded method.')} cancel={()=>setMode(null)}/>}
    <section className="payout-section"><h3>Completed cleanings</h3>{resource.data.cleanings.length?resource.data.cleanings.map(cleaning=><CleaningCard key={cleaning.id} cleanerId={id} cleaning={cleaning} paymentBusy={payment.busy} confirmPayment={()=>confirmPayment(resource.data!,cleaning)} done={()=>reload('Cleaning total updated.')}/>):<p>No completed cleanings yet.</p>}</section>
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
  return <form className="payout-form" onSubmit={submit}><fieldset disabled={mutation.busy}><legend>Record an external payment</legend>
    <div className="payout-form-grid"><label>Payment amount (USD)<input inputMode="decimal" required value={amount} onChange={event=>setAmount(event.target.value)}/></label><label>Actual payment method<MethodSelect label="Actual payment method" value={method} onChange={setMethod}/></label><DatePicker label="Payment date" value={date} onChange={setDate}/><label>Transaction reference or note (optional)<textarea maxLength={1000} value={note} onChange={event=>setNote(event.target.value)}/></label></div><p>Payments cover the oldest unpaid cleanings first.</p>{cents!==null&&cents>total&&<p role="status">This exceeds the unpaid balance. Edit the cleaning total before recording extra pay.</p>}<label className="payout-check"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>I confirm this payment was made outside Bloom. Saving only records it; no money will be transferred.</label><FormActions busy={mutation.busy} label="Confirm payment made" disabled={!valid} cancel={cancel}/></fieldset>{!!mutation.error&&<ErrorNotice error={mutation.error}/>}</form>;
}
function CleaningCard({cleanerId,cleaning,confirmPayment,done,paymentBusy=false}:{paymentBusy?:boolean;cleanerId:string;cleaning:PayoutCleaning;confirmPayment:()=>void;done:()=>void}){
  const base=usePayoutBase();
  const[adjust,setAdjust]=useState(false),[amount,setAmount]=useState(''),[reason,setReason]=useState(''),mutation=usePayoutMutation();
  const total=cleaning.originalEarningsCents===null?null:cleaning.originalEarningsCents+cleaning.adjustmentCents;
  const cents=payoutCents(amount.trim().replace(/^\$/,''));
  const valid=total!==null&&cents!==null&&cents>=cleaning.paidCents&&cents!==total&&Math.abs(cents-total)<=100000000&&!!reason.trim();
  function saveTotal(event:FormEvent){
    event.preventDefault();
    if(!valid||paymentBusy)return;
    void mutation.run(`${base(cleanerId)}/adjustments`,{cleaningId:cleaning.id,totalCents:cents,reason:reason.trim()},()=>{setAdjust(false);done();});
  }
  return <article className="payout-cleaning" aria-label={`${cleaning.propertyName} ${cleaning.cleaningDate}`}><div className="payout-card-heading"><div><h4>{cleaning.propertyName}</h4><p>{formatDate(cleaning.cleaningDate)} · {cleaning.participation==='solo'?'Solo':'Shared'} participation</p></div><span className={`payout-status ${cleaning.status}`}>{({unpaid:'Unpaid',partial:'Partially paid',paid:'Paid',review:'Needs review'})[cleaning.status]}</span></div>
    {cleaning.status==='review'?<p className="bloom-notice">{cleaning.reviewReason??'No reliable finalized payout snapshot. An admin must review the source record before this work can be paid.'}</p>:<dl className="payout-amounts"><div><dt>Cleaning total</dt><dd>{money(total??0)}</dd></div><div><dt>Original earnings</dt><dd>{money(cleaning.originalEarningsCents??0)}</dd></div><div><dt>Paid</dt><dd>{money(cleaning.paidCents)}</dd></div><div><dt>Remaining</dt><dd>{money(cleaning.remainingCents??0)}</dd></div></dl>}
    {cleaning.comments&&<div className="payout-comments"><h5>Completion comments</h5><p>{cleaning.comments}</p></div>}{cleaning.adjustments.length>0&&<details><summary>Adjustment history ({cleaning.adjustments.length})</summary>{cleaning.adjustments.map(adjustment=><div className="payout-audit" key={adjustment.id}><strong>{money(adjustment.amountCents)}</strong><p>{adjustment.reason}</p><small>{adjustment.enteredBy} · {timestamp(adjustment.createdAt)}</small></div>)}</details>}
    <div className="payout-actions">{cleaning.status!=='review'&&(cleaning.remainingCents??0)>0&&<button className="bloom-button secondary" disabled={paymentBusy||adjust} onClick={confirmPayment}>Confirm payment made</button>}
    {cleaning.status!=='review'&&total!==null&&!adjust&&<button className="bloom-button secondary" disabled={paymentBusy} onClick={()=>{setAmount((total/100).toFixed(2));setReason('');setAdjust(true);}}>Edit total</button>}</div>
    {adjust&&<form className="payout-form" onSubmit={saveTotal}><fieldset disabled={mutation.busy||paymentBusy}>
      <legend>Edit cleaning total</legend>
      <label>New total (USD)<input required inputMode="decimal" value={amount} onChange={event=>setAmount(event.target.value)}/></label>
      {cents!==null&&cents<cleaning.paidCents?<p role="alert">Minimum total: {money(cleaning.paidCents)} already paid.</p>:cents!==null&&cleaning.paidCents>0&&<p role="status">Remaining: {money(cents-cleaning.paidCents)}</p>}
      <label>Reason (required)<textarea required maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></label>
      <FormActions busy={mutation.busy} disabled={!valid} label="Save total" cancel={()=>setAdjust(false)}/>
    </fieldset>{!!mutation.error&&<ErrorNotice error={mutation.error}/>}</form>}
  </article>;
}
function PaymentCard({cleanerId,payment,done}:{cleanerId:string;payment:PayoutPayment;done:()=>void}){
  const base=usePayoutBase();
  const[voiding,setVoiding]=useState(false),[reason,setReason]=useState(''),mutation=usePayoutMutation();
  return <article className="payout-cleaning" aria-label={`Payment ${payment.paymentDate} ${payment.id}`}><div className="payout-card-heading"><h4>{money(payment.amountCents)} · {payment.method}</h4><div className="payout-badges">{payment.rail==='ach'&&<span className="payout-ach-pill">ACH</span>}{paymentBadge(payment)}</div></div><p>{formatDate(payment.paymentDate)}{payment.estimatedArrivalDate?` · Est. arrival ${formatDate(payment.estimatedArrivalDate)}`:''}</p>{payment.failureMessage&&<p className="bloom-notice" role="alert">{payment.failureMessage}</p>}{payment.note&&<p className="payout-comments">{payment.note}</p>}<ul className="payout-history-allocations">{payment.allocations.map(item=><li key={item.cleaningId}><span>{item.propertyName} · {formatDate(item.cleaningDate)}</span><strong>{money(item.amountCents)}</strong></li>)}</ul><small className="payout-recorded-by">Recorded by {payment.enteredBy} · {timestamp(payment.createdAt)}</small>
    {payment.voidedAt?<div className="payout-audit"><p>Void reason: {payment.voidReason}</p><small>Voided by {payment.voidedBy} · {timestamp(payment.voidedAt)}</small></div>:!voiding?<button className="bloom-button secondary" onClick={()=>setVoiding(true)}>Correct / void record</button>:<form className="payout-form" onSubmit={event=>{event.preventDefault();if(reason.trim())void mutation.run(`${base(cleanerId)}/payments/${encodeURIComponent(payment.id)}/void`,{reason:reason.trim()},done);}}><fieldset disabled={mutation.busy}><legend>Void this payment record</legend><p>This keeps the original record and restores the unpaid balances. It does not reverse a real transfer. After voiding, record the corrected payment if needed.</p><label>Reason (required)<textarea required maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></label><FormActions busy={mutation.busy} disabled={!reason.trim()} label="Void payment record" cancel={()=>setVoiding(false)}/></fieldset>{!!mutation.error&&<ErrorNotice error={mutation.error}/>}</form>}
  </article>;
}
