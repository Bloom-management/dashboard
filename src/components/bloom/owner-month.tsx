'use client';
import { useMemo, useState } from 'react';
import { Tooltip } from '@base-ui/react/tooltip';
import type {CalendarAddCleaning,CalendarAddResult} from '../../contracts/calendar-add';
import type { OwnerCalendarBlock } from '../../contracts';
import { BookingCalendar, calendarDate, calendarValue } from '../ui/calendar';
import { ownerPropertyColor } from './owner-colors';
import {CleaningReport} from './cleaning-report';
import { Icon, Modal } from './primitives';
import { formatDate } from './dates';
import {CleanerDayDialog} from './cleaner-day-dialog';
import {OwnerJob} from './owner-job';
import {activeReview,reviewLabel} from './checkout-change';
import type {CleanerJob} from '../../contracts';

/** The shared job record the server sends with each owner cleaning; a bare stand-in for older responses. */
function jobOf(c:CalendarAddCleaning):CleanerJob{
 if(c.job)return c.job;
 return {id:c.id,propertyId:c.propertyId,propertyName:c.propertyName,cityId:'',checkoutDate:c.date,startAt:`${c.date}T00:00:00Z`,endAt:`${c.date}T00:00:00Z`,timezone:c.timezone,status:c.status,reviewRequired:false,version:c.version,soloRateCents:0,sharedRateCents:0,activeCleanerCount:c.assignedCleaners.length,myAssignmentId:null,myCompletedPayCents:null,management:c.management,houseId:c.houseId??null,changes:[]};
}

/** Allocate lanes per week so a stay never jumps rows within a week. Ends are exclusive. */
export function ownerWeekSegments(month:string,blocks:OwnerCalendarBlock[]) {
 const first=calendarDate(month);const last=new Date(first);last.setUTCMonth(last.getUTCMonth()+1);
 const weeks=new Map<string,{block:OwnerCalendarBlock;start:string;days:number;lane:number;continuesBefore:boolean;continuesAfter:boolean}[]>();
 const cursor=new Date(first);cursor.setUTCDate(cursor.getUTCDate()-cursor.getUTCDay());
 for(let week=0;week<6;week++){
  const end=new Date(cursor);end.setUTCDate(end.getUTCDate()+7);
  const startValue=calendarValue(cursor),endValue=calendarValue(end);
  const visibleStart=startValue<calendarValue(first)?calendarValue(first):startValue;
  const visibleEnd=endValue>calendarValue(last)?calendarValue(last):endValue;
  const lanes:string[]=[];
  const segments=[];
  for(const block of [...blocks].sort((a,b)=>a.startDate.localeCompare(b.startDate)||b.endDate.localeCompare(a.endDate)||a.id.localeCompare(b.id))){
   const effectiveEnd=block.endDate===block.startDate?calendarValue(new Date(calendarDate(block.startDate).getTime()+86400000)):block.endDate;
   const start=block.startDate>visibleStart?block.startDate:visibleStart;
   const finish=effectiveEnd<visibleEnd?effectiveEnd:visibleEnd;
   if(start>=finish)continue;
   let lane=lanes.findIndex(end=>end<=start);if(lane<0)lane=lanes.length;lanes[lane]=finish;
   segments.push({block,start,days:(calendarDate(finish).getTime()-calendarDate(start).getTime())/86400000,lane,continuesBefore:block.startDate<start,continuesAfter:effectiveEnd>finish});
  }
  weeks.set(startValue,segments);cursor.setUTCDate(cursor.getUTCDate()+7);
 }
 return weeks;
}
export function OwnerMonth({admin=false,calendarType='bookings',month,blocks:allBlocks,onSelect,day,onDayChange,cleanings:allCleanings=[],onCleaningChanged,initialPropertyId,onCreated,onViewDate}:{admin?:boolean;calendarType?:'cleanings'|'bookings';cleanings?:CalendarAddCleaning[];onCleaningChanged?:()=>void;initialPropertyId?:string;onCreated?:(result:CalendarAddResult)=>void;onViewDate?:(date:string)=>void;month:string;blocks:OwnerCalendarBlock[];onSelect:(block:OwnerCalendarBlock)=>void;day?:string|null;onDayChange?:(day:string|null)=>void}) {
 const [reportJob,setReportJob]=useState<string|null>(null);
 // Cancelled cleanings leave the grid and the day list; the day dialog keeps them in a collapsed section.
 const cleanings=useMemo(()=>allCleanings.filter(job=>job.status!=='cancelled'),[allCleanings]);
 const blocks=useMemo(()=>calendarType==='bookings'?allBlocks:[],[calendarType,allBlocks]);
 const [selectedJobId,setSelectedJobId]=useState<string|null>(null);
 const [localDay,setLocalDay]=useState<string|null>(null);
 const selectedDay=day===undefined?localDay:day;const setSelectedDay=onDayChange??setLocalDay;
 const dayBlocks=selectedDay?blocks.filter(block=>block.startDate<=selectedDay&&(block.endDate>selectedDay||(block.startDate===selectedDay&&block.endDate===selectedDay))):[];
 const weeks=useMemo(()=>ownerWeekSegments(month,allBlocks),[month,allBlocks]);
 // The day dialog lists the day's cleanings (cancelled ones in its collapsed section); the job dialog follows reloads by id.
 const dayJobs=useMemo(()=>selectedDay?allCleanings.filter(job=>job.date===selectedDay).map(jobOf):[],[allCleanings,selectedDay]);
 const selectedJob=selectedJobId?allCleanings.find(job=>job.id===selectedJobId)??null:null;
 const weekLanes=(date:string)=>{const week=calendarDate(date);week.setUTCDate(week.getUTCDate()-week.getUTCDay());const start=calendarValue(week);return Math.max(0,...(weeks.get(start)??[]).map(segment=>segment.lane+1));};
 const minHeight=(date:string)=>40+weekLanes(date)*24;
 const calendar=calendarType==='cleanings'
  ? <BookingCalendar month={month} dayLabel="cleanings" onDaySelect={value=>{setSelectedJobId(null);setSelectedDay(value);}}>{date=><>{cleanings.filter(item=>item.date===date).map(item=>{
     const full=jobOf(item);
     const capacity=full.capacity??2;
     const open=full.status==='open'&&full.activeCleanerCount<capacity;
     return <div key={item.id}><button type="button" className={`day-pill${open?' open':''}`} onClick={()=>{setSelectedJobId(null);setSelectedDay(date);}} aria-label={`${item.propertyName}, ${formatDate(date)}, ${full.activeCleanerCount} of ${capacity} assigned, ${full.status}${activeReview(full)?', needs attention':''}`}>{open?<span className="dp-plus"><Icon name="plus" size={12}/></span>:full.activeCleanerCount>0&&<span className="dp-plus">{full.activeCleanerCount}</span>}<span className="dp-label">{item.propertyName}</span></button>{activeReview(full)&&<span className="bloom-block-notice">{full.reviewReason==='conflict'?'Confirm schedule':reviewLabel(full)}</span>}</div>;
    })}</>}</BookingCalendar>
  : <BookingCalendar month={month} connected dayLabel="bookings" onDaySelect={value=>{setSelectedJobId(null);setSelectedDay(value);}} dayMinHeight={minHeight}>{date=>{
     const week=calendarDate(date);week.setUTCDate(week.getUTCDate()-week.getUTCDay());
     const segments=weeks.get(calendarValue(week))??[];
     const lanes=weekLanes(date);
     const barHeight=20;
     const laneHeight=barHeight+4;
     return <><div className="owner-week-lanes" style={{height:lanes*laneHeight}}>{segments.filter(segment=>segment.start===date).map(({block,days,lane,continuesBefore,continuesAfter})=>{
      const state=block.label??(block.removed?'Cancelled':block.kind==='reservation'?'Stay':block.kind==='blocked'?'Blocked':'Unconfirmed');
      const conflict=admin&&!block.removed&&block.changes.some(change=>!change.acknowledged&&change.type==='conflict');
      const move=admin&&[...block.changes].reverse().find(change=>!change.acknowledged&&change.type==='changed'&&change.beforeEndDate&&change.afterEndDate&&change.beforeEndDate!==change.afterEndDate);
      const source=[...new Set(block.providers)].map(provider=>provider==='airbnb'?'Airbnb':provider==='vrbo'?'Vrbo':provider==='manual'?'Manual / direct':provider).join(', ')||'Unknown';
      const detail=`${state}${conflict?' · Conflict':''} · ${formatDate(block.startDate)} to ${formatDate(block.endDate)}${move?` · ${formatDate(move.beforeEndDate!)} → ${formatDate(move.afterEndDate!)}`:''}`;
      return <Tooltip.Root key={block.id}><Tooltip.Trigger delay={0} type="button" className={`owner-month-event owner-connected-stay ${block.kind}${block.removed?' removed':''}${conflict?' conflict':''}`} data-continues-before={continuesBefore||undefined} data-continues-after={continuesAfter||undefined} style={{background:ownerPropertyColor(block.propertyId),color:'#fff',height:barHeight,minHeight:barHeight,top:lane*laneHeight,left:6,width:`calc(${days*100}% + ${(days-1)} * var(--booking-gap) - 12px)`}} onClick={()=>onSelect(block)} aria-label={`${block.propertyName}, Source: ${source}, ${detail}`}><span className="owner-month-label">{block.propertyName}</span>{block.removed&&<span className="owner-month-badge">Cancelled</span>}</Tooltip.Trigger><Tooltip.Portal><Tooltip.Positioner side="top" sideOffset={8} style={{zIndex:100}}><Tooltip.Popup className="bloom-booking-tooltip"><strong>{block.propertyName}</strong><span>Source: {source}</span><span>{detail}</span></Tooltip.Popup></Tooltip.Positioner></Tooltip.Portal></Tooltip.Root>;
     })}</div></>;
    }}</BookingCalendar>;
 return <>{calendar}{selectedDay&&!selectedJob&&<CleanerDayDialog calendarType={calendarType} date={selectedDay} jobs={calendarType==='cleanings'?dayJobs:[]} bookings={dayBlocks} onSelectBooking={block=>{setSelectedDay(null);onSelect(block);}} creation={{propertyId:initialPropertyId,hub:admin?'admin':'owner',onCreated:result=>onCreated?.(result),onViewDate}} onSelect={job=>setSelectedJobId(job.id)} onClose={()=>{const date=selectedDay;setSelectedDay(null);requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(`button[data-calendar-date="${date}"]`)?.focus());}}/>}{/* The job dialog shares the admin job frame and its styles. */}{selectedJob&&<div className="bloom-cleaner" style={{display:'contents'}}><Modal className="cleaner-day-dialog admin-job-dialog bloom-job-frame" title={`Manage cleaning · ${selectedJob.propertyName}`} onClose={()=>setSelectedJobId(null)}><OwnerJob key={selectedJob.id} cleaning={selectedJob} job={jobOf(selectedJob)} onChanged={()=>onCleaningChanged?.()} onClose={()=>setSelectedJobId(null)} onReport={()=>setReportJob(selectedJob.id)}/></Modal></div>}{reportJob&&<CleaningReport jobId={reportJob} onClose={()=>setReportJob(null)}/>}</>;
}
