'use client';
import type {CleanerJob} from '../../contracts';
import type {CalendarAddCleaning} from '../../contracts/calendar-add';
import {Changes} from './primitives';
import {formatDate,formatTime,money} from './dates';
import {CheckoutChange,reviewMessage,generalMessage} from './checkout-change';
import {GeneralCleaningCard} from './general-cleaning';
import {JobChanges} from './job-changes';
import styles from './admin-jobs.module.css';

/** The owner's view of one cleaning, in the same job frame and layout as the admin's job dialog. */
export function OwnerJob({cleaning,job,onChanged,onReport,onClose}:{cleaning:CalendarAddCleaning;job:CleanerJob;onChanged:()=>void;onReport:()=>void;onClose:()=>void}){
 const names=cleaning.assignedCleaners.map(person=>person.name);
 return <article className={styles.detail}><div className={styles.detailToolbar}><h2>Manage cleaning</h2></div>
  <div className="detail-hero"><h2>{job.propertyName}</h2><p>{formatDate(job.checkoutDate)} · {formatTime(job.startAt,job.timezone)}–{formatTime(job.endAt,job.timezone)} · {job.timezone}</p><p>{job.status} · {job.activeCleanerCount}/{job.capacity??2} assigned</p></div>
  <div className="detail-body">
   {job.status==='cancelled'&&job.movedToDate&&<p className="bloom-notice">Moved: {formatDate(job.checkoutDate)} → {formatDate(job.movedToDate)}.</p>}
   <Changes changes={job.changes}/>
   {job.reviewRequired&&<p role="alert" className="bloom-notice">{reviewMessage(job)}</p>}{!job.reviewRequired&&generalMessage(job)&&<p role="status" className="bloom-notice">{generalMessage(job)}</p>}
   {job.status!=='cancelled'&&<section className="bloom-admin-card"><h3>Who&apos;s working</h3><p>{names.length?names.join(', '):'No one assigned yet'}</p></section>}
   <CheckoutChange key={`checkout:${job.id}:${job.version}`} job={job} onSaved={onChanged}/>
   <GeneralCleaningCard key={`general:${job.id}:${job.version}`} job={job} onChanged={onChanged}/>
   {job.jobInstructions&&<section aria-label="Job comments"><h3>Job comments</h3><p style={{whiteSpace:'pre-wrap'}}>{job.jobInstructions}</p></section>}
   <section className="bloom-admin-card"><h3>Cleaner payout</h3><p>{job.management==='private'?`${money(job.soloRateCents)} total`:`Solo ${money(job.soloRateCents)} · Shared ${money(job.sharedRateCents)} per cleaner`}</p><p>{job.management==='private'?'Your cleaning team':'Bloom manages and pays the cleaners'}</p></section>
   <JobChanges key={`changes:${job.id}:${job.version}`} job={job} scope="owner" onDone={()=>{onClose();onChanged();}} onFailed={onChanged}/>
   {job.status==='completed'&&<button type="button" className="bloom-button secondary" onClick={onReport}>View cleaning report</button>}
  </div>
 </article>;
}
