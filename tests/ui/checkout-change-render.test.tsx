import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdminCalendarNotice, CheckoutChange, checkoutTarget, clockLabel, halfHour, halfHours, localClock, reviewLabel, reviewMessage } from '../../src/components/bloom/checkout-change';
import { CleanerDayDialog } from '../../src/components/bloom/cleaner-day-dialog';
import type { CleanerJob } from '../../src/contracts';

const future = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
const job = { id: 'j', propertyId: 'p', propertyName: '3628 Trumbull', cityId: 'c', checkoutDate: future, startAt: `${future}T16:00:00Z`, endAt: `${future}T20:00:00Z`, timezone: 'America/Detroit', status: 'open', reviewRequired: false, version: 3, soloRateCents: 7500, sharedRateCents: 3750, activeCleanerCount: 1, myAssignmentId: null, myCompletedPayCents: null, capacity: 2, changes: [] } as unknown as CleanerJob;

test('review reasons say what the guest did, including booking conflicts', () => {
  assert.equal(reviewMessage({ reviewReason: 'cancelled' }), 'Guest cancelled this booking.');
  assert.equal(reviewLabel({ reviewReason: 'extended' }), 'Stay extended');
  assert.equal(reviewLabel({ reviewReason: 'conflict' }), 'Booking conflict');
  assert.equal(reviewMessage({ reviewReason: 'conflict' }), 'Overlapping reservations conflict on this date.');
  assert.equal(reviewLabel({ reviewReason: null }), 'Needs review');
});

test('admin sees one active conflict and a closed history; resolution keeps history only', () => {
  const held: CleanerJob = { ...job, reviewRequired: true, reviewReason: 'conflict', changes: [
    {id:'1', type:'removed', message:'Old cancellation', acknowledged:true},
    {id:'2', type:'conflict', message:'Protected date', acknowledged:false},
    {id:'3', type:'conflict', message:'Protected date', acknowledged:false},
  ] };
  const html = renderToStaticMarkup(<AdminCalendarNotice job={held}/>);
  const [visible, history] = html.split('<details class="calendar-history">');
  assert.match(visible, /Booking conflict/);
  assert.equal(visible.match(/Protected date/g)?.length, 1);
  assert.doesNotMatch(visible, /Old cancellation/);
  assert.match(history, /View history \(3\).*Old cancellation/);
  for (const resolved of [{...held, reviewRequired:false}, {...held, status:'completed' as const}]) {
    const result = renderToStaticMarkup(<AdminCalendarNotice job={resolved}/>);
    assert.doesNotMatch(result, /role="alert"/);
    assert.match(result, /View history \(3\)/);
  }
  assert.equal(renderToStaticMarkup(<AdminCalendarNotice job={job}/>), '');
});

test('cleaner day list describes the pause, not the booking conflict', () => {
  const html = renderToStaticMarkup(<CleanerDayDialog date={future} jobs={[{...job, reviewRequired:true, reviewReason:'conflict'}]} onSelect={()=>{}} onClose={()=>{}}/>);
  assert.match(html, /Cleaning paused/);
  assert.doesNotMatch(html, /conflict|overlapping reservations/i);
});

test('checkout change is offered only for open, unstarted cleanings', () => {
  assert.match(renderToStaticMarkup(<CheckoutChange job={job} onSaved={() => {}} />), />Change checkout time</);
  assert.equal(renderToStaticMarkup(<CheckoutChange job={{ ...job, started: true }} onSaved={() => {}} />), '');
  assert.equal(renderToStaticMarkup(<CheckoutChange job={{ ...job, status: 'cancelled' }} onSaved={() => {}} />), '');
});

test('the window runs from checkout to the next check-in, in half hours', () => {
  assert.equal(localClock(job.startAt, job.timezone), '11:00');
  assert.deepEqual(checkoutTarget(job), { id: 'j', checkout: '11:00', checkIn: '15:00', version: 3 });
  // A same-day next guest sets the check-in; a later arrival does not.
  assert.equal(checkoutTarget({ ...job, checkInAt: `${future}T20:30:00Z` }).checkIn, '15:30');
  assert.equal(checkoutTarget({ ...job, checkInAt: new Date(Date.parse(job.endAt) + 2 * 86400000).toISOString() }).checkIn, '15:00');
  assert.equal(halfHour('10:45'), '10:30');
  assert.equal(halfHours.length, 48);
  assert.equal(clockLabel('00:30'), '12:30 AM');
  assert.equal(clockLabel('13:00'), '1:00 PM');
});

test('day dialog keeps cancelled cleanings out of the main list and marks moved extensions with an arrow', () => {
  const nextDate = new Date(Date.parse(`${future}T12:00:00Z`) + 2 * 86400000).toISOString().slice(0, 10);
  const html = renderToStaticMarkup(<CleanerDayDialog date={future} jobs={[
    job,
    { ...job, id: 'k', propertyName: 'Plain cancel', status: 'cancelled', movedToDate: null },
    { ...job, id: 'm', propertyName: 'Extended stay', status: 'cancelled', movedToDate: nextDate },
  ]} onSelect={() => {}} onClose={() => {}} />);
  assert.match(html, /1 cleanings/);
  assert.match(html, /<details class="cleaner-day-cancelled"><summary><span>Cancelled · 2<\/span>/);
  assert.equal(html.split('id="day-job-').length - 1, 1);
  assert.equal(html.split('→').length - 1, 1);
  assert.match(html, /cleaner-day-moved/);
});
