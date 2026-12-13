'use client';
import {useCallback,useEffect,useState,useRef} from 'react';
import type {CleanerJob,SessionUser} from '../../../contracts';
import type {RoomVisit} from '../../../contracts/room-visits';
import type {BloomIntegration} from '../integration';
import {request} from '../api';
import {Modal,Loading,ErrorNotice,useResource,Icon} from '../primitives';
import {CleaningTeamPanel} from '../cleaning-team-panel';
import {CleaningReport} from '../cleaning-report';
import {RoomAccess,RoomFinishDialog} from './finish';
import {RoomPicker} from './room-picker';
import {HouseItems} from './drafts';
import {ButtonContent} from '../button-content';
import {Select} from '../../ui/select';
import {mayWithdraw,passesToBackup,withdrawLabel} from '../job-policy';
import {formatTime,money} from '../dates';
import {CheckoutChange,reviewMessage,generalMessage} from '../checkout-change';
import {GeneralCleaningCard} from '../general-cleaning';
import {JobMaintenance,JobSupplies} from '../maintenance';
import {useJobTeam} from '../cleaner-identity';
import {JobDetailsDialog,JobReferenceDialog,ReferenceButton,ReferenceIcon,startCountdown} from '../job-reference';
import journey from '../cleaner-journey.module.css';
import styles from './drafts.module.css';
function VisitStaffing({job,integration,onChanged}:{job:CleanerJob;integration:BloomIntegration;onChanged:()=>void}){
 const [assignment,setAssignment]=useState(''),[cleaner,setCleaner]=useState(''),[reason,setReason]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState<unknown>();const receipt=useRef<{input:string;key:string}|null>(null);
 const load=useCallback((signal:AbortSignal)=>integration.admin!.assignments(job.id,signal),[integration,job.id]);const assigned=useResource(load);
 const loadUsers=useCallback(async(signal:AbortSignal)=>{const result=[];let cursor:string|null=null;do{const page=await integration.admin!.users(cursor,signal);result.push(...page.items);if(page.nextCursor===cursor&&cursor!==null)throw new Error('Directory did not advance');cursor=page.nextCursor;}while(cursor);return result;},[integration]);const users=useResource(loadUsers);
 async function change(action:'reassign'|'remove'|'assign'){if(busy)return;setBusy(true);setError(undefined);const input=JSON.stringify({job:job.id,version:job.version,assignment,cleaner,reason,action});if(receipt.current?.input!==input)receipt.current={input,key:crypto.randomUUID()};try{const common={reason:reason.trim(),expectedVersion:job.version};if(action==='assign')await integration.admin!.assignJob!(job.id,{...common,cleanerId:cleaner},receipt.current.key);else await request(action==='remove'?`/jobs/${job.id}/remove-assignment`:`/admin/jobs/${job.id}/reassign`,{body:action==='remove'?{...common,assignmentId:assignment}:{...common,removeAssignmentId:assignment,cleanerId:cleaner},key:receipt.current.key});assigned.reload();onChanged();}catch(e){setError(e);}finally{setBusy(false);}}
 return <div className={styles.editor}>{assigned.error?<ErrorNotice error={assigned.error} retry={assigned.reload}/>:<label>Assigned cleaner<Select value={assignment} onChange={e=>setAssignment(e.target.value)}><option value="">Choose assignment</option>{assigned.data?.map(a=><option key={a.id} value={a.id}>{a.cleanerName}</option>)}</Select></label>}{users.error?<ErrorNotice error={users.error} retry={users.reload}/>:<label>Replacement cleaner<Select value={cleaner} onChange={e=>setCleaner(e.target.value)}><option value="">Choose cleaner</option>{users.data?.filter(u=>u.role==='admin'||u.role==='cleaner'&&u.approvedCityId===job.cityId).map(u=><option key={u.id} value={u.id}>{u.displayName}</option>)}</Select></label>}<label>Reason<textarea required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label><div className={styles.actions}>{integration.admin?.assignJob&&<button className="bloom-button" disabled={busy||!cleaner||!reason.trim()||job.activeCleanerCount>=2} onClick={()=>void change('assign')}>Assign open slot</button>}<button className="bloom-button" disabled={busy||!assignment||!cleaner||!reason.trim()} onClick={()=>void change('reassign')}>Reassign cleaner</button><button className="bloom-button secondary" disabled={busy||!assignment||!reason.trim()} onClick={()=>void change('remove')}>Remove cleaner</button></div>{error!=null&&<ErrorNotice error={error}/>}</div>;
}
/** `cleanerView`: the Cleaner hub always shows an assigned person the cleaner's journey, even an admin who could manage the visit. */
type VisitProps={job:CleanerJob;user:SessionUser;integration:BloomIntegration;onClose:()=>void;onUpdate:(job:CleanerJob)=>void;cleanerView?:boolean};
export function RoomVisitDialog(props:VisitProps){
 return props.job.status==='completed'?<CleaningReport jobId={props.job.id} onClose={props.onClose}/>:<ActiveRoomVisitDialog {...props}/>;
}
function ActiveRoomVisitDialog({job,user,integration,onClose,onUpdate,cleanerView=false}:VisitProps){
 const [finishing,setFinishing]=useState(false);
 const load=useCallback((signal:AbortSignal)=>request<RoomVisit>(`/jobs/${job.id}/room-visit`,{signal}),[job.id]);const resource=useResource(load);const [busy,setBusy]=useState(false);const [error,setError]=useState<unknown>();const [withdrawing,setWithdrawing]=useState(false);const [reason,setReason]=useState('');const receipt=useRef(new Map<string,string>());
 const v=resource.data,current=v?.job??job;
 const assigned=!!current.myAssignmentId,editable=assigned&&current.status==='open'&&!current.reviewRequired;const live=editable&&!!v?.startedAt;
 function key(input:unknown){const hash=JSON.stringify(input);if(!receipt.current.has(hash))receipt.current.set(hash,crypto.randomUUID());return receipt.current.get(hash);}
 async function action(action:string,data:Record<string,unknown>={}){if(busy||!v)return;setBusy(true);setError(undefined);try{const body={action,data,version:current.version};const result=await request<RoomVisit>(`/jobs/${job.id}/room-visit`,{body,key:key(body)});onUpdate(result.job);resource.reload();}catch(e){setError(e);resource.reload();}finally{setBusy(false);}}
 async function start(){if(busy)return;setBusy(true);setError(undefined);try{await request(`/jobs/${job.id}/start`,{body:{},key:key('start')});resource.reload();}catch(e){setError(e);}finally{setBusy(false);}}
 async function withdraw(){if(busy)return;setBusy(true);setError(undefined);try{const comment=current.management==='private'||current.canDecline?{comment:reason.trim()}:{};const result=await request<CleanerJob>(`/jobs/${job.id}/${current.canDecline?'decline':'withdraw'}`,{body:comment,key:key({action:'withdraw',comment})});onUpdate(result);onClose();}catch(e){setError(e);}finally{setBusy(false);}}
 async function declineGeneral(){if(busy||!v)return;setBusy(true);setError(undefined);try{const body={action:'decline_general',data:{},version:current.version};const result=await request<{job:CleanerJob}>(`/jobs/${job.id}/room-visit`,{body,key:key(body)});onUpdate(result.job);onClose();}catch(e){setError(e);resource.reload();}finally{setBusy(false);}}
 if(finishing&&v)return <RoomFinishDialog visit={v} user={user} integration={integration} onBack={()=>{setFinishing(false);resource.reload();}} onClose={onClose} onUpdate={onUpdate}/>;
 if(v&&assigned&&(cleanerView||!v.canManage))return <RoomVisitJourney visit={v} user={user} busy={busy} error={error} editable={editable} live={live} onClose={onClose} onStart={start} onFinish={()=>setFinishing(true)} onProposal={(proposalId,accept)=>void action(accept?'accept':'decline',{proposalId})} onDeclineGeneral={()=>void declineGeneral()} withdrawing={withdrawing} setWithdrawing={setWithdrawing} reason={reason} setReason={setReason} onWithdraw={()=>void withdraw()}/>;
 if(!v)return <Modal className={`detail-card bloom-job-frame bloom-job-surface ${journey.dialog}`} title={`${current.propertyName} cleaning`} onClose={onClose}><div className={journey.layout}><section className={journey.task}><div className={journey.content}>{resource.error?<ErrorNotice error={resource.error} retry={resource.reload}/>:<Loading/>}</div></section></div></Modal>;
 return <RoomVisitManager visit={v} user={user} integration={integration} busy={busy} error={error} editable={editable} live={live} onClose={onClose} onStart={start} onFinish={()=>setFinishing(true)} onAction={(name,data)=>void action(name,data)} onChanged={updated=>{if(updated)onUpdate(updated);resource.reload();}}/>;
}
/** Admins and owners get the cleaner's journey shell, with staffing, checkout changes and visit controls in place of the cleaning steps. */
function RoomVisitManager({visit:v,user,integration,busy,error,editable,live,onClose,onStart,onFinish,onAction,onChanged}:{visit:RoomVisit;user:SessionUser;integration:BloomIntegration;busy:boolean;error:unknown;editable:boolean;live:boolean;onClose:()=>void;onStart:()=>void;onFinish:()=>void;onAction:(action:string,data?:Record<string,unknown>)=>void;onChanged:(job?:CleanerJob)=>void}){
 const current=v.job;const started=!!v.startedAt;const rooms=v.rooms.filter(r=>r.included);const uncovered=v.rooms.filter(r=>!r.included&&r.state!=='cancelled');
 const [referenceOpen,setReferenceOpen]=useState(false),[referenceStep,setReferenceStep]=useState(0);
 const day=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',weekday:'long',month:'long',day:'numeric'}).format(new Date(`${current.checkoutDate}T12:00:00Z`));
 const kicker=current.status==='cancelled'?'Cancelled':current.reviewRequired?'Needs review':started?'In progress':current.generalCleaning?'Common-space cleaning':`${current.activeCleanerCount} of ${current.capacity??2} cleaners assigned`;
 const open=current.status==='open';
 const showPay=user.role==='admin'||current.management==='private';
 const amount=v.hostChargeCents??(showPay?current.soloRateCents:null);
 const itemRooms=current.generalCleaning?[{...v.rooms[0],propertyId:current.propertyId,identifier:'Shared',included:true}]:rooms;
 return <Modal className={`detail-card bloom-job-frame bloom-job-surface ${journey.dialog}`} title={`${current.propertyName} cleaning`} onClose={onClose}>
  <div className={journey.layout}><section className={journey.task}><p className={journey.factsEyebrow}>{current.management==='private'?'Owner-managed cleaning':'Bloom Cleaning'} · Paid by {current.payerName??'Bloom'}</p>
   <header data-modal-header className={journey.heading}><div className={journey.headingRow}><span className={journey.kicker}>{kicker}</span>{amount!=null&&<strong>{money(amount)}</strong>}</div><h1>{day}</h1><p>{formatTime(current.startAt,current.timezone)}–{formatTime(current.endAt,current.timezone)} · {current.generalCleaning?'Shared areas':rooms.map(r=>r.identifier).join(' & ')||'No rooms included'}</p></header>
   <div className={journey.content}>
    {current.reviewRequired&&<p role="alert" className={journey.attention}>{reviewMessage(current)} Starting and completion are paused.</p>}{!current.reviewRequired&&generalMessage(current)&&<p role="status" className={journey.attention}>{generalMessage(current)}</p>}
    <GeneralCleaningCard job={current} admin={user.role==='admin'} onChanged={()=>onChanged()}/>
    {v.proposals.filter(p=>p.state==='pending').map(p=><div key={p.id} className={journey.panel}><strong>Added room: {p.rooms.join(' & ')}</strong><p>Awaiting cleaner acceptance{showPay&&` · ${money(p.oldPoolCents)} → ${money(p.newPoolCents)}`}</p></div>)}
    {uncovered.length>0&&<div className={journey.panel}><strong>Coverage to review: {uncovered.map(r=>r.identifier).join(' & ')}</strong><div className={styles.actions}><button className="bloom-button secondary" disabled={busy||!open} onClick={()=>onAction('coordinate')}>Request cleaner acceptance</button></div></div>}
    {open&&(current.management==='private'?<div className={journey.panel}><h2>Cleaning team</h2><CleaningTeamPanel propertyId={current.propertyId} view="coverage" admin={user.role==='admin'} onChanged={()=>onChanged()}/></div>:user.role==='admin'&&integration.admin&&<div className={journey.panel}><h2>Who’s working</h2><VisitStaffing job={current} integration={integration} onChanged={()=>onChanged()}/></div>)}
    <CheckoutChange key={`checkout:${current.id}:${current.version}`} job={current} onSaved={updated=>onChanged(updated)}/>
    {rooms.some(r=>r.instructions)&&<div className={journey.panel}><h2>Room instructions</h2>{rooms.filter(r=>r.instructions).map(r=><div key={r.id} className={styles.roomInstructions}><strong>{r.identifier}</strong><p>{r.instructions}</p></div>)}</div>}
    {error!=null&&<ErrorNotice error={error}/>}
    <ReferenceButton onClick={()=>setReferenceOpen(true)}/>
   </div>
   {(editable||(open&&!started))&&<footer className={journey.footer}>
    {editable&&(!started?<button className="bloom-button" disabled={busy||Date.now()<Date.parse(current.startAt)} onClick={onStart}><ButtonContent icon={<Icon name="arrow-right"/>}>Start cleaning</ButtonContent></button>:live&&<button className="bloom-button" disabled={busy} onClick={onFinish}><ButtonContent icon={<Icon name="arrow-right"/>}>Continue cleaning</ButtonContent></button>)}
    {open&&!started&&<button className="bloom-button secondary" disabled={busy} onClick={()=>{if(window.confirm('Cancel this entire visit and its assignments?'))onAction('cancel_visit',{reason:current.reviewRequired?'Owner reviewed booking changes':'Cancelled by a manager'});}}>Cancel visit</button>}
   </footer>}
  </section></div>
  {referenceOpen&&<JobReferenceDialog propertyName={current.propertyName} step={referenceStep} onStep={setReferenceStep} onClose={()=>setReferenceOpen(false)} access={<RoomAccess rooms={rooms} visit={v}/>} supplies={<ManagerRoomItems rooms={itemRooms} jobId={current.id} section="supply"/>} maintenance={<ManagerRoomItems rooms={itemRooms} jobId={current.id} section="maintenance"/>}/>}
 </Modal>;
}
function ManagerRoomItems({rooms,jobId,section}:{rooms:RoomVisit['rooms'];jobId:string;section:'supply'|'maintenance'}){
 const [room,setRoom]=useState(rooms[0]?.propertyId??'');
 return <div className={styles.houseItems}>{rooms.length>1&&<RoomPicker rooms={rooms} value={room} onChange={setRoom}/>}{room?<HouseItems key={room} propertyId={room} jobId={jobId} manager fixedSection={section}/>:<p>No rooms are included in this visit.</p>}</div>;
}
export function PropertyRoomVisits({propertyId,user:provided,integration}:{propertyId:string;user?:SessionUser;integration:BloomIntegration}){
 const me=useResource(useCallback((signal:AbortSignal)=>provided?Promise.resolve(provided):request<SessionUser>('/me',{signal}),[provided]));const user=me.data;
 const load=useCallback((signal:AbortSignal)=>request<CleanerJob[]>(`/properties/${propertyId}/room-visits`,{signal}),[propertyId]);const data=useResource(load);const [selected,setSelected]=useState<CleanerJob|null>(null);
 return <section><h3>Cleaning visits</h3>{data.loading?<Loading/>:data.error?<ErrorNotice error={data.error} retry={data.reload}/>:<div className={styles.items}>{data.data?.map(j=><button className={styles.item} key={j.id} onClick={()=>setSelected(j)}><strong>{j.propertyName}</strong><span>{j.checkoutDate}</span></button>)}</div>}{selected&&user&&<RoomVisitDialog job={selected} user={user} integration={integration} onClose={()=>setSelected(null)} onUpdate={j=>{setSelected(j);data.reload();}}/>}</section>;
}

/** Assigned cleaners see the same journey shell and reference dialogs as whole-home jobs, adapted for rooms. */
function RoomVisitJourney({visit:v,user,busy,error,editable,live,onClose,onStart,onFinish,onProposal,onDeclineGeneral,withdrawing,setWithdrawing,reason,setReason,onWithdraw}:{visit:RoomVisit;user:SessionUser;busy:boolean;error:unknown;editable:boolean;live:boolean;onClose:()=>void;onStart:()=>void;onFinish:()=>void;onProposal:(proposalId:string,accept:boolean)=>void;onDeclineGeneral:()=>void;withdrawing:boolean;setWithdrawing:(open:boolean)=>void;reason:string;setReason:(reason:string)=>void;onWithdraw:()=>void}){
 const current=v.job;const started=!!v.startedAt;const team=useJobTeam(current.id,current.version);
 const [now,setNow]=useState(Date.now());useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
 const [detailsOpen,setDetailsOpen]=useState(false),[referenceOpen,setReferenceOpen]=useState(false),[referenceStep,setReferenceStep]=useState(0);
 const rooms=v.rooms.filter(r=>r.included);
 const countdown=startCountdown(current,now);const declines=current.management==='private'||current.canDecline;
 return <Modal className={`detail-card bloom-job-frame bloom-job-surface ${journey.dialog}`} title={`${current.propertyName} cleaning`} onClose={onClose}>
  <div className={journey.layout}><section className={journey.task}><p className={journey.factsEyebrow}>{current.management==='private'?'Your cleaning team':'Bloom Cleaning'} · Paid by {current.payerName??'Bloom'}</p>
   <header data-modal-header className={journey.heading}><div className={journey.headingRow}><span className={journey.kicker}>{started?'In progress':'Assigned · Ready to start'}</span><button type="button" className={`bloom-button secondary ${journey.detailsButton}`} aria-haspopup="dialog" onClick={()=>setDetailsOpen(true)}>Job details and rates</button></div><h1>{started?'Make it guest-ready.':'You’re on this cleaning.'}</h1><p>{started?'Start cleaning opens your room photos and supplies checklist. The job stays in progress until you submit.':'Your slot is confirmed. Review the unit details, then start when you’re ready.'}</p></header>
   <div className={journey.content}>
    {current.reviewRequired&&<p role="alert" className={journey.attention}>{reviewMessage(current)} Starting and completion are paused until a manager reviews it; your progress is kept.</p>}{!current.reviewRequired&&generalMessage(current)&&<p role="status" className={journey.attention}>{generalMessage(current)}</p>}
    {current.generalCleaning&&<div className={journey.panel}><h2>Now a common-space cleaning</h2><div className={journey.panelRow}><p>Shared areas only</p>{v.generalDeclinable&&<button type="button" className="bloom-button secondary" disabled={busy} onClick={()=>{if(window.confirm('Decline this common-space cleaning?'))onDeclineGeneral();}}>Decline</button>}</div></div>}
    {v.proposals.filter(p=>p.state==='pending').map(p=><div key={p.id} className={journey.panel}><strong>Added room: {p.rooms.join(' & ')}</strong><p>{money(current.management==='private'&&current.myAgreedPayCents!=null?current.myAgreedPayCents:p.oldPoolCents/Math.max(current.activeCleanerCount,1))} → {money(current.management==='private'&&current.myAgreedPayCents!=null?current.myAgreedPayCents:p.newPoolCents/Math.max(current.activeCleanerCount,1))}</p><div className={styles.actions}><button className="bloom-button" disabled={busy||p.myAnswer===true} onClick={()=>onProposal(p.id,true)}>{p.myAnswer===true?'Accepted · Awaiting teammate':'Accept added room'}</button><button className="bloom-button secondary" disabled={busy} onClick={()=>onProposal(p.id,false)}>Decline added room</button></div></div>)}
    {started&&<div className={journey.panel}><h2>When you’re finished</h2><ol>{current.generalCleaning?<><li>Photograph every shared space.</li><li>Report the shared supplies.</li></>:<><li>Photograph every room and shared space.</li><li>Report the supplies for each room and Shared.</li></>}<li>Check maintenance and report issues.</li><li>Rate the guest, then complete the whole cleaning.</li></ol></div>}
    {error!=null&&<ErrorNotice error={error}/>}
    <ReferenceButton onClick={()=>setReferenceOpen(true)}/>
   </div>
   <footer className={journey.footer}>
    {!started?editable&&<button className="bloom-button" disabled={busy||now<Date.parse(current.startAt)} onClick={onStart}>{busy?'Starting…':now<Date.parse(current.startAt)?`${countdown.beforeReminder?'Start reminder in':'Start in'} ${countdown.label}`:<ButtonContent icon={<Icon name="arrow-right"/>}>Start cleaning</ButtonContent>}</button>:live&&<button className="bloom-button" disabled={busy} onClick={onFinish}><ButtonContent icon={<Icon name="arrow-right"/>}>Start cleaning</ButtonContent></button>}
    {current.status==='open'&&<div className={journey.withdrawAction}>{mayWithdraw(current,now)?<button className="bloom-button secondary" disabled={busy} onClick={()=>declines?setWithdrawing(true):onWithdraw()} data-one-line={passesToBackup(current)||undefined}>{withdrawLabel(current)}</button>:<p>For reassignment, contact your admin. Self-withdrawal closes six hours before start.</p>}</div>}
    {withdrawing&&<div className={journey.notes}><label htmlFor="room-withdraw-reason">Reason for declining<textarea id="room-withdraw-reason" required maxLength={1000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label><button className="bloom-button secondary" disabled={busy} onClick={()=>setWithdrawing(false)}>Keep assignment</button><button className="bloom-button" disabled={busy||!reason.trim()} onClick={onWithdraw}>Decline job</button></div>}
   </footer>
  </section></div>
  {referenceOpen&&<JobReferenceDialog propertyName={current.propertyName} step={referenceStep} onStep={setReferenceStep} onClose={()=>setReferenceOpen(false)} access={<RoomAccess rooms={rooms} visit={v}/>} supplies={<><h3><ReferenceIcon supplies/>Supplies at this property</h3><JobSupplies jobId={current.id} compact={false}/></>} maintenance={<><h3>Maintenance</h3><p>Last reported condition · Unreported items have not been checked.</p><JobMaintenance jobId={current.id}/></>}/>}
  {detailsOpen&&<JobDetailsDialog job={current} user={user} started={started} team={team} now={now} onClose={()=>setDetailsOpen(false)}/>}
 </Modal>;
}
