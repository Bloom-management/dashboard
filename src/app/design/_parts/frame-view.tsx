'use client';
/* Design gallery frame: renders one dialog or screen against fixture data. */
import { Suspense, useEffect, useState } from 'react';
import { installDesignFetch, cleanerUser, designIntegration, jobs, jobById, today, enableBookingFixtures } from './fixtures';
import { bookingAdmin, bookingAdminApi, bookingJobs, bookingTomorrow } from './booking-fixtures';
import { AdminHub, AdminJob, PropertyForm } from '../../../components/bloom/admin';
import { RoomVisitDialog } from '../../../components/bloom/room-listings/visit';
import { NotificationInbox } from '../../../components/push/inbox';
import { CleanerHub, JobDetail } from '../../../components/bloom/cleaner';
import { CleanerDayDialog } from '../../../components/bloom/cleaner-day-dialog';
import { OwnerCreateListing } from '../../../components/bloom/owner-create';
import { Modal } from '../../../components/bloom/primitives';
import { designListings } from './fixtures';
import { installOwnerFixtures } from './owner-fixtures';
import { OwnerHub } from '../../../components/bloom/owner';
import { NotificationAccountSwitch, NotificationUnavailable } from '../../../components/push/notification-open';
import { AccountSwitchBanner } from '../../../components/push/account-switch';

installDesignFetch();

const owners = [{ id: 'design-owner', displayName: 'Jordan Lee', email: 'owner@example.com', role: 'owner', avatarUrl: null }];
const adminIntegration = { ...designIntegration, admin: { users: async () => ({ items: owners, nextCursor: null }) } } as never;
const bookingIntegration = { ...designIntegration, admin: bookingAdminApi };

/** `?designDay=tomorrow` opens that calendar day; `&cancelled=1` also expands its Cancelled list. */
function OpenCalendarDay() {
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const wanted = query.get('designDay');
    if (!wanted) return;
    const date = wanted === 'tomorrow' ? bookingTomorrow : wanted;
    let stage = 0;
    const timer = window.setInterval(() => {
      if (stage === 0) { const day = document.querySelector<HTMLElement>(`[data-calendar-date="${date}"]`); if (day) { day.click(); stage = query.get('cancelled') ? 1 : 2; } return; }
      if (stage === 1) { const list = document.querySelector<HTMLDetailsElement>('details.cleaner-day-cancelled'); if (list) { list.open = true; list.scrollIntoView({ block: 'end' }); stage = 2; } return; }
      window.clearInterval(timer);
    }, 300);
    const stop = window.setTimeout(() => window.clearInterval(timer), 20000);
    return () => { window.clearInterval(timer); window.clearTimeout(stop); };
  }, []);
  return null;
}

/** Booking changes: one admin cleaning dialog. Close it to check the sample cleaner's notifications. */
function BookingJob({ jobId, cleaner = false }: { jobId: string; cleaner?: boolean }) {
  const [open, setOpen] = useState(true);
  const [, setTick] = useState(0);
  const job = bookingJobs.find(item => item.id === jobId) ?? bookingJobs[0];
  return <div className="bloom-cleaner app admin-hub">
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'flex-end', padding: 24 }}>{!open && <button type="button" className="bloom-button secondary" onClick={() => setOpen(true)}>Reopen</button>}<NotificationInbox cleaner /></div>
    {open && (cleaner
      ? <RoomVisitDialog job={job} user={cleaner ? cleanerUser : bookingAdmin} integration={bookingIntegration} cleanerView={cleaner} onClose={() => setOpen(false)} onUpdate={() => setTick(value => value + 1)} />
      : <Modal className="cleaner-day-dialog admin-job-dialog bloom-job-frame" title={`Manage cleaning · ${job.propertyName}`} onClose={() => setOpen(false)}><AdminJob key={`${job.id}:${job.version}`} job={{ ...job }} user={bookingAdmin} integration={bookingIntegration} close={() => setOpen(false)} reload={() => setTick(value => value + 1)} /></Modal>)}
  </div>;
}

/** The cleaner account after an automatic switch; Undo goes back to the admin account that was active before. */
function SwitchedPreview() {
  const [undone, setUndone] = useState(false);
  const [banner, setBanner] = useState(true);
  return <Suspense>{undone ? <AdminHub integration={bookingIntegration} /> : <CleanerHub integration={designIntegration} />}{banner && <AccountSwitchBanner name={cleanerUser.displayName.split(' ')[0]} role="Cleaner" onUndo={() => { enableBookingFixtures(); setUndone(true); }} onDone={() => setBanner(false)} />}</Suspense>;
}

export function FrameView({ view, jobId, step = 0, type = 'entire_home' }: { view: string; jobId?: string; step?: number; type?: 'entire_home' | 'room' }) {
  const [opened, setOpened] = useState(0);
  const reopen = () => setOpened(value => value + 1);
  const reset = <button type="button" className="bloom-button secondary" style={{ margin: 24 }} onClick={reopen}>Reopen</button>;
  // Owner hub on synthetic data. The frame URL's own query (view=listings, property=…, section=…) drives the hub.
  if (view === 'screen:owner') { installOwnerFixtures(); return <Suspense><OwnerHub integration={designIntegration} /><OpenCalendarDay /></Suspense>; }
  if (view.includes('booking-')) enableBookingFixtures();
  // Admin calendar on the booking scenarios: held cleanings say why, cancelled ones sit under "Cancelled".
  if (view === 'screen:booking-admin') return <Suspense><AdminHub integration={bookingIntegration} /><OpenCalendarDay /></Suspense>;
  if (view === 'screen:admin-payouts') { enableBookingFixtures(); return <Suspense><AdminHub integration={bookingIntegration} /></Suspense>; }
  if (view === 'screen:cleaner-payouts') return <Suspense><CleanerHub integration={designIntegration} /></Suspense>;
  if (view === 'booking-job') return <BookingJob jobId={jobId ?? 'bc-late'} />;
  // The assigned cleaner's side of a room visit switched to a common-space cleaning.
  if (view === 'booking-cleaner') return <BookingJob jobId={jobId ?? 'bc-general'} cleaner />;
  if (view === 'booking-day') return <div className="bloom-cleaner app" key={opened}>{reset}<CleanerDayDialog date={bookingJobs[0].checkoutDate} jobs={bookingJobs.filter(item => !item.houseId)} onSelect={() => {}} onClose={() => {}} /></div>;
  if (view === 'hub') return <Suspense><CleanerHub integration={designIntegration} /></Suspense>;
  if (view === 'day') return <div className="bloom-cleaner app" key={opened}>{reset}<CleanerDayDialog date={today} jobs={jobs} onSelect={() => {}} onClose={() => {}} /></div>;
  if (view === 'job') return <div className="bloom-cleaner app" key={opened}>{reset}<JobDetail job={jobById(jobId ?? 'urgent')} user={cleanerUser} integration={designIntegration} onClose={() => {}} onUpdate={() => {}} refresh={() => {}} /></div>;
  // Owner add-listing wizard, opened at one step of the chosen listing type.
  if (view === 'create') return <div className="bloom-owner app" key={opened}>{reset}<OwnerCreateListing open listings={designListings} initialPage={step} initialListingType={type} onClose={reopen} onCreated={() => {}} onChanged={() => {}} /></div>;
  // Admin "Add property": step 0 import and address, step 1 listing details.
  if (view === 'admin-create') return <div className="bloom-cleaner app admin-hub" key={opened}>{reset}<Modal className="owner-create-dialog" title="Add listing" onClose={reopen}><div className="owner-create-body"><PropertyForm integration={adminIntegration} created={() => {}} houses={[{ id: 'design-house', name: 'Corktown House' }]} initialStep={step ? 1 : 0} initialListingType={type} /></div></Modal></div>;
  // Tapped a notification for another signed-in account: Bloom switched automatically. Undo returns to the previous (admin) account.
  if (view === 'notification-switched') return <SwitchedPreview />;
  if (view === 'notification-switch') return <NotificationAccountSwitch returnTo="/design" />;
  if (view === 'notification-gone') return <NotificationUnavailable />;
  return <p style={{ padding: 24 }}>Unknown design view “{view}”.</p>;
}
