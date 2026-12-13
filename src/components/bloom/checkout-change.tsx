'use client';
import {useRef,useState} from 'react';
import type {CleanerJob,ReviewReason} from '../../contracts';
import {request} from './api';
import {Changes,ErrorNotice} from './primitives';
import {Select} from '../ui/select';
import styles from './checkout-change.module.css';

const reviewCopy:Record<ReviewReason,string>={
 cancelled:'Guest cancelled this booking.',
 removed:'This booking was removed from the calendar.',
 extended:'Guest extended their stay.',
 shortened:'Guest checks out earlier.',
 conflict:'Overlapping reservations conflict on this date.',
 changed:'Booking changed.',
};
const reviewLabels:Record<ReviewReason,string>={cancelled:'Guest cancelled',removed:'Booking removed',extended:'Stay extended',shortened:'Early checkout',conflict:'Booking conflict',changed:'Needs review'};
/** Short calendar-pill label for a held cleaning. */
export function reviewLabel(job:Pick<CleanerJob,'reviewReason'>){return reviewLabels[job.reviewReason??'changed'];}
/** What put a held cleaning on hold, in plain words. */
export function reviewMessage(job:Pick<CleanerJob,'reviewReason'>){return reviewCopy[job.reviewReason??'changed'];}
export function activeReview(job:CleanerJob){return job.status==='open'&&job.reviewRequired;}
export function ownerReview(job:CleanerJob){
 return job.reviewReason==='conflict'?'Confirm the cleaning schedule.':reviewMessage(job);
}
export function AdminCalendarNotice({job}:{job:CleanerJob}){
 const held=activeReview(job);
 if(!held&&!job.changes.length)return null;
 const latest=job.changes.findLast(change=>!change.acknowledged);
 return <section className={held?'bloom-notice':undefined}>
  {held&&<div role="alert"><strong>{reviewLabel(job)}</strong>
   {job.reviewReason==='conflict'&&<><br/>{latest?.type==='conflict'?latest.message:'Check the reservations for this cleaning date.'}</>}
  </div>}
  <Changes changes={job.changes}/>
 </section>;
}
/** A room visit that became a common-space cleaning after a booking change says so. */
export function generalMessage(job:Pick<CleanerJob,'generalCleaning'|'generalReason'>){return job.generalCleaning&&job.generalReason?`${reviewCopy[job.generalReason]} This will now be a common-space cleaning.`:null;}

/** Property-local HH:MM for an instant. */
export function localClock(instant:string,timezone:string){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(instant));
 const part=(type:string)=>parts.find(p=>p.type===type)?.value??'00';
 return `${part('hour')}:${part('minute')}`;
}

export function canChangeCheckout(job:CleanerJob){return job.status==='open'&&!job.started&&Date.parse(job.endAt)>Date.now();}
/** A cleaning's window in property-local terms: guest checkout to next guest check-in, on the cleaning's day. */
export type CheckoutTarget={id:string;checkout:string;checkIn:string;version:number};
const localDate=(instant:string,timezone:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:timezone}).format(new Date(instant));
/** Rounds HH:MM down to the half hour. */
export function halfHour(clock:string){const [h,m]=clock.split(':').map(Number);return `${String(h).padStart(2,'0')}:${m<30?'00':'30'}`;}
export function checkoutTarget(job:CleanerJob):CheckoutTarget{
 const sameDayCheckIn=job.checkInAt&&localDate(job.checkInAt,job.timezone)===job.checkoutDate?job.checkInAt:null;
 return {id:job.id,checkout:halfHour(localClock(job.startAt,job.timezone)),checkIn:halfHour(localClock(sameDayCheckIn??job.endAt,job.timezone)),version:job.version};
}
/** Every half hour of the day, as HH:MM. */
export const halfHours=Array.from({length:48},(_,i)=>`${String(Math.floor(i/2)).padStart(2,'0')}:${i%2?'30':'00'}`);
export function clockLabel(clock:string){const [h,m]=clock.split(':').map(Number);return `${h%12||12}:${String(m).padStart(2,'0')} ${h<12?'AM':'PM'}`;}

/**
 * Admins and owners record when the guest checks out and the next guest checks in. The cleaning runs between
 * them; assignments stay and assigned cleaners are notified of the new window.
 */
export function CheckoutChange({job,onSaved}:{job:CleanerJob;onSaved:(job:CleanerJob)=>void}){
 return canChangeCheckout(job)?<CheckoutChangeForm target={checkoutTarget(job)} onSaved={onSaved}/>:null;
}
export function CheckoutChangeForm({target,onSaved}:{target:CheckoutTarget;onSaved:(job:CleanerJob)=>void}){
 const [open,setOpen]=useState(false);
 const [checkout,setCheckout]=useState(target.checkout),[checkIn,setCheckIn]=useState(target.checkIn),[note,setNote]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>();const receipt=useRef<{input:string;key:string}|null>(null);
 const unchanged=checkout===target.checkout&&checkIn===target.checkIn;
 function chooseCheckout(value:string){setCheckout(value);if(checkIn<=value)setCheckIn(halfHours[Math.min(halfHours.indexOf(value)+1,47)]);}
 async function save(){
  if(busy||unchanged||checkIn<=checkout)return;setBusy(true);setError(undefined);
  const body={checkoutTime:checkout,checkInTime:checkIn,note:note.trim()||null,expectedVersion:target.version};const input=JSON.stringify({job:target.id,...body});
  if(receipt.current?.input!==input)receipt.current={input,key:crypto.randomUUID()};
  try{const result=await request<CleanerJob>(`/jobs/${target.id}/checkout-change`,{body,key:receipt.current.key});setOpen(false);setNote('');onSaved(result);}catch(e){setError(e);}finally{setBusy(false);}
 }
 if(!open)return <button type="button" className={`bloom-button secondary ${styles.toggle}`} onClick={()=>setOpen(true)}>Change checkout time</button>;
 return <section className={styles.form} aria-label="Change checkout time">
  <h3>Change checkout time</h3>
  <div className={styles.times}>
   <label>Checkout<Select value={checkout} disabled={busy} onChange={e=>chooseCheckout(e.target.value)}>{halfHours.slice(0,47).map(value=><option key={value} value={value}>{clockLabel(value)}</option>)}</Select></label>
   <label>Check-in<Select value={checkIn} disabled={busy} onChange={e=>setCheckIn(e.target.value)}>{halfHours.filter(value=>value>checkout).map(value=><option key={value} value={value}>{clockLabel(value)}</option>)}</Select></label>
  </div>
  <label>Note (optional)<textarea maxLength={1000} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/></label>
  {error!=null&&<ErrorNotice error={error}/>}
  <div className={styles.actions}><button type="button" className="bloom-button secondary" disabled={busy} onClick={()=>{setOpen(false);setError(undefined);setCheckout(target.checkout);setCheckIn(target.checkIn);setNote('');}}>Cancel</button><button type="button" className="bloom-button" disabled={busy||unchanged} onClick={()=>void save()}>{busy?'Saving…':'Save'}</button></div>
 </section>;
}
