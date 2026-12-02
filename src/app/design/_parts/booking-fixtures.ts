/* Design gallery: booking-change scenarios (guest cancelled, stay extended, checkout moved, room visits).
   Synthetic data kept in memory, so checkout changes "save" and notify the sample cleaner. Never used by app routes. */
import type { CleanerJob, SessionUser } from '../../../contracts';
import type { RoomVisit } from '../../../contracts/room-visits';
import type { BloomIntegration } from '../../../components/bloom/integration';

const tz = 'America/Detroit';
const HOUR = 3600000;
const localDay = (offset: number) => { const d = new Date(Date.now() + offset * 24 * HOUR); return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d); };
export const bookingToday = localDay(0);
const tomorrow = localDay(1);
export const bookingTomorrow = tomorrow;

/** Property-local date + HH:MM → instant. */
function instant(date: string, time: string) {
  const guess = Date.parse(`${date}T${time}:00Z`);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess));
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value);
  const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return new Date(guess - (shown - guess)).toISOString();
}

export const bookingAdmin: SessionUser = { id: 'design-admin', role: 'admin', displayName: 'Pierre Harbin', approvedCityId: 'design-detroit' };

function job(id: string, name: string, date: string, overrides: Partial<CleanerJob>): CleanerJob {
  return {
    id, propertyId: `prop-${id}`, propertyName: name, cityId: 'design-detroit', checkoutDate: date,
    startAt: instant(date, '11:00'), endAt: instant(date, '15:00'), timezone: tz, checkInAt: instant(date, '16:00'), started: false,
    status: 'open', reviewRequired: false, reviewReason: null, version: 3, soloRateCents: 7500,
    activeCleanerCount: 1, myAssignmentId: null, myCompletedPayCents: null, management: 'bloom', payerName: 'Bloom', capacity: 2, changes: [],
    ...overrides,
    sharedRateCents: (overrides.soloRateCents ?? 7500) / 2,
  };
}

/** Tomorrow: two held cleanings, one ordinary one to move, two cancelled ones, and two room visits. */
export const bookingJobs: CleanerJob[] = [
  job('bc-cancelled', '3628 Trumbull', tomorrow, { reviewRequired: true, reviewReason: 'cancelled' }),
  job('bc-extended', '1420 Brush Park Lofts', tomorrow, { reviewRequired: true, reviewReason: 'extended', activeCleanerCount: 2 }),
  job('bc-late', '512 West Canfield', tomorrow, { activeCleanerCount: 1, jobInstructions: 'Strip both beds. Extra towels are in the hall closet.' }),
  job('bc-gone-1', '88 Corktown Row', tomorrow, { status: 'cancelled', activeCleanerCount: 0 }),
  job('bc-gone-2', 'Midtown Studio 4B', tomorrow, { status: 'cancelled', activeCleanerCount: 0 }),
  job('bc-visit-review', '4903 Lincoln Blvd', tomorrow, { houseId: 'design-lincoln', propertyId: 'design-dh1', roomIdentifiers: ['DH 1'], reviewRequired: true, reviewReason: 'extended', activeCleanerCount: 1, soloRateCents: 4500 }),
  // A visit cancelled when its only room's guest extended; a manager can still turn it into a common-space cleaning.
  job('bc-visit-cancelled', '1450 Brooklyn St', tomorrow, { houseId: 'design-brooklyn', propertyId: 'design-b1', roomIdentifiers: ['B 1'], status: 'cancelled', activeCleanerCount: 0, soloRateCents: 4500 }),
  // Already switched: the cleaner's view, with the option to decline.
  job('bc-general', '4903 Lincoln Blvd', localDay(3), { houseId: 'design-lincoln', propertyId: 'design-dh2', generalCleaning: true, activeCleanerCount: 1, myAssignmentId: 'design-assignment', soloRateCents: 6000 }),
  job('bc-visit-open', '4903 Lincoln Blvd', localDay(2), { houseId: 'design-lincoln', propertyId: 'design-dh3', roomIdentifiers: ['DH 3', 'DH 4'], activeCleanerCount: 1, soloRateCents: 9000 }),
];
const byId = (id: string) => bookingJobs.find(item => item.id === id);

const instructions = 'Strip and remake the bed.\nFresh towels on the dresser.\nCheck under the bed for left items.\nTake trash to the side bin.';
const room = (id: string, identifier: string, date: string, included: boolean, state: string) => ({ id, propertyId: `design-${identifier.replace(' ', '').toLowerCase()}`, identifier, included, state, date, instructions: included ? instructions : null, access: { code: '4821', entryNotes: 'Keypad on the side door.', parkingNotes: 'Street parking.' } });
const sharedSpaces = [['sp-bath', 'Shared bathroom', 'bathrooms'], ['sp-kit', 'Kitchen', 'kitchen'], ['sp-liv', 'Living room', 'living_room']].map(([id, label, type]) => ({ id, label, type: type as never, requiredPhoto: true as const, done: false, scope: 'shared' as const, propertyId: null }));
const sharedEntry = { entryType: 'keypad' as const, code: '2580', entryNotes: 'Front door keypad. Bedrooms stay locked.', version: 1 };
const generalHost = new Map<string, number>();
/** Shared spaces each switched visit covers; every one until the manager turns some off. */
const generalChoice = new Map<string, string[]>();
function visit(id: string): RoomVisit | undefined {
  const current = byId(id);
  if (!current?.houseId) return undefined;
  const rooms = current.generalCleaning ? [] : id === 'bc-visit-review' ? [room('t1', 'DH 1', localDay(3), true, 'review')]
    : id === 'bc-visit-cancelled' ? [room('t5', 'B 1', localDay(4), false, 'cancelled')]
    : [room('t3', 'DH 3', current.checkoutDate, true, 'accepted'), room('t4', 'DH 4', current.checkoutDate, true, 'accepted')];
  const cleaner = id === 'bc-general';
  return {
    job: current, startedAt: null, canManage: !cleaner, hostChargeCents: cleaner ? null : current.generalCleaning ? (generalHost.get(id) ?? 9000) : 6500,
    completion: { photos: false, supplies: false, maintenance: false },
    rooms, spaces: current.generalCleaning ? sharedSpaces.filter(space => !generalChoice.has(id) || generalChoice.get(id)!.includes(space.id)) : [...rooms.filter(r => r.included).map(r => ({ ...sharedSpaces[0], id: `sp-${r.id}`, label: `${r.identifier} bedroom`, type: 'bedrooms' as never, scope: 'room' as const, propertyId: r.propertyId })), ...sharedSpaces], proposals: [],
    sharedEntry: current.generalCleaning ? sharedEntry : null, generalDeclinable: cleaner && current.activeCleanerCount > 0,
    ...(cleaner ? {} : { commonPricing, generalSpaces: sharedSpaces.map(space => ({ id: space.id, label: space.label.replace(/^Shared /, '').replace(/^./, c => c.toUpperCase()), kind: String(space.type), selected: !generalChoice.has(id) || generalChoice.get(id)!.includes(space.id) })) }),
  };
}
const dollars = (cents: number) => `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`;
const generalNotice = (current: CleanerJob) => `${current.propertyName} on ${md(current.checkoutDate)} is now a common-space cleaning. Pay: ${dollars(current.soloRateCents / Math.max(current.activeCleanerCount, 1))}. You’re still assigned. Decline in the cleaning if it no longer works for you.`;
/** Switch to a common-space cleaning, as the database does: rooms leave, review clears, pay is the manager's, cleaners hear. */
/** The house's common-space price; owners of Bloom visits send no pay and get it, as the database does. */
const commonPricing = { hostCents: 4500, poolCents: 3000 };
function switchToGeneral(id: string, input: { payCents?: number; hostChargeCents?: number; spaces?: string[] }) {
  const current = byId(id);
  if (!current) return undefined;
  const data = { ...input, payCents: input.payCents ?? commonPricing.poolCents, hostChargeCents: input.hostChargeCents ?? commonPricing.hostCents };
  Object.assign(current, { generalCleaning: true, reviewRequired: false, reviewReason: null, status: 'open', soloRateCents: data.payCents, sharedRateCents: data.payCents / 2, roomIdentifiers: [], version: current.version + 1 });
  if (data.hostChargeCents != null) generalHost.set(id, data.hostChargeCents);
  if (data.spaces) generalChoice.set(id, data.spaces);
  if (current.activeCleanerCount > 0) bookingInbox.unshift({ id: `n${Date.now()}`, body: generalNotice(current), href: '/design', dismissible: true });
  return visit(id);
}

/** The sample cleaner's inbox: what Bloom sent after each booking change. */
type Inbox = { id: string; body: string; href: string; dismissible: boolean };
const md = (date: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${date}T12:00:00Z`));
const clock = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
export const bookingInbox: Inbox[] = [
  { id: 'n1', body: `Guest cancelled at 3628 Trumbull. Review the ${md(tomorrow)} cleaning.`, href: '/design', dismissible: true },
  { id: 'n2', body: `Guest extended their stay at 1420 Brush Park Lofts. Move or cancel the ${md(tomorrow)} cleaning.`, href: '/design', dismissible: true },
  { id: 'n3', body: `Guest extended their stay at 4903 Lincoln Blvd DH 1. Move or cancel the ${md(tomorrow)} cleaning.`, href: '/design', dismissible: true },
];

bookingInbox.unshift({ id: 'n0', body: generalNotice(byId('bc-general')!), href: '/design', dismissible: true });

const team = [{ id: 'a1', cleanerId: 'design-alexis', cleanerName: 'Alexis Thomas', avatarUrl: null }, { id: 'a2', cleanerId: 'design-sam', cleanerName: 'Sam Patel', avatarUrl: null }];
export const bookingAdminApi: NonNullable<BloomIntegration['admin']> = {
  properties: async () => ({ items: [], nextCursor: null }),
  users: async () => ({ items: [{ id: 'design-alexis', role: 'cleaner', displayName: 'Alexis Thomas', approvedCityId: 'design-detroit' }, { id: 'design-sam', role: 'cleaner', displayName: 'Sam Patel', approvedCityId: 'design-detroit' }, { id: 'design-priya', role: 'cleaner', displayName: 'Priya Shah', approvedCityId: 'design-detroit' }], nextCursor: null }),
  cityRequests: async () => ({ items: [], nextCursor: null }),
  resolveCityRequest: async () => {},
  sources: async () => ({ items: [], nextCursor: null }),
  property: async () => { throw new Error('Design preview'); },
  propertySources: async () => ({ items: [], nextCursor: null }),
  createProperty: async () => { throw new Error('Design preview'); },
  assignments: async jobId => team.slice(0, byId(jobId)?.activeCleanerCount ?? 0),
};

function checkoutChange(id: string, body: { checkoutTime: string; checkInTime: string }) {
  const current = byId(id);
  if (!current) return undefined;
  Object.assign(current, { startAt: instant(current.checkoutDate, body.checkoutTime), endAt: instant(current.checkoutDate, body.checkInTime), checkInAt: instant(current.checkoutDate, body.checkInTime), version: current.version + 1 });
  if (current.activeCleanerCount > 0) bookingInbox.unshift({ id: `n${Date.now()}`, body: `Your cleaning at ${current.propertyName} changed. It now runs ${md(current.checkoutDate)}, ${clock(current.startAt)}–${clock(current.endAt)}.`, href: '/design', dismissible: true });
  return { ...current };
}

/** Booking-change routes; `undefined` means "not handled here". */
export function bookingRoute(p: string, url: URL, method: string, body: unknown): unknown {
  if (p === '/notifications' && method === 'GET') { const offset = Number(url.searchParams.get('offset') ?? 0); return { items: bookingInbox.slice(offset, offset + 10), total: bookingInbox.length }; }
  if (p === '/notifications') { const id = (body as { id?: string; all?: boolean })?.id; if (id) bookingInbox.splice(bookingInbox.findIndex(item => item.id === id), 1); else bookingInbox.length = 0; return {}; }
  const change = p.match(/^\/jobs\/([^/]+)\/checkout-change$/);
  if (change && method === 'POST') return checkoutChange(change[1], body as never);
  const roomVisit = p.match(/^\/jobs\/([^/]+)\/room-visit$/);
  if (roomVisit && method === 'POST') {
    const request = body as { action: string; data: { payCents: number; hostChargeCents?: number } };
    if (request.action === 'general') return switchToGeneral(roomVisit[1], request.data);
    const current = byId(roomVisit[1]);
    if (request.action === 'decline_general' && current) { Object.assign(current, { activeCleanerCount: 0, myAssignmentId: null, version: current.version + 1 }); return { job: { ...current } }; }
  }
  if (roomVisit) return visit(roomVisit[1]);
  if (p === '/house-items') return [
    { id: 'hi-1', kind: 'supply', category: 'bathroom', name: 'Toilet paper', scope: 'room', value: 'low', reportedAt: null, revision: 1, proposed: false },
    { id: 'hi-2', kind: 'supply', category: 'kitchen', name: 'Dish soap', scope: 'shared', value: 'full', reportedAt: null, revision: 1, proposed: false },
    { id: 'hi-3', kind: 'maintenance', category: 'safety', name: 'Smoke detector battery', scope: 'room', value: null, reportedAt: null, revision: 1, proposed: false },
  ];
  const photos = p.match(/^\/jobs\/(bc-[^/]+)\/photos$/);
  if (photos) return [];
  return undefined;
}
