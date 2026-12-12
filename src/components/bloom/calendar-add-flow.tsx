'use client';
import {SelectorPill} from './selector-pill';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {CalendarAddAvailability,CalendarAddCleaning,CalendarAddInput,CalendarAddOptions,CalendarAddProperty,CalendarAddResponse,CalendarAddResult} from '../../contracts/calendar-add';
import {BookingRangePicker,bookingNights,bookingRangeAvailable} from '../ui/booking-range-picker';
import {CleaningCompensationFields} from './cleaning-compensation-fields';
import {Select} from '../ui/select';
import {Input} from '../ui/input';
import {ApiError,request} from './api';
import {ErrorNotice,Icon,Loading,useResource} from './primitives';
import {DatePicker} from './date-picker';
import {LocationDropdown} from './location-dropdown';
import {formatDate,money} from './dates';
import './calendar-add.css';
import {BackButton} from './back-button';

type CleaningScope='unit'|'common_area';
type BuildingOption={key:string;propertyId:string;name:string;isHouse:boolean;unitCount:number;property:CalendarAddProperty};
type Draft={date:string;startTime:string;endTime:string;comments:string;management:'private'|'bloom';capacity:string;amount:string;cleaners:string[];bloomCleaners:string[];individual:Record<string,string>;checkIn:string;checkout:string;note:string;action:'create'|'move';moveId:string;reuseId:string;inStay:boolean;assignedImpact:boolean;another:boolean};

const bookingSyncMessage='To sync these dates automatically, add this property’s Bloom calendar link in Airbnb under Connect calendars. Once connected, Airbnb imports updates on its next calendar refresh. Syncing is not immediate; check Airbnb for urgent bookings.';
const amountCents=(value:string)=>/^\d+(\.\d{1,2})?$/.test(value)?Math.round(Number(value)*100):null;
function formatClock(hhmm:string):string{
 const match=hhmm.match(/^(\d{2}):(\d{2})$/);
 if(!match)return hhmm;
 const hour=Number(match[1]),minute=match[2];
 const suffix=hour>=12?'PM':'AM';
 const twelve=hour%12||12;
 return `${twelve}:${minute} ${suffix}`;
}
function defaults(property:CalendarAddProperty,date:string):Draft{return {date,startTime:property.defaultStartTime,endTime:property.defaultEndTime,comments:'',management:property.management,capacity:String(property.capacity),amount:(property.totalCents/100).toFixed(2),bloomCleaners:[],cleaners:property.teamMembers.filter(member=>member.defaultAssigned).map(member=>member.id),individual:Object.fromEntries(property.teamMembers.map(member=>[member.id,member.individualAmountCents==null?'':(member.individualAmountCents/100).toFixed(2)])),checkIn:date,checkout:'',note:'',action:'create',moveId:'',reuseId:'',inStay:false,assignedImpact:false,another:false};}
export function CalendarDayHeading({date,onAdd}:{date:string;onAdd:()=>void}){return <div className="calendar-day-heading"><h2>{formatDate(date)}</h2><button type="button" className="bloom-button secondary" data-calendar-add onClick={onAdd}>+ Add</button></div>;}
export function CalendarCleaningSummary({cleaning}:{cleaning:CalendarAddCleaning}){return <div className="calendar-add-cleaning-summary"><strong>{cleaning.propertyName}</strong><p>{formatDate(cleaning.date)} · {cleaning.startTime}–{cleaning.endTime} · {cleaning.timezone}</p><p>{cleaning.management==='bloom'?'Bloom manages and pays the cleaners':'Owner-managed cleaning'} · {cleaning.status}</p>{!!cleaning.assignedCleaners.length&&<p>Assigned: {cleaning.assignedCleaners.map(person=>person.name).join(', ')}</p>}</div>;}

export function CalendarAddFlow({active,date,initialPropertyId='',hub,onBack,onCreated,onBusyChange,onViewDate}:{active:boolean;date:string;initialPropertyId?:string;hub?:'admin'|'owner';onBack:()=>void;onCreated:(result:CalendarAddResult)=>void;onBusyChange?:(busy:boolean)=>void;onViewDate?:(date:string)=>void}){
 const [step,setStep]=useState<'type'|'cleaningKind'|'unit'|'details'|'review'|'success'>('type');
 const [kind,setKind]=useState<'cleaning'|'booking'>('cleaning');
 const [cleaningScope,setCleaningScope]=useState<CleaningScope>('unit');
 const [propertyId,setPropertyId]=useState(initialPropertyId);
 const [buildingSearch,setBuildingSearch]=useState('');
 const [openTile,setOpenTile]=useState<'window'|'cleaners'|'pay'|'instructions'|null>(null);
 const [drafts,setDrafts]=useState<Record<string,Draft>>({});
 const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(),[conflict,setConflict]=useState(''),[result,setResult]=useState<CalendarAddResult>(),[reviewToken,setReviewToken]=useState('');
 const lock=useRef(false),receipt=useRef<{signature:string;key:string}|null>(null),heading=useRef<HTMLDivElement>(null);
 const options=useResource(useCallback((signal:AbortSignal)=>request<CalendarAddOptions>('/calendar/add/options',{signal}),[]));
 const [unitAvailability,setUnitAvailability]=useState<Record<string,{stayLabel?:string;error?:string}>>({});
 const commonArea=kind==='cleaning'&&cleaningScope==='common_area';

 const buildings=useMemo<BuildingOption[]>(()=>{
  const list=options.data?.properties??[];
  const map=new Map<string,BuildingOption>();
  for(const unit of list){
   if(unit.houseId){
    const key=`house:${unit.houseId}`;
    const existing=map.get(key);
    if(existing)existing.unitCount+=1;
    else map.set(key,{key,propertyId:unit.id,name:unit.houseName||unit.houseAddress||unit.name,isHouse:true,unitCount:1,property:unit});
   }else{
    map.set(`unit:${unit.id}`,{key:`unit:${unit.id}`,propertyId:unit.id,name:unit.name,isHouse:false,unitCount:1,property:unit});
   }
  }
  return [...map.values()].sort((a,b)=>(a.isHouse===b.isHouse?a.name.localeCompare(b.name):a.isHouse?-1:1));
 },[options.data]);

 const filteredBuildings=useMemo(()=>buildings.filter(b=>b.name.toLowerCase().includes(buildingSearch.trim().toLowerCase())),[buildings,buildingSearch]);

 useEffect(()=>{
  if(!active||step!=='unit'||commonArea||!options.data)return;
  const controller=new AbortController();setUnitAvailability({});
  const properties=options.data.properties;
  let cursor=0;
  async function worker(){while(cursor<properties.length&&!controller.signal.aborted){const unit=properties[cursor++];try{
   const result=await request<CalendarAddAvailability>(`/calendar/add/availability?${new URLSearchParams({propertyId:unit.id,from:date,to:date})}`,{signal:controller.signal});
   const stay=result.stays.find(stay=>stay.startDate<=date&&date<stay.endDate);
   if(!controller.signal.aborted)setUnitAvailability(current=>({...current,[unit.id]:stay?{stayLabel:stay.label}:{}}));
  }catch{if(!controller.signal.aborted)setUnitAvailability(current=>({...current,[unit.id]:{error:'Availability could not be checked. Select this unit to retry before saving.'}}));}}}
  void Promise.all(Array.from({length:Math.min(4,properties.length)},()=>worker()));
  return()=>controller.abort();
 },[active,step,commonArea,options.data,date]);

 const property=options.data?.properties.find(item=>item.id===propertyId);
 const selectedBuilding=property?buildings.find(b=>property.houseId?b.key===`house:${property.houseId}`:b.propertyId===property.id):undefined;
 const draft=property?(drafts[propertyId]??defaults(property,date)):undefined;
 const year=new Date().getUTCFullYear();const from=`${year-2}-01-01`,to=`${year+3}-01-01`;
 const availability=useResource(useCallback((signal:AbortSignal)=>propertyId?request<CalendarAddAvailability>(`/calendar/add/availability?${new URLSearchParams({propertyId,from,to})}`,{signal}):Promise.resolve(null),[propertyId,from,to]));
 const fresh=availability.data?.propertyId===propertyId&&!availability.loading&&!availability.error?availability.data:null;
 const update=(patch:Partial<Draft>)=>{if(property)setDrafts(current=>({...current,[propertyId]:{...(current[propertyId]??defaults(property,date)),...patch}}));setConflict('');};
 useEffect(()=>{if(active)heading.current?.focus({preventScroll:true});},[step,active]);
 useEffect(()=>{if(step!=='details')setOpenTile(null);},[step]);

 const existing=fresh?.cleanings.filter(item=>item.status!=='cancelled')??[];
 const relevant=commonArea?[]:existing.filter(item=>item.date===draft?.date);
 const eligible=commonArea?[]:existing.filter(item=>item.eligibleToMove);
 const moved=eligible.find(item=>item.id===draft?.moveId);
 const stays=commonArea?[]:(fresh?.stays.filter(stay=>!!draft&&stay.startDate<=draft.date&&stay.endDate>draft.date)??[]);
 const checkoutJobs=existing.filter(item=>item.date===draft?.checkout);
 const reuse=checkoutJobs.find(item=>item.id===draft?.reuseId&&item.eligibleForCheckout);
 const canAssignBloom=hub==='owner'?false:!!property?.canAssignBloom;
 const approval=!!property&&draft?.management==='bloom'&&!property.bloomApproved&&!canAssignBloom;
 const privateMode=draft?.management==='private';
 const total=draft?amountCents(draft.amount):null;
 const individualValid=!!draft&&(!draft.cleaners.some(id=>!!draft.individual[id])||draft.cleaners.every(id=>(amountCents(draft.individual[id]??'')??0)>0));
 const staffingValid=!!draft&&Number.isInteger(Number(draft.capacity))&&Number(draft.capacity)>=1&&Number(draft.capacity)<=20&&draft.cleaners.length<=Number(draft.capacity)&&total!==null&&total>=20&&total<=100000000&&individualValid;
 const windowValid=!!draft&&/^\d{2}:\d{2}$/.test(draft.startTime)&&/^\d{2}:\d{2}$/.test(draft.endTime)&&draft.endTime>draft.startTime;
 const valid=!!property&&!!draft&&!!fresh&&(kind==='booking'?bookingRangeAvailable(draft.checkIn,draft.checkout,fresh.stays)&&(checkoutJobs.length?(!!reuse&&fresh.checkoutResolutions.includes('reuse')&&(!reuse.assignedCleaners.length||draft.assignedImpact))||(draft.reuseId==='additional'&&fresh.checkoutResolutions.includes('additional')):fresh.checkoutResolutions.includes('create')):!!draft.date&&windowValid&&(commonArea||!stays.length||draft.inStay)&&(draft.action==='move'?!!moved&&(!moved.assignedCleaners.length||draft.assignedImpact):(commonArea||!relevant.length||draft.another)&&(!privateMode?draft.bloomCleaners.length<=2:staffingValid)&&(!approval||property.bloomAvailable)));

 function back(){
  setError(undefined);setConflict('');
  if(step==='type')onBack();
  else if(step==='cleaningKind')setStep('type');
  else if(step==='unit')setStep(kind==='cleaning'?'cleaningKind':'type');
  else setStep(step==='review'?'details':'unit');
 }

 function buildInput():CalendarAddInput|null{
  if(!valid||!draft||!property)return null;
  const fallbackRate=Math.max(20,property.soloRateCents??property.totalCents??7500);
  return kind==='booking'?{kind,propertyId,checkIn:draft.checkIn,checkout:draft.checkout,note:draft.note,assignedImpactAcknowledged:draft.assignedImpact,checkoutResolution:draft.reuseId==='additional'?{action:'additional'}:reuse?{action:'reuse',cleaningId:reuse.id,expectedVersion:reuse.version}:{action:'create'}}:{kind,cleaningScope,propertyId,action:commonArea?'create':draft.action,date:draft.date,startTime:draft.startTime,endTime:draft.endTime,comments:draft.comments,management:draft.action==='move'&&moved?moved.management:draft.management,capacity:draft.action==='move'?property.capacity:privateMode?Number(draft.capacity):2,totalCents:draft.action==='move'?Math.max(20,property.totalCents):privateMode?total!:fallbackRate,cleaners:draft.action==='move'?[]:privateMode?draft.cleaners.map(id=>({id,individualAmountCents:amountCents(draft.individual[id]??'')})):draft.bloomCleaners.map(id=>({id,individualAmountCents:null})),...(moved&&draft.action==='move'?{existingCleaningId:moved.id,expectedVersion:moved.version}:{}),additionalAcknowledged:commonArea||draft.another,inStayAcknowledged:commonArea||draft.inStay,assignedImpactAcknowledged:draft.assignedImpact};
 }

 async function review(){const input=buildInput();if(!input||lock.current)return;lock.current=true;setBusy(true);onBusyChange?.(true);setError(undefined);setReviewToken('');
  try{const response=await request<{reviewToken:string}|{status:'conflict';message:string}>('/calendar/add/review',{body:input});if('status' in response){setConflict(response.message);availability.reload();return;}setReviewToken(response.reviewToken);setStep('review');}catch(failure){if(failure instanceof ApiError&&failure.code==='CONFLICT'){setConflict(failure.message);availability.reload();setStep('details');}else setError(failure);}finally{lock.current=false;setBusy(false);onBusyChange?.(false);}
 }

 async function save(){const prepared=buildInput();if(!prepared||!reviewToken||lock.current)return;const input={...prepared,reviewToken};
  lock.current=true;setBusy(true);onBusyChange?.(true);setError(undefined);setConflict('');const signature=JSON.stringify(input);if(receipt.current?.signature!==signature)receipt.current={signature,key:crypto.randomUUID()};
  try{const response=await request<CalendarAddResponse>('/calendar/add',{body:input,key:receipt.current.key});if(response.status==='conflict'){setConflict(response.message);availability.reload();setStep('details');return;}receipt.current=null;setResult(response);setStep('success');onCreated(response);}catch(failure){if(failure instanceof ApiError&&failure.code==='CONFLICT'){setConflict(failure.message);availability.reload();setStep('details');}else setError(failure);}finally{lock.current=false;setBusy(false);onBusyChange?.(false);}
 }

 const finalLabel=kind==='booking'?'Add booking':draft?.action==='move'?'Move cleaning':approval?'Request Bloom cleaning':'Create cleaning';
 const displayTitle=commonArea&&selectedBuilding?selectedBuilding.name:property?.name??'';
 const effectiveSoloCents=property&&canAssignBloom?(commonArea&&property.commonPricing?.poolCents!=null?property.commonPricing.poolCents:property.soloRateCents):null;
 const assignedCount=draft?(privateMode?draft.cleaners.length:draft.bloomCleaners.length):0;
 const effectiveCapacity=draft?(privateMode?Number(draft.capacity)||1:2):2;
 const stepMeta=step==='type'?formatDate(date):step==='cleaningKind'?formatDate(date):step==='unit'?`1 of 3 · ${commonArea?'Choose property':kind==='cleaning'?'Choose unit':'Choose listing'}`:step==='details'?'2 of 3 · Details':step==='review'?'3 of 3 · Review':'Saved in Bloom';
 const stepHeading=step==='type'?'What would you like to add?':step==='cleaningKind'?'What kind of cleaning?':step==='success'?(result?.status==='requested'?'Bloom cleaning requested':result?.status==='moved'?'Cleaning moved':kind==='booking'?'Booking added':'Cleaning created'):step==='unit'?(commonArea?'Which building?':kind==='cleaning'?'Choose a unit':'Choose a listing'):step==='review'?'Review your details':kind==='cleaning'?null:'Booking dates';
 const noteIcon=<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>;

 return <section className="calendar-add" hidden={!active} aria-label="Add to calendar">
  {step!=='success'&&<BackButton className="calendar-add-back" disabled={busy} onClick={back}>Back{step==='type'?' to day':''}</BackButton>}
  <div className="calendar-add-heading" tabIndex={-1} ref={heading}>
   <p className="calendar-add-step">{stepMeta}</p>
   {stepHeading&&<h2>{stepHeading}</h2>}
  </div>

  {step==='type'?<div className="calendar-add-cards">{(['cleaning','booking'] as const).map(type=><button key={type} type="button" className="calendar-add-choice" onClick={()=>{setKind(type);setStep(type==='cleaning'?'cleaningKind':'unit');}}><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">{type==='cleaning'?<><path d="m15 3-5 10M8 12l5 3-4 6-7-4 6-5Z"/><path d="m18 7 1-3 1 3 3 1-3 1-1 3-1-3-3-1Z"/></>:<><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 2v6m10-6v6M3 11h18m-13 4h3m2 0h3"/></>}</svg><strong>{type==='cleaning'?'Cleaning':'Booking'}</strong></button>)}</div>

  :step==='cleaningKind'?<>
   <div className="calendar-add-kind-list" role="radiogroup" aria-label="Kind of cleaning">
    <button type="button" role="radio" aria-checked={cleaningScope==='unit'} className="calendar-add-kind-card" onClick={()=>setCleaningScope('unit')}>
     <span className="calendar-add-kind-icon"><Icon name="door" size={20}/></span>
     <span className="calendar-add-kind-meta"><strong>Unit turnover</strong><span>Clean one listing after a guest checks out</span></span>
     <span className="calendar-add-kind-arrow" aria-hidden="true"><Icon name="right" size={18}/></span>
    </button>
    <button type="button" role="radio" aria-checked={cleaningScope==='common_area'} className="calendar-add-kind-card" onClick={()=>setCleaningScope('common_area')}>
     <span className="calendar-add-kind-icon" data-accent="pink"><Icon name="house" size={20}/></span>
     <span className="calendar-add-kind-meta"><strong>Common-area clean</strong><span>Clean shared spaces across a whole property</span></span>
     <span className="calendar-add-kind-arrow" aria-hidden="true"><Icon name="right" size={18}/></span>
    </button>
   </div>
   <div className="calendar-add-actions calendar-add-actions-end"><button type="button" className="bloom-button" onClick={()=>{if(cleaningScope==='common_area'&&property?.houseId){const b=buildings.find(item=>item.key===`house:${property.houseId}`);if(b)setPropertyId(b.propertyId);}setStep('unit');}}>Continue</button></div>
  </>

  :step==='success'?<><div className="calendar-add-success" role="status"><p>{result?.status==='requested'?'Your request is saved. Bloom will review it; this cleaning stays owner-managed until accepted.':kind==='booking'?'Your direct booking and checkout cleaning are saved.':'Your cleaning is saved with the details shown.'}</p>{result&&<p>{displayTitle} · {formatDate(result.date)}</p>}{kind==='booking'&&<p>{bookingSyncMessage}</p>}</div><button type="button" className="bloom-button" onClick={()=>{if(result)onViewDate?.(result.date);setStep('type');setResult(undefined);setDrafts({});onBack();}}>Return to calendar day</button></>

  :options.loading?<Loading/>:options.error?<ErrorNotice error={options.error} retry={options.reload}/>:<>
   {step==='unit'?(commonArea?<>
    <Input type="search" aria-label="Search buildings" placeholder="Search buildings…" value={buildingSearch} onChange={event=>setBuildingSearch(event.target.value)}/>
    <div className="calendar-add-building-list" role="radiogroup" aria-label="Choose building">
     {filteredBuildings.map(building=>{
      const chosen=selectedBuilding?.key===building.key;
      return <button key={building.key} type="button" role="radio" aria-checked={chosen} className="calendar-add-building-card" onClick={()=>{if(chosen){setStep('details');return;}setPropertyId(building.propertyId);setError(undefined);setConflict('');}}>
       <span className="calendar-add-kind-icon" data-accent={chosen?'pink':undefined}><Icon name="house" size={20}/></span>
       <span className="calendar-add-kind-meta">
        <span className="calendar-add-building-line"><strong>{building.name}</strong>{building.isHouse&&<span className="calendar-add-pill">HOUSE</span>}</span>
        <span>{building.isHouse?`${building.unitCount} ${building.unitCount===1?'unit':'units'} · shared spaces`:'Whole unit'}</span>
       </span>
       {chosen
        ?<span className="calendar-add-continue-arrow" aria-label={`Continue with ${building.name}`}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg></span>
        :<span className="calendar-add-radio" aria-hidden="true"/>}
      </button>;
     })}
     {!filteredBuildings.length&&<p className="calendar-add-empty">No buildings found.</p>}
    </div>
   </>:<>
    <LocationDropdown label={kind==='cleaning'?'Choose unit':'Choose listing'} placeholder="Select a listing" searchLabel="Search listings" emptyLabel="No listings found." value={propertyId} locations={(options.data?.properties??[]).map(unit=>{
     const status=unitAvailability[unit.id];
     const stayLabel=status?.stayLabel;
     const bookingBlocked=kind==='booking'&&!!stayLabel;
     return {...unit,badge:kind==='cleaning'&&stayLabel?`In-stay · ${stayLabel}`:undefined,unavailableReason:bookingBlocked?`Unavailable on ${formatDate(date)} (${stayLabel}).`:status?.error,disabled:bookingBlocked};
    })} onValueChange={value=>{setPropertyId(value);setError(undefined);setConflict('');}}/>
    {property&&<p>{property.timezone} · {property.management==='bloom'?'Bloom-managed':'Owner-managed'}</p>}
    {!options.data?.properties.length&&<p>Add a listing before creating a booking or cleaning.</p>}
    <div className="calendar-add-actions calendar-add-actions-end"><button type="button" className="bloom-button" disabled={!property||(kind==='booking'&&!!unitAvailability[propertyId]?.stayLabel)} onClick={()=>setStep('details')}>Continue</button></div>
   </>)
   :property&&draft&&<>
    {kind==='booking'&&<div className="calendar-add-card calendar-add-summary"><strong>{property.name}</strong><small>All dates and times are in {property.timezone}.</small></div>}
    {availability.loading?<p role="status">Checking stays and cleanings…</p>:availability.error?<div className="calendar-add-error"><p>Availability could not be checked. Your details are still here.</p><ErrorNotice error={availability.error} retry={availability.reload}/></div>:null}
    {conflict&&<div className="calendar-add-warning" role="alert"><strong>These details need another look</strong><p>{conflict}</p></div>}
    <fieldset disabled={busy}>
    {step==='details'&&kind==='booking'?<><BookingRangePicker value={{checkIn:draft.checkIn,checkout:draft.checkout}} onChange={value=>update({...value,reuseId:''})} initialDate={date} unavailable={fresh?.stays??[]} timezone={property.timezone} disabled={!fresh}/><label>Internal note (optional)<textarea value={draft.note} maxLength={2000} onChange={event=>update({note:event.target.value})}/></label>{!!checkoutJobs.length&&<div className="calendar-add-warning"><h3>There is already a checkout cleaning</h3>{checkoutJobs.map(job=><label className="bloom-check" key={job.id}><input type="radio" name="checkout-cleaning" disabled={!job.eligibleForCheckout||!fresh?.checkoutResolutions.includes('reuse')} checked={draft.reuseId===job.id} onChange={()=>update({reuseId:job.id,assignedImpact:false})}/><span>{formatDate(job.date)} · {job.startTime}–{job.endTime} · {job.management==='bloom'?'Bloom-managed':'Owner-managed'} · {job.status}</span></label>)}{fresh?.checkoutResolutions.includes('additional')&&<label className="bloom-check"><input type="radio" name="checkout-cleaning" checked={draft.reuseId==='additional'} onChange={()=>update({reuseId:'additional',assignedImpact:false})}/>Add a separate checkout cleaning, keeping the existing cleaning unchanged.</label>}{reuse&&reuse.assignedCleaners.length>0&&<label className="bloom-check"><input type="checkbox" checked={draft.assignedImpact} onChange={event=>update({assignedImpact:event.target.checked})}/>I understand this booking will use the cleaning assigned to {reuse.assignedCleaners.map(person=>person.name).join(', ')}.</label>}{!checkoutJobs.some(job=>job.eligibleForCheckout)&&!fresh?.checkoutResolutions.includes('additional')&&<p>This checkout date needs attention before a booking can be added. Choose a different checkout date.</p>}</div>}</>

    :step==='details'&&kind==='cleaning'?<div className="calendar-add-details-shell">
     <div className="calendar-add-details-title">
      <h2>{displayTitle}</h2>
      <span className="calendar-add-pill">{commonArea?'COMMON AREA':'UNIT TURNOVER'}</span>
     </div>

     {commonArea&&<div className="calendar-add-scope-bar">
      <span className="calendar-add-scope-icon"><Icon name="house" size={16}/></span>
      <span>{selectedBuilding?.isHouse?`Shared spaces · whole building (covers all ${selectedBuilding.unitCount} units’ common areas)`:'Shared spaces · whole property'}</span>
     </div>}

     <div className="calendar-add-tiles">
      <button type="button" className="calendar-add-tile" aria-expanded={openTile==='window'} onClick={()=>setOpenTile(t=>t==='window'?null:'window')}>
       <span className="calendar-add-tile-label">Window</span>
       <strong>{formatClock(draft.startTime)} – {formatClock(draft.endTime)}</strong>
       <span className="calendar-add-tile-sub">{formatDate(draft.date)}</span>
      </button>

      <button type="button" className="calendar-add-tile" aria-expanded={openTile==='cleaners'} onClick={()=>setOpenTile(t=>t==='cleaners'?null:'cleaners')}>
       <span className="calendar-add-tile-label">Cleaners</span>
       <strong className="calendar-add-tile-accent">{assignedCount} / {effectiveCapacity} assigned</strong>
       <span className="calendar-add-tile-sub">{privateMode?'Owner-managed':'Bloom-managed'}</span>
      </button>

      {!privateMode&&canAssignBloom&&effectiveSoloCents!=null&&<>
       <div className="calendar-add-tile calendar-add-tile-static">
        <span className="calendar-add-tile-label">Pay · solo</span>
        <strong>{money(effectiveSoloCents)}</strong>
       </div>
       <div className="calendar-add-tile calendar-add-tile-static">
        <span className="calendar-add-tile-label">Pay · shared</span>
        <strong>{money(effectiveSoloCents/2)}</strong>
       </div>
      </>}

      {!privateMode&&!canAssignBloom&&commonArea&&property.commonPricing?.hostCents!=null&&<div className="calendar-add-tile calendar-add-tile-static calendar-add-tile-wide">
       <span className="calendar-add-tile-label">Charge</span>
       <strong>{money(property.commonPricing.hostCents)}</strong>
      </div>}

      {privateMode&&<button type="button" className="calendar-add-tile calendar-add-tile-wide" aria-expanded={openTile==='pay'} onClick={()=>setOpenTile(t=>t==='pay'?null:'pay')}>
       <span className="calendar-add-tile-label">Team compensation</span>
       <strong>{total!=null?money(total):'Set amount'}</strong>
      </button>}
     </div>

     {openTile==='window'&&<div className="calendar-add-card">
      <DatePicker label="Cleaning date" value={draft.date} onChange={value=>update({date:value,inStay:false,another:false,assignedImpact:false})}/>
      <div className="calendar-add-fields"><label>Window starts<input type="time" required value={draft.startTime} onChange={event=>update({startTime:event.target.value,assignedImpact:false})}/></label><label>Window ends<input type="time" required value={draft.endTime} onChange={event=>update({endTime:event.target.value,assignedImpact:false})}/></label></div>
      {!windowValid&&<p role="status">Choose an end time after the start time on the same day.</p>}
     </div>}

     {openTile==='cleaners'&&draft.action==='create'&&<div className="calendar-add-card">
      <label className="bloom-check"><input type="checkbox" checked={!privateMode} disabled={(!property.bloomAvailable&&privateMode)||(!privateMode&&!property.privatePayerName)} onChange={event=>update({management:event.target.checked?'bloom':'private'})}/>Bloom is managing the cleaning</label>
      {!property.bloomAvailable&&<p>Bloom service is not available for this listing.</p>}
      {!privateMode&&canAssignBloom&&<fieldset><legend>Assign Bloom cleaners</legend>{property.bloomCleaners.map(member=><label className="bloom-check" key={member.id}><input type="checkbox" checked={draft.bloomCleaners.includes(member.id)} onChange={event=>update({bloomCleaners:event.target.checked?[...draft.bloomCleaners,member.id]:draft.bloomCleaners.filter(id=>id!==member.id)})}/>{member.name}</label>)}</fieldset>}
      {privateMode&&<>
       {property.teamMembers.map(member=><div className="calendar-add-card" key={member.id}><label className="bloom-check"><input type="checkbox" checked={draft.cleaners.includes(member.id)} onChange={event=>update({cleaners:event.target.checked?[...draft.cleaners,member.id]:draft.cleaners.filter(id=>id!==member.id)})}/>{member.name}</label>{draft.cleaners.includes(member.id)&&<label>Individual amount for {member.name} (USD, optional)<input inputMode="decimal" disabled={!property.canEditPrivateCompensation} value={draft.individual[member.id]??''} onChange={event=>update({individual:{...draft.individual,[member.id]:event.target.value}})}/></label>}</div>)}
       {!property.teamMembers.length&&<p>No accepted team members yet.</p>}
      </>}
     </div>}

     {openTile==='pay'&&privateMode&&draft.action==='create'&&<div className="calendar-add-card">
      <CleaningCompensationFields className="calendar-add-fields" capacity={draft.capacity} amount={draft.amount} disabled={!property.canEditPrivateCompensation} onCapacityChange={value=>update({capacity:value})} onAmountChange={value=>update({amount:value})}/>
      {!staffingValid&&<p role="status">Check the capacity, total amount, and each selected cleaner’s amount.</p>}
     </div>}

     {draft.action==='create'&&<div className="calendar-add-instructions-tile">
      <button type="button" className="calendar-add-instructions-head" aria-expanded={openTile==='instructions'} onClick={()=>setOpenTile(t=>t==='instructions'?null:'instructions')}>
       <span className="calendar-add-instructions-left">{noteIcon}<strong>Instructions</strong></span>
       <span className="calendar-add-instructions-preview">{draft.comments.trim()||'Add instructions'}</span>
      </button>
      {openTile==='instructions'&&<div className="calendar-add-instructions-body"><textarea aria-label="Instructions" maxLength={2000} placeholder="Lobby, stairwell, exterior" value={draft.comments} onChange={event=>update({comments:event.target.value})}/></div>}
     </div>}

     {!commonArea&&(!!relevant.length||!!stays.length||!!eligible.length)&&<div className="calendar-add-card"><h3>Existing stays and cleanings</h3>{stays.map(stay=><p key={stay.id}>{stay.label} · {formatDate(stay.startDate)} – {formatDate(stay.endDate)}</p>)}{relevant.map(job=><CalendarCleaningSummary key={job.id} cleaning={job}/>)}<label className="bloom-check"><input type="radio" name="cleaning-action" checked={draft.action==='create'&&(!relevant.length||draft.another)} onChange={()=>update({action:'create',another:true})}/>Add another cleaning</label>{!!eligible.length&&<><label className="bloom-check"><input type="radio" name="cleaning-action" checked={draft.action==='move'} onChange={()=>update({action:'move',moveId:eligible.length===1?eligible[0].id:draft.moveId,assignedImpact:false})}/>Move existing cleaning</label>{draft.action==='move'&&<label>Cleaning to move<Select value={draft.moveId} onChange={event=>update({moveId:event.target.value,assignedImpact:false})}><option value="">Choose a cleaning</option>{eligible.map(job=><option key={job.id} value={job.id}>{formatDate(job.date)} · {job.startTime}–{job.endTime} · {job.assignedCleaners.length} assigned</option>)}</Select></label>}</>}</div>}
     {draft.action==='move'&&moved&&<div className="calendar-add-warning"><h3>Move this cleaning</h3><CalendarCleaningSummary cleaning={moved}/><p>Proposed: {formatDate(draft.date)} · {draft.startTime}–{draft.endTime}</p>{!!moved.assignedCleaners.length&&<label className="bloom-check"><input type="checkbox" checked={draft.assignedImpact} onChange={event=>update({assignedImpact:event.target.checked})}/>I understand the assigned cleaners are affected.</label>}</div>}
     {!commonArea&&!!stays.length&&<div className="calendar-add-warning"><p>This date is during a guest stay.</p><label className="bloom-check"><input type="checkbox" checked={draft.inStay} onChange={event=>update({inStay:event.target.checked})}/>I intend to schedule an in-stay cleaning.</label></div>}
     {!windowValid&&openTile!=='window'&&<p role="status">Choose an end time after the start time on the same day.</p>}
    </div>

    :step==='review'?<div className="calendar-add-card"><dl><dt>{commonArea?'Building':'Listing'}</dt><dd>{displayTitle}</dd>{kind==='booking'?<><dt>Check-in</dt><dd>{formatDate(draft.checkIn)}</dd><dt>Checkout</dt><dd>{formatDate(draft.checkout)} · exclusive</dd><dt>Nights</dt><dd>{bookingNights(draft.checkIn,draft.checkout)}</dd><dt>Internal note</dt><dd>{draft.note||'None'}</dd><dt>Checkout cleaning</dt><dd>{reuse?'Use existing cleaning':draft.reuseId==='additional'?'Add a separate checkout cleaning':'Create checkout cleaning'} · {formatDate(draft.checkout)}<br/>{(reuse?.management??property.management)==='bloom'?'Bloom manages and pays the cleaners':`${property.privatePayerName??'The owner'} manages and pays the cleaners`}</dd></>:<><dt>Type</dt><dd>{commonArea?'Common-area clean':'Unit turnover'}</dd>{draft.action==='move'&&moved&&<><dt>Original date</dt><dd>{formatDate(moved.date)} · {moved.startTime}–{moved.endTime}</dd></>}<dt>{draft.action==='move'?'Proposed date':'Cleaning date'}</dt><dd>{formatDate(draft.date)} · {formatClock(draft.startTime)}–{formatClock(draft.endTime)}</dd><dt>Management</dt><dd>{draft.action==='move'&&moved?(moved.management==='bloom'?'Bloom':'Owner-managed'):privateMode?property.privatePayerName??'Owner-managed':approval?'Pending Bloom approval':'Bloom'}</dd><dt>Instructions</dt><dd>{draft.action==='move'?'Existing comments are kept':draft.comments||'None'}</dd>{draft.action==='create'&&(privateMode||canAssignBloom)&&<><dt>Compensation</dt><dd>{privateMode?(draft.cleaners.some(id=>!!draft.individual[id])?'Individual amounts':`${money(total??0)} total`):effectiveSoloCents!=null?`${money(effectiveSoloCents)} solo · ${money(effectiveSoloCents/2)} shared`:'Standard Bloom rate'}</dd></>}{draft.action==='create'&&<><dt>Assigned cleaners</dt><dd>{privateMode?draft.cleaners.map(id=>`${property.teamMembers.find(member=>member.id===id)?.name??'Cleaner'}${draft.individual[id]?` · ${money(amountCents(draft.individual[id])??0)}`:''}`).join(', ')||'Open for staffing':draft.bloomCleaners.map(id=>property.bloomCleaners.find(member=>member.id===id)?.name).join(', ')||'Bloom arranges staffing'}</dd></>}{stays.length>0&&<><dt>In-stay</dt><dd>Confirmed</dd></>}</>}</dl></div>:null}
    </fieldset>
    {kind==='booking'&&<p>{bookingSyncMessage}</p>}
    {!!error&&<ErrorNotice error={error}/>}
    <div className="calendar-add-actions calendar-add-actions-end">{step==='details'?<button type="button" className="bloom-button" disabled={!valid||busy} onClick={()=>void review()}>{busy?'Checking details…':kind==='cleaning'?'Review cleaning':'Review booking'}</button>:<button type="button" className="bloom-button" disabled={!valid||busy} onClick={()=>void save()}>{busy?'Saving…':finalLabel}</button>}</div>
   </>}
  </>}
 </section>;
}

export function CalendarTypeToggle({value,onChange}:{value:'cleanings'|'bookings';onChange:(value:'cleanings'|'bookings')=>void}){
 return <SelectorPill className="calendar-type-toggle" role="group" aria-label="Calendar contents">{(['cleanings','bookings'] as const).map(type=><button type="button" key={type} className={`vt-btn${value===type?' active':''}`} aria-pressed={value===type} onClick={()=>onChange(type)}>{type==='cleanings'?'Cleanings':'Bookings'}</button>)}</SelectorPill>;
}
