'use client';
import {FitDialogContent} from './fit-dialog-content';
import {RoomVisitDialog} from './room-listings/visit';
import {CityRegistration,type RegisteredCity} from './city-registration';
import {AccessInfo,AccessInfoPlaceholder} from './access-info';
import {CleanerNetworkSettings} from './cleaner-network-settings';
import {CleanerPayouts} from './cleaner-payouts';
import {SupplyPreview,MaintenancePreview} from './maintenance';
import {CleanerAvatar,useJobTeam} from './cleaner-identity';
import {SelectorPill} from './selector-pill';
import {NotificationInbox} from '../push/inbox';

import {navigationLabel} from './navigation-labels';

import {useSearchParams} from 'next/navigation';
import {notificationDate} from '../../contracts/push-navigation';
import {PushSettings} from '../push/settings';
import {CleanerDayDialog} from './cleaner-day-dialog';
import {CleaningWindow} from './check-in';
import { MaintenanceGrid, JobSupplies, JobMaintenance } from './maintenance';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { CleanerJob, SessionUser } from '../../contracts';
import { api, ApiError } from './api';
import { formatDate, formatTime, monthRange, money, todayIn } from './dates';
import type { BloomIntegration } from './integration';
import { Account, Brand, HubSelector, CalendarGrid, Empty, ErrorNotice, Icon, Loading, Modal, MonthHead, PropertyRail, RoleGate, useResource } from './primitives';
import { useCalendar } from './use-calendar';
import { Photos } from './photos';
import { CleaningReport } from './cleaning-report';
import { CleanerJourney } from './cleaner-journey';
import { LocationDropdown } from './location-dropdown';
import { mayClaim, mayWithdraw, withdrawLabel } from './job-policy';
import {BackButton} from './back-button';
import {ButtonContent} from './button-content';
import {CalendarFilters,CleanerPhoneMonth,PhoneMonths,useIsPhone} from './cleaner-mobile-calendar';
import {OnCallContext,useOnCallStore} from './on-call/use-on-call';
import {OnCallRailTab} from './on-call/on-call-rail';
import {OnCallSheet} from './on-call/on-call-sheet';
import {DesktopOnCallFrame,PhoneOnCallFrame,onCallDayProps,toggleOnCallDay} from './on-call/on-call-calendar';

const noIntegration: BloomIntegration = {};

function CityPicker({ user, refresh, integration }: { user: SessionUser; refresh: () => void; integration: BloomIntegration }) {
  const load = useCallback((signal: AbortSignal) => integration.listCities ? integration.listCities(signal) : Promise.resolve(null), [integration]);
  const cities = useResource(load);
  const pendingLoad = useCallback((signal: AbortSignal) => integration.getMyCityRequest ? integration.getMyCityRequest(signal) : Promise.resolve(null), [integration]);
  const pending = useResource(pendingLoad);
  const [city, setCity] = useState('');
  const [cityDialog,setCityDialog]=useState(false),[findingCity,setFindingCity]=useState(false),[addedCities,setAddedCities]=useState<RegisteredCity[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [sent, setSent] = useState(false);
  const alternatives=[...(cities.data??[]),...addedCities.filter(city=>!cities.data?.some(item=>item.id===city.id))].filter(item=>item.active&&item.id!==user.approvedCityId);
  const operation = useRef<{ city: string; key: string } | null>(null);
  const locked = useRef(false);

  async function submit() {
    if (!city || locked.current) return;
    locked.current = true; setBusy(true); setError(undefined);
    if (operation.current?.city !== city) operation.current = { city, key: crypto.randomUUID() };
    try {
      if (user.approvedCityId) { await api.requestCity(city, operation.current.key); setSent(true); pending.reload(); }
      else { await api.selectCity(city, operation.current.key); refresh(); }
      operation.current = null;
    } catch (failure) { setError(failure); if (failure instanceof ApiError && !['NETWORK_ERROR', 'SOURCE_UNAVAILABLE', 'SERVICE_UNAVAILABLE'].includes(failure.code)) operation.current = null; }
    finally { locked.current = false; setBusy(false); }
  }
  return <div className="city-tabs"><button type="button" className="bloom-button secondary cleaner-city-trigger" onClick={()=>setCityDialog(true)}><Icon name="pin"/>{user.approvedCityId?cities.data?.find(item=>item.id===user.approvedCityId)?.name??'Your city':'Choose city'}<svg className="cleaner-city-chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg></button>{cityDialog&&<Modal className="owner-create-dialog cleaner-city-dialog" title="Change city" onClose={()=>setCityDialog(false)}><div className="cleaner-city-body"><h2>{user.approvedCityId?'Request a city change':'Choose your first city'}</h2><p>Current city: <span>{user.approvedCityId ? cities.data?.find(city => city.id === user.approvedCityId)?.name ?? 'Your approved city' : 'Not selected'}</span></p>
    {cities.loading ? <Loading /> : cities.error ? <ErrorNotice error={cities.error} retry={cities.reload} /> : cities.data ? alternatives.length ? <><LocationDropdown label={user.approvedCityId ? 'Request a different city' : 'Initial city'} placeholder={user.approvedCityId ? 'Request city change' : 'Select city'} value={city} onValueChange={value => { setCity(value); setSent(false); }} disabled={busy || pending.data?.status === 'pending'} locations={alternatives} /><button className="city-tab active" disabled={!city || busy || sent || pending.data?.status === 'pending'} onClick={submit}>{busy ? 'Saving…' : user.approvedCityId ? 'Request change' : 'Save city'}</button></> : <p role="status">{user.approvedCityId?'No alternative locations available right now.':'No locations available right now.'}</p> : <span>City selection is unavailable. Contact your admin.</span>}
    <button type="button" className="bloom-button secondary" disabled={busy||pending.data?.status==='pending'} onClick={()=>setFindingCity(true)}>Find another city</button>{findingCity&&<CityRegistration onClose={()=>setFindingCity(false)} onSaved={item=>{setAddedCities(previous=>[...previous,item]);setCity(item.id);setSent(false);setFindingCity(false);}}/>}{(sent || pending.data?.status === 'pending') && <span role="status">City change awaiting admin approval. Your approved city stays active.</span>}{!!pending.error && <ErrorNotice error={pending.error} retry={pending.reload} />}{!!error && <ErrorNotice error={error} />}
  </div></Modal>}</div>;
}

/** Assigned cleaners' photos on an upcoming card; open slots keep the plus placeholder. */
function UpcomingAvatars({job}:{job:CleanerJob}){
  const team=useJobTeam(job.id,job.version,false);
  return <div className="up-avatars">{Array.from({length:job.capacity??2},(_,index)=>index).map(slot => <span className="open-circle bloom-slot" key={slot}>{slot<job.activeCleanerCount ? <CleanerAvatar name={team.data?.[slot]?.displayName??'Cleaner'} url={team.data?.[slot]?.avatarUrl}/> : <Icon name="plus" size={22}/>}</span>)}</div>;
}

function backupInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length >= 2 ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase() : (parts[0] ?? '?').slice(0, 2).toUpperCase();
}
function ClaimBackupBar({ backup }: { backup: { id: string; name: string; avatarUrl?: string | null } }) {
  const firstName = backup.name.trim().split(/\s+/)[0] || backup.name;
  return (
    <div className="claim-backup-bar">
      <span className="claim-backup-icon" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3 5 6v6c0 5 3.2 8.2 7 9.5 3.8-1.3 7-4.5 7-9.5V6l-7-3Z"/>
          <path d="m9 12 2 2 4-4"/>
        </svg>
      </span>
      <span className="claim-backup-copy">
        <strong>Backup on call</strong>
        <span>Covers this clean if no one claims</span>
      </span>
      <span className="claim-backup-person" title={backup.name}>
        <span className="claim-backup-initials" aria-hidden="true">
          {backup.avatarUrl ? <img src={backup.avatarUrl} alt="" className="claim-backup-avatar"/> : backupInitials(backup.name)}
        </span>
        <span className="claim-backup-name">{firstName}</span>
      </span>
    </div>
  );
}

export function JobDetail(props:{job:CleanerJob;user:SessionUser;integration:BloomIntegration;onClose:()=>void;onUpdate:(job:CleanerJob)=>void;refresh:()=>void}){
 // Admins see exactly what cleaners see here; they manage room visits from the Admin hub.
 return props.job.houseId&&props.job.myAssignmentId?<RoomVisitDialog {...props} cleanerView/>:<LegacyJobDetail {...props}/>;
}
function LegacyJobDetail({ job, user, integration, onClose, onUpdate, refresh }: { job: CleanerJob; user: SessionUser; integration: BloomIntegration; onClose: () => void; onUpdate: (job: CleanerJob) => void; refresh: () => void }) {
  const team=useJobTeam(job.id,job.version);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>();
  const [coverage, setCoverage] = useState(false);
  const [now, setNow] = useState(Date.now());
  const operation = useRef<{ action: string; key: string } | null>(null);
  const locked = useRef(false);
  const [detailScreen,setDetailScreen]=useState<'Access info'|'Supplies'|'Maintenance'|null>(null);
  const screenHeading=useRef<HTMLHeadingElement>(null);
  const screenTrigger=useRef<string|null>(null);
  useEffect(()=>{if(detailScreen)screenHeading.current?.focus();else if(screenTrigger.current)document.querySelector<HTMLButtonElement>(`[data-cleaning-section="${screenTrigger.current}"]`)?.focus({preventScroll:true});},[detailScreen]);
  const mounted = useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  async function transitionJob(updated:CleanerJob) {
    const change=()=>flushSync(()=>onUpdate(updated));
    if(document.startViewTransition&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const transition=document.startViewTransition(change);
      await transition.finished.catch(()=>{});
    } else change();
  }
  async function journeyUpdate(updated:CleanerJob) {
    if(updated.myAssignmentId){onUpdate(updated);return;}
    setBusy('withdraw');
    await transitionJob(updated);
    if(!mounted.current)return;
    const card=document.querySelector<HTMLDialogElement>('dialog.bloom-job-surface');
    if(card&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await new Promise(resolve=>setTimeout(resolve,180));
      if(!mounted.current)return;
      await card.animate([{opacity:1,transform:'translateY(0) scale(1)'},{opacity:0,transform:'translateY(8px) scale(.98)'}],{duration:180,easing:'ease-in',fill:'forwards'}).finished.catch(()=>{});
    }
    if(mounted.current)onClose();
  }

  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const withdrawalAllowed = mayWithdraw(job, now);
  const canClaim = (user.role === 'cleaner' || user.role === 'admin') && mayClaim(job, now);
  async function act(action: 'claim' | 'withdraw' | 'complete') {
    if (!['cleaner', 'admin'].includes(user.role) || locked.current) return;
    locked.current = true; setBusy(action); setError(undefined);
    if (operation.current?.action !== action) operation.current = { action, key: crypto.randomUUID() };
    try { const updated = await api.jobAction(job.id, action, operation.current.key); await transitionJob(updated); operation.current = null; }
    catch (failure) {
      setError(failure);
      if (failure instanceof ApiError && !['NETWORK_ERROR', 'SOURCE_UNAVAILABLE', 'SERVICE_UNAVAILABLE'].includes(failure.code)) operation.current = null;
      // Refetch after every rejection, including another cleaner winning the final slot.
      refresh();
    } finally { locked.current = false; setBusy(null); }
  }
  if (job.status==='completed'&&!job.myAssignmentId) return <CleaningReport jobId={job.id} onClose={onClose}/>;
  if (job.myAssignmentId) return <CleanerJourney key={job.id} job={job} user={user} integration={integration} onClose={onClose} onUpdate={journeyUpdate} />;
  if(detailScreen)return <Modal showClose={false} className="detail-card job-detail-compact bloom-job-frame bloom-job-surface bloom-job-detail-screen" title={`${job.propertyName} · ${detailScreen}`} onClose={onClose}><div className="detail-body bloom-job-subscreen"><BackButton className="bloom-job-back" onClick={()=>setDetailScreen(null)}>Back to cleaning</BackButton><h2 ref={screenHeading} tabIndex={-1}>{detailScreen}</h2><p>{job.propertyName}</p>{detailScreen==='Access info'?(job.myAssignmentId?<AccessInfo propertyId={job.propertyId}/>:<AccessInfoPlaceholder note="Shown after you claim"/>):detailScreen==='Supplies'?<JobSupplies jobId={job.id} compact={false}/>:job.houseId?<JobMaintenance jobId={job.id}/>:<MaintenanceGrid showHeading={false}/>}</div></Modal>;
  return <Modal className="detail-card job-detail-compact bloom-job-frame bloom-job-surface" title={`${job.propertyName} cleaning details`} onClose={onClose}><FitDialogContent fill><div className="detail-hero"><div className="detail-date">{formatDate(job.checkoutDate)}</div><div className="assign-row">{Array.from({length:job.capacity??2},(_,index)=>index).map(index => <div className="assign-slot" key={index}>{index < job.activeCleanerCount ? <span className="open-circle bloom-slot"><CleanerAvatar name={team.data?.[index]?.displayName??'Cleaner'} url={team.data?.[index]?.avatarUrl}/></span> : <button className="join-btn" disabled={!canClaim || !!busy} onClick={() => act('claim')} aria-label={`Claim open cleaning slot ${index + 1}`}><Icon name="plus" size={26} /></button>}<span className="assign-name">{index < job.activeCleanerCount ? (team.data?.[index]?.displayName ?? (job.activeCleanerCount===1&&job.myAssignmentId?user.displayName:'Cleaner')) : 'Open slot'}</span></div>)}</div><h2 className="detail-headline">{job.propertyName}</h2><div className="fill-chip">{job.activeCleanerCount}/{job.capacity??2} cleaners · {job.status}</div></div>
    <div className="detail-body"><p>{job.management==='private'?'Your cleaning team':'Bloom Cleaning'} · Paid by {job.payerName??'Bloom'}</p>
      <CleaningWindow job={job}/>
      {job.management!=='private'&&job.status==='open'&&job.nextBackup&&<ClaimBackupBar backup={job.nextBackup}/>}
      <nav className="bloom-job-sections" aria-label="Cleaning information">{(['Access info','Supplies','Maintenance'] as const).map(label=><button type="button" className={label==='Access info'?'pill-row':'bloom-section-folder'} key={label} data-cleaning-section={label} onClick={()=>{screenTrigger.current=label;setDetailScreen(label);}}>{label==='Access info'?<><span className="row-head">Access info</span><span className="pill-cta">View access info <Icon name="right"/></span></>:<>{label==='Supplies'?<SupplyPreview jobId={job.id}/>:<MaintenancePreview/>}<span className="row-head">{label}</span></>}</button>)}</nav>
      <div className="payout"><div className="row-head">{job.status === 'completed' ? 'Completed cleaning' : 'Provisional cleaning rate'}</div>{job.management==='private'?<div className="payout-tiles payout-tiles-single"><div className="payout-tile">{job.myAgreedPayCents!=null?<><div className="pt-amount">{money(job.myAgreedPayCents)}</div><div className="pt-label">Your amount</div><div className="pt-sub">agreed with your team</div></>:<><div className="pt-amount">{money(job.soloRateCents)}</div><div className="pt-label">Team total</div><div className="pt-sub">split among participants at completion</div></>}</div></div>:job.myCompletedPayCents !== null ? <div className="pt-amount">{money(job.myCompletedPayCents)}</div> : <><div className="payout-tiles"><div className="payout-tile"><div className="pt-amount">{money(job.soloRateCents)}</div><div className="pt-label">Solo</div><div className="pt-sub">one cleaner</div></div><div className="payout-tile"><div className="pt-amount">{money(job.sharedRateCents)}</div><div className="pt-label">Together</div><div className="pt-sub">per cleaner, when two</div></div></div><p className="payout-note">Provisional until completion. The second slot remains available.</p></>}</div>
      {job.myAssignmentId && <Photos key={`${job.id}-${job.myAssignmentId}`} job={job} user={user} integration={integration} onCoverage={setCoverage} />}
      {!!error && <ErrorNotice error={error} />}{busy && <p role="status">{busy === 'claim' ? 'Claiming your slot…' : busy === 'withdraw' ? 'Withdrawing…' : 'Completing job…'}</p>}
      {job.management!=='private' && (user.role === 'cleaner' || user.role === 'admin') && !job.myAssignmentId && <button className="bloom-button" disabled={!canClaim || !!busy} onClick={() => act('claim')}>{job.activeCleanerCount >= 2 ? 'Both slots are taken' : job.reviewRequired ? 'Paused for booking review' : job.status === 'open' && now >= Date.parse(job.endAt) ? 'Claims closed' : 'Claim this cleaning'}</button>}
      {(user.role === 'cleaner' || user.role === 'admin') && job.myAssignmentId && job.status === 'open' && <><button className="bloom-button" disabled={!!busy || !coverage || job.reviewRequired || now < Date.parse(job.startAt)} onClick={() => act('complete')}>Complete whole job</button><p className="window-note">One assigned cleaner completes the job for everyone. {now < Date.parse(job.startAt) ? 'Completion opens at the cleaning start time.' : !coverage ? 'Add a ready photo in each room category first.' : 'The server checks all requirements before completing.'}</p>{withdrawalAllowed ? <button className="pill-row" disabled={!!busy} onClick={() => act('withdraw')}>{withdrawLabel(job)}</button> : <p className="bloom-notice">It is less than six hours before the start. Contact your admin for reassignment.</p>}</>}
    </div></FitDialogContent></Modal>;
}

function CleanerContent({ user, refreshUser, integration }: { user: SessionUser; refreshUser: () => void; integration: BloomIntegration }) {
  const search=useSearchParams();const targetDate=notificationDate(search.get('date'));const targetJob=search.get('job');const openedNotificationJob=useRef<string|null>(null);
  const [availableOnly,setAvailableOnly]=useState(search.get('view')==='calendar'&&search.has('city')&&search.get('city')===user.approvedCityId);
  const [dayFilter,setDayFilter]=useState<string|null>(search.get('view')==='upcoming'?targetDate:null);
  const [month, setMonth] = useState(() => (targetDate??todayIn('America/Detroit')).slice(0, 7));
  const [view, setView] = useState<'calendar' | 'upcoming' | 'payouts'>(search.get('view')==='payouts'?'payouts':search.get('view')==='upcoming'?'upcoming':'calendar');
  // null = all properties. The desktop rail picks one; the phone Filters drawer can pick several.
  const [selectedProps,setSelectedProps]=useState<string[]|null>(null);
  const phone=useIsPhone();
  const [phoneJobs,setPhoneJobs]=useState<Record<string,CleanerJob[]>>({});
  const onPhoneJobs=useCallback((key:string,items:CleanerJob[])=>setPhoneJobs(previous=>previous[key]===items?previous:{...previous,[key]:items}),[]);
  const [filtersOpen,setFiltersOpen]=useState(false),[todayRequest,setTodayRequest]=useState(0),[reloadToken,setReloadToken]=useState(0);
  const [selected, setSelected] = useState<CleanerJob | null>(null);
  const [selectedDay,setSelectedDay]=useState<string|null>(null);
  const range = monthRange(month);
  const [adminCity, setAdminCity] = useState('');
  const citiesLoad = useCallback((signal: AbortSignal) => user.role === 'admin' && integration.listCities ? integration.listCities(signal) : Promise.resolve([]), [integration, user.role]);
  const cities = useResource(citiesLoad);
  const cityId = user.role === 'admin' ? adminCity || cities.data?.find(city => city.name.toLowerCase() === 'detroit')?.id || cities.data?.[0]?.id : user.approvedCityId;
  const jobs = useCalendar<CleanerJob[]>(`${user.id}:${user.role}:${user.approvedCityId ?? ''}`, `/jobs?from=${range.from}&to=${range.to}`);
  // On call: cleaners volunteer as backup for a week in their city. Joining needs Bloom opportunities on.
  const onCall = useOnCallStore(user.role === 'cleaner' && user.bloomNetworkEnabled === false ? null : cityId);
  const [onCallOpen,setOnCallOpen]=useState(false),[sheetWeek,setSheetWeek]=useState<string|null>(null);
  const showOnCall = onCallOpen && view === 'calendar' && onCall.enabled;
  const handleCalendarDaySelect = showOnCall ? (date: string) => toggleOnCallDay(onCall, date) : setSelectedDay;
  useEffect(()=>{if(view!=='calendar')setSheetWeek(null);},[view]);
  useEffect(() => {
    if (jobs.error instanceof ApiError && ['UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND'].includes(jobs.error.code)) setSelected(null);
  }, [jobs.error]);
  useEffect(() => {
    if (!jobs.data) return;
    setSelected(current => current ? jobs.data!.find(job => job.id === current.id) ?? null : null);
  }, [jobs.data]);
  useEffect(()=>{
    const key=`${user.id}:${targetJob}`;
    if(!targetJob||openedNotificationJob.current===key||!jobs.data)return;
    // Search only the server-authorized month response. A URL never grants job access.
    const target=jobs.data.find(item=>item.id===targetJob);
    if(target){openedNotificationJob.current=key;setSelected(target);}
  },[jobs.data,targetJob,user.id]);
  const inCity=(job:CleanerJob)=>user.role !== 'admin' || job.cityId === cityId;
  const shows=(job:CleanerJob)=>(!selectedProps||selectedProps.includes(job.propertyId)||!!job.propertyIds?.some(id=>selectedProps.includes(id)))&&(!availableOnly||mayClaim(job,Date.now()));
  // Phone months load separately; merge them (by id) for the property list and the day dialog.
  const loadedJobs = phone ? Array.from(new Map([...(jobs.data??[]),...Object.values(phoneJobs).flat()].map(job=>[job.id,job])).values()) : (jobs.data ?? []);
  const cityJobs = loadedJobs.filter(inCity);
  const onCallJobCounts: Record<string, number> = {};
  for (const job of cityJobs) if (job.status !== 'cancelled') onCallJobCounts[job.checkoutDate] = (onCallJobCounts[job.checkoutDate] ?? 0) + 1;
  const onCallDays = onCallDayProps(onCall, showOnCall, phone, onCallJobCounts);
  const properties = Array.from(new Map(cityJobs.map(job => [job.propertyId, { id: job.propertyId, name: job.propertyName }])).values());
  const propertyCounts = properties.map(item=>({...item,count:cityJobs.filter(job=>job.propertyId===item.id).length}));
  const visible = cityJobs.filter(shows);
  const property = selectedProps?.length===1?selectedProps[0]:'';
  const title = !selectedProps ? 'All properties' : selectedProps.length===1 ? properties.find(item => item.id === selectedProps[0])?.name ?? 'Selected property' : `${selectedProps.length} properties`;
  const viewButtons=<>{(['calendar', 'upcoming', 'payouts'] as const).map(tab => <button key={tab} className={`vt-btn${view === tab ? ' active' : ''}`} aria-label={tab === 'calendar' ? 'Available-job calendar' : tab === 'payouts' ? 'My payouts' : 'My upcoming jobs'} aria-pressed={view === tab} onClick={() => {setView(tab);setAvailableOnly(false);}}>{tab==='payouts'?<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3"/><path d="M16 11h5v5h-5a2.5 2.5 0 0 1 0-5Z"/></svg>:<Icon name={tab === 'calendar' ? 'grid' : 'list'} />}<span>{navigationLabel(tab)}</span></button>)}</>;
  const locationControl=user.role === 'admin' ? <div className="bloom-city"><LocationDropdown label="City filter" value={cityId ?? ''} onValueChange={value => { setAdminCity(value); setSelectedProps(null); setSelected(null); }} locations={cities.data ?? []} disabled={cities.loading || !!cities.error} />{cities.loading && <Loading />}{!!cities.error && <ErrorNotice error={cities.error} retry={cities.reload} />}</div> : user.bloomNetworkEnabled!==false?<CityPicker user={user} refresh={refreshUser} integration={integration} />:null;
  const viewSwitcher=<SelectorPill aria-label="Cleaner views">{viewButtons}</SelectorPill>;
  function renderDay(items:CleanerJob[],date:string){
    if(showOnCall)return null; // On-call view shows who's on call instead of job pills.
    return items.filter(job=>job.checkoutDate===date&&job.status!=='cancelled'&&inCity(job)&&shows(job)).map(job => <div key={job.id}><button className={`day-pill${job.myAssignmentId ? ' mine' : job.activeCleanerCount < 2 && job.status === 'open' ? ' open' : ''}`} onClick={() => setSelectedDay(date)} aria-label={`${job.propertyName}, ${formatDate(date)}, ${job.activeCleanerCount} of ${job.capacity??2} assigned, ${job.status}${job.reviewRequired ? ', needs admin attention' : ''}`}><span className="dp-plus">{job.myAssignmentId ? <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg> : job.activeCleanerCount < 2 ? <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg> : '2'}</span><span className="dp-label">{job.propertyName}</span></button>{(job.changes.length > 0 || job.reviewRequired) && <span className="bloom-block-notice">Booking changed</span>}</div>);
  }
  const upcoming = visible.filter(job => (!dayFilter||job.checkoutDate===dayFilter)&&job.myAssignmentId && job.status === 'open' && Date.parse(job.endAt) >= Date.now()).sort((a, b) => a.startAt.localeCompare(b.startAt));
  function changeMonth(value: string) { setDayFilter(null); setSelectedDay(null); setSelected(null); setMonth(value); }
  return <OnCallContext.Provider value={onCall}><header className="topbar bloom-compact-header"><Brand role="cleaner" />{phone?<div className="phone-toolbar">{view!=='calendar'&&locationControl}{view==='calendar'&&<div className="phone-cal-actions">{onCall.enabled&&<button type="button" className={`bloom-button secondary oc-toolbar-backup${showOnCall?' is-on':''}`} aria-pressed={showOnCall} onClick={()=>{setOnCallOpen(open=>!open);setSheetWeek(null);}}><ButtonContent leading icon={<Icon name="lifebuoy" size={18}/>}>Backup</ButtonContent></button>}<button type="button" className="bloom-button secondary" onClick={()=>setTodayRequest(value=>value+1)}>Today</button><button type="button" className="bloom-button secondary phone-filters-button" data-active={!!selectedProps||availableOnly||undefined} aria-label="Filters" onClick={()=>setFiltersOpen(true)}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" style={{display:'block'}}><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg></button></div>}</div>:locationControl}<div className="topbar-right"><HubSelector user={user} view="cleaner" />{!phone&&viewSwitcher}<NotificationInbox cleaner={user.role==='cleaner'}/><div className="bloom-header-account">{integration.accountControl?.(user) ?? <Account user={user} />}</div></div></header><div className="body">{view!=='payouts'&&!phone&&(view==='calendar'&&onCall.enabled?<div className="ocr-rail-wrap"><PropertyRail properties={properties} selected={property} onSelect={id=>setSelectedProps(id?[id]:null)} /><OnCallRailTab open={onCallOpen} onToggle={()=>setOnCallOpen(open=>!open)}/></div>:<PropertyRail properties={properties} selected={property} onSelect={id=>setSelectedProps(id?[id]:null)} />)}<main className="main" id="bloom-main"><div className="main-inner">
    {user.role==='cleaner'&&<PushSettings hideCard={view==='payouts'}/>}
    {view==='payouts'?<CleanerPayouts/>:<>
    {availableOnly&&<p>Showing available jobs in your approved city. <button className="bloom-button secondary" onClick={()=>setAvailableOnly(false)}>Show all jobs</button></p>}
    {search.get('city')&&user.role==='cleaner'&&search.get('city')!==user.approvedCityId&&<p role="status">Your approved city has changed. Showing your current approved city.</p>}
    {user.role === 'admin' && cities.loading ? <Loading /> : user.role === 'admin' && cities.error ? <ErrorNotice error={cities.error} retry={cities.reload} /> : user.role==='admin'&&!cityId ? <Empty title={user.role === 'admin' ? 'Select a city to browse cleanings' : 'Choose your city to find cleanings'}>{user.role === 'admin' ? 'The city filter changes only this view.' : 'Your first city selection is immediate. Later changes require admin approval.'}</Empty> : <>{!(phone&&view==='upcoming')&&<div className="loc-header"><div><h1 className="loc-name">{title}</h1>{!phone&&user.role!=='admin'&&<p className="loc-meta cleaner-view-description">{view === 'calendar' ? 'Your private work and eligible Bloom cleanings' : 'Your assigned cleanings in this month'} · Times are local to each property</p>}</div></div>}{phone&&view==='calendar'?<PhoneMonths anchor={month} todayRequest={todayRequest} renderMonth={item=><CleanerPhoneMonth month={item} scope={`${user.id}:${user.role}:${user.approvedCityId ?? ''}`} reloadToken={reloadToken} onJobs={onPhoneJobs} onDaySelect={handleCalendarDaySelect} renderDay={renderDay} {...onCallDays} hint={showOnCall?<p className="oc-hint">Showing who’s on call · tap a week’s bell</p>:undefined} frame={(monthKey,grid)=><PhoneOnCallFrame month={monthKey} open={showOnCall} onOpenWeek={setSheetWeek}>{grid}</PhoneOnCallFrame>}/>}/>:<><MonthHead month={month} onDaySelect={setSelectedDay} onMonth={changeMonth} beforeToday={user.role==='cleaner'?<CleanerNetworkSettings user={user} onSaved={()=>{refreshUser();jobs.reload();}}/>:undefined} />{jobs.loading ? <Loading /> : jobs.error ? <ErrorNotice error={jobs.error} retry={jobs.reload} /> : view === 'calendar' ? <><DesktopOnCallFrame month={month} open={showOnCall}><CalendarGrid month={month} onDaySelect={handleCalendarDaySelect} {...onCallDays}>{date=>renderDay(jobs.data??[],date)}</CalendarGrid></DesktopOnCallFrame>{!visible.length && !showOnCall && <Empty title="No cleanings this month">Try another month or property.</Empty>}</> : <div className="up-wrap">{dayFilter&&<p>Jobs for {formatDate(dayFilter)} <button className="bloom-button secondary" onClick={()=>setDayFilter(null)}>Show whole month</button></p>}<h2 className="up-heading">You have <span className="up-count">{upcoming.length}</span><br />upcoming {upcoming.length === 1 ? 'cleaning' : 'cleanings'}</h2><p className="up-subhead">In the selected month · {property ? 'This property' : 'Across your authorized properties'}</p><div className="up-list">{upcoming.map(job => <button className="up-card" key={job.id} onClick={() => setSelected(job)}><div className="up-date">{formatDate(job.checkoutDate)}</div><UpcomingAvatars job={job}/><h3 className="up-title">{job.propertyName}</h3><div className="up-loc">{formatTime(job.startAt, job.timezone)}–{formatTime(job.endAt, job.timezone)} · {job.timezone}</div><div className="up-badge">You’re on it</div>{job.reviewRequired && <span className="bloom-block-notice">Booking changes need admin attention</span>}</button>)}</div>{!upcoming.length && <Empty title="No upcoming cleanings in this month">Browse the calendar to claim a slot.</Empty>}</div>}</>}</>}
  </>}</div></main></div>{phone&&<nav className="phone-view-nav" aria-label="Cleaner views">{viewSwitcher}</nav>}{phone&&<CalendarFilters open={filtersOpen} onOpenChange={setFiltersOpen} properties={propertyCounts} selected={selectedProps} onApply={setSelectedProps} network={user.role==='cleaner'?<CleanerNetworkSettings user={user} onSaved={()=>{refreshUser();jobs.reload();setReloadToken(value=>value+1);}}/>:undefined}>{locationControl&&<div className="calendar-filter-location"><h3 className="calendar-filter-heading">Location</h3>{locationControl}</div>}</CalendarFilters>}{selectedDay&&!selected&&(phone||(!jobs.loading&&!jobs.error))&&<CleanerDayDialog date={selectedDay} jobs={visible.filter(job=>job.checkoutDate===selectedDay)} onSelect={setSelected} onClose={()=>{const date=selectedDay;setSelectedDay(null);requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(`button[data-calendar-date="${date}"]`)?.focus());}}/>}{selected && <JobDetail job={selected} user={user} integration={integration} onClose={() => setSelected(null)} onUpdate={job => { setSelected(job); jobs.reload(); setReloadToken(value=>value+1); }} refresh={()=>{jobs.reload();setReloadToken(value=>value+1);}} />}{phone&&onCall.me&&onCall.today&&<OnCallSheet week={showOnCall&&sheetWeek?onCall.weeks[sheetWeek]??null:null} me={onCall.me} today={onCall.today} onClose={()=>setSheetWeek(null)} onSave={(week,daysOff)=>{onCall.save(week.start,true,daysOff);setSheetWeek(null);}} onLeave={week=>{onCall.save(week.start,false,[]);setSheetWeek(null);}}/>}</OnCallContext.Provider>;
}

export function CleanerHub({ integration = noIntegration }: { integration?: BloomIntegration }) {
  return <div className="bloom-cleaner cleaner-hub app"><a className="bloom-skip" href="#bloom-main">Skip to content</a><RoleGate role="cleaner">{(user, refresh) => <CleanerContent user={user} refreshUser={refresh} integration={integration} />}</RoleGate></div>;
}
