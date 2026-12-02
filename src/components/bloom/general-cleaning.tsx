'use client';
import {useCallback,useRef,useState} from 'react';
import type {CleanerJob} from '../../contracts';
import type {RoomVisit} from '../../contracts/room-visits';
import {request} from './api';
import {ErrorNotice,useBeforeClose,useResource} from './primitives';
import {money} from './dates';
import card from './check-in.module.css';
import pills from './rental-model.module.css';

/**
 * A room visit whose rooms no longer need cleaning (a guest extended or cancelled) becomes a common-space cleaning of
 * the shared areas. Admins, or an owner of every room in the visit, choose the shared spaces. On a Bloom visit the
 * house's common-space price applies (admins may override it); on an owner-managed visit the owner sets the pay.
 * Assigned cleaners are notified when the dialog closes.
 * Shown only on room units, and only when no room still checks out that day.
 */
export function GeneralCleaningCard({job,admin=false,onChanged}:{job:CleanerJob;admin?:boolean;onChanged:()=>void}){
 const load=useCallback((signal:AbortSignal)=>job.houseId?request<RoomVisit>(`/jobs/${job.id}/room-visit`,{signal}):Promise.resolve(null),[job.id,job.houseId]);
 const visit=useResource(load);
 const [on,setOn]=useState(false),[pay,setPay]=useState<string|null>(null),[host,setHost]=useState<string|null>(null),[off,setOff]=useState<ReadonlySet<string>>(new Set());
 const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(),[invalid,setInvalid]=useState(false);const receipt=useRef<{input:string;key:string}|null>(null);
 const pending=useRef<()=>Promise<boolean>>(async()=>true);
 useBeforeClose(()=>pending.current());
 const v=visit.data;
 pending.current=async()=>true;
 if(!job.houseId||!v)return null;
 const current=v.job;const bloom=current.management!=='private';
 const spaces=v.generalSpaces??[];
 if(current.generalCleaning)return <section className={card.window} aria-label="Common-space cleaning"><div className={card.head}><h3 style={{margin:0}}>Common-space cleaning</h3></div>{spaces.length>0&&<div className={pills.chips} role="group" aria-label="Shared spaces" style={{marginTop:14}}>{spaces.filter(space=>space.selected).map(space=><button key={space.id} type="button" aria-pressed="true" disabled>{space.label}</button>)}</div>}{bloom&&!admin?(v.hostChargeCents!=null&&<p style={{margin:'14px 0 0'}}>Charge {money(v.hostChargeCents)}</p>):<p style={{margin:'14px 0 0'}}>Cleaner pay {money(current.soloRateCents)}{bloom&&v.hostChargeCents!=null?` · Host charge ${money(v.hostChargeCents)}`:''}</p>}</section>;
 const roomsLeft=v.rooms.some(r=>r.included&&r.state!=='review')||v.rooms.some(r=>!r.included&&['pending','unresolved'].includes(r.state)&&r.date===current.checkoutDate);
 if(v.startedAt||current.status==='completed'||Date.parse(current.endAt)<=Date.now()||roomsLeft||!v.canManage)return null;
 const priced=v.commonPricing??null;
 // Owners of a Bloom visit only choose spaces; Bloom's house price applies.
 const ownerOfBloom=bloom&&!admin;
 const payValue=pay??((priced?.poolCents??current.soloRateCents)/100).toFixed(2),hostValue=host??((priced?.hostCents??v.hostChargeCents??0)/100).toFixed(2);
 const payCents=Math.round(Number(payValue)*100),hostCents=Math.round(Number(hostValue)*100);
 const chosen=spaces.filter(space=>!off.has(space.id)).map(space=>space.id);
 const valid=(!spaces.length||chosen.length>0)&&(ownerOfBloom?priced!=null:payCents>0&&(!bloom||(payCents%2===0&&hostCents>=0&&hostValue!=='')));
 async function save(){
  if(busy)return false;
  if(!valid){setInvalid(true);return false;}
  setBusy(true);setError(undefined);setInvalid(false);
  const body={action:'general',data:{...(ownerOfBloom?{}:{payCents,...(bloom?{hostChargeCents:hostCents}:{})}),...(spaces.length?{spaces:chosen}:{})},version:current.version};const input=JSON.stringify({job:current.id,...body});
  if(receipt.current?.input!==input)receipt.current={input,key:crypto.randomUUID()};
  try{await request(`/jobs/${current.id}/room-visit`,{body,key:receipt.current.key});setOn(false);visit.reload();onChanged();return true;}catch(e){setError(e);visit.reload();return false;}finally{setBusy(false);}
 }
 // Switched on: the common-space cleaning is saved as the dialog closes, which stays open if it can't be saved.
 if(on)pending.current=save;
 return <section className={card.window} aria-label="Common-space cleaning">
  <div className="bloom-coverage-heading" style={{marginBottom:0}}><h3 style={{margin:0}}>Common-space cleaning</h3><button type="button" className="bloom-management-toggle" role="switch" aria-checked={on} aria-label="Common-space cleaning" disabled={busy||(ownerOfBloom&&!priced)} onClick={()=>setOn(value=>!value)}><span className="bloom-network-indicator" data-enabled={on} aria-hidden="true"/></button></div>
  {ownerOfBloom&&!priced&&<p role="status" className="bloom-notice" style={{marginTop:14}}>Bloom hasn’t priced common-space cleanings for this house yet.</p>}
  {on&&<form className="bloom-form" style={{marginTop:14}} onSubmit={event=>event.preventDefault()}>
   {spaces.length>0&&<div className={pills.chips} role="group" aria-label="Shared spaces">{spaces.map(space=><button key={space.id} type="button" aria-pressed={!off.has(space.id)} disabled={busy} onClick={()=>setOff(current=>{const next=new Set(current);if(next.has(space.id))next.delete(space.id);else next.add(space.id);return next;})}>{space.label}</button>)}</div>}
   {!ownerOfBloom&&<label>Cleaner pay (USD)<input type="number" min={bloom?'0.02':'0.01'} max="1000000" step={bloom?'0.02':'0.01'} required disabled={busy} value={payValue} onChange={event=>setPay(event.target.value)}/></label>}
   {bloom&&!ownerOfBloom&&<label>Host charge (USD)<input type="number" min="0" max="1000000" step="0.01" required disabled={busy} value={hostValue} onChange={event=>setHost(event.target.value)}/></label>}
   {invalid&&!valid&&<p role="alert" className="bloom-notice">{spaces.length&&!chosen.length?'Choose at least one space.':ownerOfBloom?'Bloom hasn’t priced common-space cleanings for this house yet.':bloom?'Enter a valid cleaner pay and host charge.':'Enter a valid cleaner pay.'}</p>}
   {error!=null&&<ErrorNotice error={error}/>}
  </form>}
 </section>;
}
