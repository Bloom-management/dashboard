'use client';
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import type {CleanerJob} from '../../contracts';
import {CalendarGrid,ErrorNotice} from './primitives';
import {monthRange,shiftMonth,todayIn} from './dates';
import {useCalendar} from './use-calendar';
import {Drawer,DrawerContent} from '../ui/drawer';

/** Phone layout (≤600px, matching the existing phone breakpoint). */
export function useIsPhone(){
 const [phone,setPhone]=useState(false);
 useEffect(()=>{const query=window.matchMedia('(max-width: 600px)');const update=()=>setPhone(query.matches);update();query.addEventListener('change',update);return()=>query.removeEventListener('change',update);},[]);
 return phone;
}

const monthLabel=(month:string)=>new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'long',year:'numeric'}).format(new Date(`${month}-01T12:00:00Z`));
function scrollerOf(element:HTMLElement|null):HTMLElement{
 for(let node=element?.parentElement;node;node=node.parentElement){const overflow=getComputedStyle(node).overflowY;if((overflow==='auto'||overflow==='scroll')&&node.scrollHeight>node.clientHeight)return node;}
 return document.scrollingElement as HTMLElement;
}

/** One cleaner month: its own data request (the jobs API allows 92 days), title, then the shared grid with weekdays on the cells. */
export function CleanerPhoneMonth({month,scope,reloadToken,onJobs,onDaySelect,renderDay,dayClassName,dayOverlay,frame,hint}:{month:string;scope:string;reloadToken:number;onJobs:(month:string,jobs:CleanerJob[])=>void;onDaySelect:(date:string)=>void;renderDay:(jobs:CleanerJob[],date:string)=>ReactNode;dayClassName?:(date:string)=>string;dayOverlay?:(date:string)=>ReactNode;frame?:(month:string,grid:ReactNode)=>ReactNode;hint?:ReactNode}){
 const range=monthRange(month);
 const jobs=useCalendar<CleanerJob[]>(scope,`/jobs?from=${range.from}&to=${range.to}`);
 const {data,reload}=jobs;
 const first=useRef(true);
 useEffect(()=>{if(first.current){first.current=false;return;}reload();},[reloadToken,reload]);
 useEffect(()=>{if(data)onJobs(month,data);},[data,month,onJobs]);
 const grid=<CalendarGrid month={month} onDaySelect={onDaySelect} dayClassName={dayClassName} dayOverlay={dayOverlay}>{date=>renderDay(data??[],date)}</CalendarGrid>;
 return <PhoneMonthSection month={month} hint={hint}>{jobs.error?<ErrorNotice error={jobs.error} retry={jobs.reload}/>:frame?frame(month,grid):grid}</PhoneMonthSection>;
}
/** Month wrapper used by every phone calendar: anchor id, title, then that month's grid. */
export function PhoneMonthSection({month,children,hint}:{month:string;children:ReactNode;hint?:ReactNode}){
 return <section className="phone-month" id={`phone-month-${month}`} aria-label={monthLabel(month)}><h2 className="phone-month-title">{monthLabel(month)}</h2>{hint}{children}</section>;
}

const around=(month:string)=>[-1,0,1,2].map(offset=>shiftMonth(month,offset));

/** Google-Calendar-style vertical scroll of months; more months load at either end. */
export function PhoneMonths({anchor,todayRequest,renderMonth}:{anchor:string;todayRequest:number;renderMonth:(month:string)=>ReactNode}){
 const [months,setMonths]=useState(()=>around(anchor));
 const [lastRequest,setLastRequest]=useState(todayRequest);
 if(todayRequest!==lastRequest){
  setLastRequest(todayRequest);
  const current=todayIn('America/Detroit').slice(0,7);
  if(!months.includes(current))setMonths(around(current));
 }
 const list=useRef<HTMLDivElement>(null),top=useRef<HTMLDivElement>(null),bottom=useRef<HTMLDivElement>(null);
 const prepend=useRef<{scroller:HTMLElement;first:Element;y:number}|null>(null);
 useLayoutEffect(()=>{
  // The pinned header height decides where a month lands when scrolled to.
  const header=document.querySelector<HTMLElement>('.app .topbar');if(header)document.documentElement.style.setProperty('--phone-header-height',`${header.offsetHeight+8}px`);
  list.current?.querySelector(`#phone-month-${anchor}`)?.scrollIntoView({block:'start'});
 },[anchor]);
 // Only correct the displacement left over after native scroll anchoring.
 useLayoutEffect(()=>{
  const pending=prepend.current;if(!pending)return;prepend.current=null;
  if(pending.first.isConnected){
   const delta=pending.first.getBoundingClientRect().top-pending.y;
   if(Math.abs(delta)>0.5)pending.scroller.scrollTop+=delta;
  }
 },[months]);
 useEffect(()=>{
  const scroller=scrollerOf(list.current);
  const target=scroller===document.scrollingElement?window:scroller;
  let nearTop=false,timer:number|undefined;
  // Writing scrollTop during a fling stops momentum on mobile Safari.
  const scheduleEarlier=()=>{
   window.clearTimeout(timer);
   if(!nearTop)return;
   timer=window.setTimeout(()=>{
    const first=top.current?.nextElementSibling;
    if(!first||prepend.current)return;
    prepend.current={scroller,first,y:first.getBoundingClientRect().top};
    setMonths(current=>[shiftMonth(current[0],-2),shiftMonth(current[0],-1),...current]);
   },120);
  };
  const observer=new IntersectionObserver(entries=>{
   for(const entry of entries){
    if(entry.target===top.current){nearTop=entry.isIntersecting;scheduleEarlier();}
    else if(entry.isIntersecting&&entry.target===bottom.current)setMonths(current=>[...current,shiftMonth(current[current.length-1],1),shiftMonth(current[current.length-1],2)]);
   }
  },{rootMargin:'600px 0px'});
  target.addEventListener('scroll',scheduleEarlier,{passive:true});
  if(top.current)observer.observe(top.current);if(bottom.current)observer.observe(bottom.current);
  return()=>{observer.disconnect();window.clearTimeout(timer);target.removeEventListener('scroll',scheduleEarlier);};
 },[]);
 useLayoutEffect(()=>{
  if(!todayRequest)return;
  const date=todayIn('America/Detroit');
  const section=list.current?.querySelector(`#phone-month-${date.slice(0,7)}`);
  const day=section?.querySelector(`[data-calendar-date="${date}"]`)?.closest('td')??section?.querySelector('td[data-current-date]:not([data-outside])');
  (day??section)?.scrollIntoView({block:day?'center':'start',behavior:'instant'});
 },[todayRequest]);
 return <div ref={list} className="phone-months"><div ref={top} className="phone-months-edge" aria-hidden="true"/>{months.map(month=><div key={month}>{renderMonth(month)}</div>)}<div ref={bottom} className="phone-months-edge" aria-hidden="true"/></div>;
}

/** Filters drawer: Bloom opportunities, then a searchable property checklist applied with "Show …". */
export function CalendarFilters({open,onOpenChange,properties,selected,onApply,network,children,countLabel=['job','jobs']}:{open:boolean;onOpenChange:(open:boolean)=>void;properties:{id:string;name:string;count:number}[];selected:string[]|null;onApply:(selected:string[]|null)=>void;network?:ReactNode;children?:ReactNode;countLabel?:[string,string]}){
 const [draft,setDraft]=useState<Set<string>>(new Set());
 const [root,setRoot]=useState<HTMLElement|null>(null);
 useEffect(()=>{setRoot(document.querySelector<HTMLElement>('.app'));},[]);
 const [query,setQuery]=useState('');
 useEffect(()=>{if(open){setDraft(new Set(selected??properties.map(p=>p.id)));setQuery('');}},[open]); // Reset the draft only when the drawer opens.
 const all=properties.length>0&&properties.every(p=>draft.has(p.id));
 const shown=properties.filter(p=>p.name.toLowerCase().includes(query.trim().toLowerCase()));
 const toggle=(id:string)=>setDraft(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;});
 const count=draft.size;
 return <Drawer open={open} onOpenChange={onOpenChange}><DrawerContent container={root} title="Filters" footer={<><button type="button" className="calendar-filter-reset" onClick={()=>setDraft(new Set(properties.map(p=>p.id)))}>Reset</button><button type="button" className="bloom-button calendar-filter-apply" disabled={!count} onClick={()=>{onApply(all?null:[...draft]);onOpenChange(false);}}>{all?`Show all ${properties.length} properties`:`Show ${count} ${count===1?'property':'properties'}`}</button></>}>
  {children}{network&&<div className="calendar-filter-network"><div><strong>Bloom opportunities</strong><small>Show eligible Bloom cleanings</small></div>{network}</div>}
  <h3 className="calendar-filter-heading">Properties</h3>
  <input type="search" className="calendar-filter-search" placeholder="Search properties" aria-label="Search properties" value={query} onChange={event=>setQuery(event.target.value)}/>
  <ul className="calendar-filter-list">
   {!query.trim()&&<li><label className="calendar-filter-all"><input type="checkbox" checked={all} onChange={()=>setDraft(all?new Set():new Set(properties.map(p=>p.id)))}/><strong>All properties</strong><span>{properties.length}</span></label></li>}
   {shown.map(p=><li key={p.id}><label><input type="checkbox" checked={draft.has(p.id)} onChange={()=>toggle(p.id)}/><span className="calendar-filter-name">{p.name}</span><span>{p.count} {p.count===1?countLabel[0]:countLabel[1]}</span></label></li>)}
   {!shown.length&&<li className="calendar-filter-empty">No properties match.</li>}
  </ul>
 </DrawerContent></Drawer>;
}
