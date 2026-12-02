'use client';
import {useState} from 'react';
import type {CleanerJob} from '../../contracts';
import {request} from './api';
import {DatePicker} from './date-picker';
import {Result,useMutation} from './admin-shared';

/**
 * Cancel an open job, or resolve its calendar review (keep, reschedule or cancel). Shared by the admin and owner
 * job dialogs; `scope` picks the admin or owner endpoint, and the database checks the caller manages the job.
 */
export function JobChanges({job,scope,onDone,onFailed}:{job:CleanerJob;scope:'admin'|'owner';onDone:()=>void;onFailed:()=>void}){
 const [reason,setReason]=useState('');
 const [checkoutDate,setCheckoutDate]=useState(job.checkoutDate);
 const mutation=useMutation();
 async function change(action:'cancel'|'keep'|'reschedule'|'resolve-cancel'){
  const common={reason:reason.trim(),expectedVersion:job.version};
  if(!common.reason)return;
  const body=action==='cancel'?common:{...common,action:action==='resolve-cancel'?'cancel':action,...(action==='reschedule'?{checkoutDate}:{})};
  const done=await mutation.run({job:job.id,action,body},key=>request(`/${scope}/jobs/${encodeURIComponent(job.id)}/${action==='cancel'?'cancel':'resolve-change'}`,{body,key}));
  if(done)onDone();else onFailed();
 }
 if(job.status!=='open')return null;
 return <div className="bloom-form"><h3>Job changes</h3><label>Reason for change<textarea required value={reason} onChange={event=>setReason(event.target.value)}/></label>
  {job.reviewRequired&&<><p className="bloom-notice">Resolve it before claiming or completion can resume.</p>{!job.houseId&&<DatePicker label="New checkout date" value={checkoutDate} onChange={setCheckoutDate}/>}<div className="bloom-actions">{!job.houseId&&<><button className="bloom-button" disabled={mutation.busy||!reason.trim()} onClick={()=>change('keep')}>Keep schedule</button><button className="bloom-button" disabled={mutation.busy||!reason.trim()||!checkoutDate} onClick={()=>change('reschedule')}>Reschedule</button></>}<button className="bloom-button secondary" disabled={mutation.busy||!reason.trim()} onClick={()=>change('resolve-cancel')}>Resolve by cancelling</button></div></>}
  <button className="bloom-button secondary" disabled={mutation.busy||!reason.trim()} onClick={()=>change('cancel')}>Cancel job</button>
  <Result mutation={mutation}/></div>;
}
