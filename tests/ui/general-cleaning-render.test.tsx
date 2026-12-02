import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { RoomAccess } from '../../src/components/bloom/room-listings/finish';
import { SharedEntryCard } from '../../src/components/bloom/access-info';
import type { RoomVisit } from '../../src/contracts/room-visits';

const job = { id: 'j', propertyId: 'p', propertyName: '4903 Lincoln Blvd', cityId: 'c', checkoutDate: '2030-01-01', startAt: '2030-01-01T16:00:00Z', endAt: '2030-01-01T20:00:00Z', timezone: 'America/Detroit', status: 'open', reviewRequired: false, version: 1, soloRateCents: 6000, sharedRateCents: 3000, activeCleanerCount: 1, myAssignmentId: 'a', myCompletedPayCents: null, changes: [], houseId: 'h' } as RoomVisit['job'];
const visit = (general: boolean): RoomVisit => ({ job: { ...job, generalCleaning: general }, startedAt: null, canManage: false, hostChargeCents: null, completion: { photos: false, supplies: false, maintenance: false }, rooms: [], spaces: [], proposals: [], sharedEntry: general ? { entryType: 'keypad', code: '2580', entryNotes: 'Front door', version: 1 } : null });

test('common-space cleanings show only the shared entry', () => {
  const html = renderToStaticMarkup(<RoomAccess rooms={[]} visit={visit(true)} />);
  assert.match(html, /Shared entry/);
  assert.match(html, /Entry code: 2580/);
  assert.doesNotMatch(html, /No rooms are included/);
});

test('room visits keep per-room access', () => {
  assert.match(renderToStaticMarkup(<RoomAccess rooms={[]} visit={visit(false)} />), /No rooms are included in this visit/);
});

test('a house without a shared entry says so', () => {
  assert.match(renderToStaticMarkup(<SharedEntryCard entry={null} />), /Not added yet/);
});
