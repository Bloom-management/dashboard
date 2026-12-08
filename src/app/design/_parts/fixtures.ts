/* Design gallery fixtures. Synthetic data only; used by the admin-only /design frames, never by app routes. */
import type { CleanerJob, SessionUser } from '../../../contracts';
import type { BloomIntegration } from '../../../components/bloom/integration';
import { bookingAdmin, bookingJobs, bookingRoute } from './booking-fixtures';

/** Booking-change frames run as an admin on the booking scenarios. */
let bookingMode = false;
export function enableBookingFixtures() { bookingMode = true; }

const HOUR = 3600000;
const tz = 'America/Detroit';
export const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
const at = (offsetHours: number) => new Date(Date.now() + offsetHours * HOUR).toISOString();

export const cleanerUser: SessionUser = { id: 'design-cleaner', role: 'cleaner', displayName: 'Alex Rivera', approvedCityId: 'design-detroit', bloomPoolStatus: 'approved', bloomNetworkEnabled: true };

function job(id: string, name: string, overrides: Partial<CleanerJob>): CleanerJob {
  return {
    id, propertyId: `prop-${id}`, propertyName: name, cityId: 'design-detroit', checkoutDate: today,
    startAt: at(-1), endAt: at(3), timezone: tz, checkInAt: null, started: false,
    status: 'open', reviewRequired: false, version: 1, soloRateCents: 7500, sharedRateCents: 3750,
    activeCleanerCount: 0, myAssignmentId: null, myCompletedPayCents: null, management: 'bloom', payerName: 'Bloom', capacity: 2, changes: [],
    ...overrides,
  };
}

/** One job per visual state: check-in tone × slots × assignment × status. */
export const jobs: CleanerJob[] = [
  job('urgent', '3628 Trumbull', { startAt: at(-1), endAt: at(2), checkInAt: at(2.5), activeCleanerCount: 1 }),
  job('soon', '1420 Brush Park Lofts', { startAt: at(1), endAt: at(5), checkInAt: at(6) }),
  job('calm', '88 Corktown Row', { startAt: at(-2), endAt: at(2), checkInAt: at(26) }),
  job('none', 'Midtown Studio 4B', { activeCleanerCount: 2, checkInAt: null }),
  job('mine', '512 West Canfield', { activeCleanerCount: 1, myAssignmentId: 'design-assignment', checkInAt: at(5) }),
  job('review', 'Eastern Market Flat', { reviewRequired: true, checkInAt: at(4) }),
  job('private', 'Woodbridge House', { management: 'private', payerName: 'Jordan Lee', myAgreedPayCents: 6000, checkInAt: at(7) }),
  job('done', 'Lafayette Park 12', { status: 'completed', activeCleanerCount: 1, startAt: at(-6), endAt: at(-2), checkInAt: at(1) }),
];
export const jobById = (id: string) => jobs.find(item => item.id === id) ?? jobs[0];

const config = {
  version: 1,
  rooms: [
    { id: 'r-bed', type: 'bedrooms', label: 'Bedroom', requiredPhoto: true },
    { id: 'r-bath', type: 'bathrooms', label: 'Bathroom', requiredPhoto: true },
    { id: 'r-kit', type: 'kitchen', label: 'Kitchen', requiredPhoto: true },
    { id: 'r-liv', type: 'living_room', label: 'Living room', requiredPhoto: true },
  ],
  supplies: [{ id: 's-tp', name: 'Toilet paper' }, { id: 's-soap', name: 'Dish soap' }, { id: 's-coffee', name: 'Coffee pods' }],
};

/** Existing listings, including one shared house, so the room flow can offer a house. */
export const designListings = [
  { id: 'design-l1', name: '3628 Trumbull', houseId: null, houseName: null },
  { id: 'design-l2', name: 'Corktown House · Room A', houseId: 'design-house', houseName: 'Corktown House' },
] as never[];

export const designIntegration: BloomIntegration = {
  listCities: async () => [{ id: 'design-detroit', name: 'Detroit', active: true }, { id: 'design-ann-arbor', name: 'Ann Arbor', active: true }],
  getMyCityRequest: async () => null,
  getInstructions: async () => ({ instructions: 'Lockbox on the side door. Leave keys on the kitchen counter.', address: '3628 Trumbull Ave, Detroit, MI' }),
  ownerProperties: async () => jobs.map(item => ({ id: item.propertyId, name: item.propertyName })),
  accountControl: () => null,
};

/** On-call fixtures: other cleaners in queue order per day; the design cleaner's own weeks are kept in memory. */
const onCallPeople = [['Sam Patel', '#3F6AA8'], ['Jordan Lee', '#6E55A8'], ['Priya Shah', '#3D7A4E'], ['Marcus Bell', '#A8531C'], ['Dana Kim', '#B4506F']]
  .map(([name, color], index) => ({ id: `oc-${index}`, name, color, initials: name.split(' ').map(part => part[0]).join('') }));
const myOnCall = new Map<string, number[]>();
const isoPlus = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
function onCallWeek(start: string) {
  const seed = Number(start.slice(5, 7)) * 31 + Number(start.slice(8, 10));
  // 0–5 cleaners per day, so empty ("Nobody"), single, stacked and +N days all appear.
  const days = Array.from({ length: 7 }, (_, day) => onCallPeople.slice(0, (seed + day * 2) % 6));
  return { start, end: isoPlus(start, 6), youIn: myOnCall.has(start), daysOff: myOnCall.get(start) ?? [], days };
}
function onCall(p: string, url: URL, method: string, body: unknown): unknown {
  if (p === '/cleaner/on-call') {
    const from = url.searchParams.get('from') ?? today, to = url.searchParams.get('to') ?? today;
    const weeks = [];
    for (let start = isoPlus(from, -new Date(`${from}T12:00:00Z`).getUTCDay()); start <= to; start = isoPlus(start, 7)) weeks.push(onCallWeek(start));
    return { today, me: { id: cleanerUser.id, name: cleanerUser.displayName, initials: 'AR', color: '#B4506F' }, weeks };
  }
  const start = p.match(/^\/cleaner\/on-call\/(\d{4}-\d{2}-\d{2})$/)?.[1];
  if (!start) return undefined;
  if (method === 'DELETE') myOnCall.delete(start); else myOnCall.set(start, ((body as { daysOff?: number[] })?.daysOff ?? []).slice().sort());
  return onCallWeek(start);
}

function routes(path: string, method: string, body?: unknown): unknown {
  const url = new URL(path, location.origin);
  const p = url.pathname.replace(/^\/api/, '');
  const id = p.match(/^\/jobs\/([^/]+)\//)?.[1];
  if (p.startsWith('/cleaner/on-call')) return onCall(p, url, method, body);
  if (bookingMode) {
    const handled = bookingRoute(p, url, method, body);
    if (handled !== undefined) return handled;
    if (p === '/me') return bookingAdmin;
    if (p === '/jobs') { const from = url.searchParams.get('from') ?? '', to = url.searchParams.get('to') ?? '9999'; return bookingJobs.filter(item => item.checkoutDate >= from && item.checkoutDate <= to); }
    if (p === '/owner/calendar') return [];
  }
  if (p === '/me') return cleanerUser;
  if (p === '/jobs') return jobs;
  if (p === '/jobs/pins') return jobs.map((item, index) => ({ jobId: item.id, latitude: 42.33 + index * 0.012, longitude: -83.06 - index * 0.01 }));
  if (p === '/cities') return [{ id: 'design-detroit', name: 'Detroit', active: true }];
  if (p === '/city-change-requests/current') return null;
  if (p === '/notifications') return { items: [], unread: 0, hasMore: false };
  if (p === '/cleaner/team-invitations') return { items: [] };
  if (p === '/property-invitations') return [];
  if (p === '/cleaner/payouts') {
    const cleanings = [
      { id: 'cp-1', jobId: 'done', propertyName: '3628 Trumbull', cleaningDate: today, participation: 'solo' as const, originalEarningsCents: 9500, adjustmentCents: 1000, paidCents: 0, remainingCents: 10500, status: 'unpaid' as const, reviewReason: null, comments: 'Deep clean bonus', adjustments: [{ id: 'adj-1', amountCents: 1000, reason: 'Deep clean bonus', enteredBy: 'Admin', createdAt: at(-2) }] },
      { id: 'cp-2', jobId: 'mine', propertyName: '512 West Canfield', cleaningDate: isoPlus(today, -5), participation: 'shared' as const, originalEarningsCents: 4500, adjustmentCents: 0, paidCents: 4500, remainingCents: 0, status: 'paid' as const, reviewReason: null, comments: null, adjustments: [] },
      { id: 'cp-3', jobId: 'calm', propertyName: '88 Corktown Row', cleaningDate: isoPlus(today, -28), participation: 'solo' as const, originalEarningsCents: 8500, adjustmentCents: 0, paidCents: 8500, remainingCents: 0, status: 'paid' as const, reviewReason: null, comments: null, adjustments: [] },
    ];
    const payments = [
      { id: 'pay-c1', amountCents: 13000, method: 'Zelle' as const, rail: 'manual' as const, settlementStatus: 'settled' as const, estimatedArrivalDate: null, failureMessage: null, paymentDate: isoPlus(today, -3), note: 'Weekly Bloom payout', enteredBy: 'Admin', createdAt: at(-70), allocations: [{ cleaningId: 'cp-2', amountCents: 4500, propertyName: '512 West Canfield', cleaningDate: isoPlus(today, -5) }, { cleaningId: 'cp-3', amountCents: 8500, propertyName: '88 Corktown Row', cleaningDate: isoPlus(today, -28) }], voidedAt: null, voidedBy: null, voidReason: null },
    ];
    const bloomDetail = { id: cleanerUser.id, name: cleanerUser.displayName, preferredMethod: 'Zelle' as const, totalDueCents: 10500, paidToDateCents: 13000, reviewCount: 0, payoutAccount: { status: 'not_connected' as const, payoutsEnabled: false, bankName: null, bankLast4: null }, cleanings, payments };
    return { ...bloomDetail, nextPayoutAt: at(48), payoutTimezone: tz, achEnabled: false, payers: [{ payerId: null, payerName: 'Bloom Cleaning', payerType: 'bloom' as const, detail: bloomDetail }, { payerId: 'design-owner', payerName: 'Jordan Lee', payerType: 'owner' as const, detail: { ...bloomDetail, totalDueCents: 6000, cleanings: [{ ...cleanings[0], id: 'cp-o1', propertyName: 'Woodbridge House', originalEarningsCents: 6000, adjustmentCents: 0, remainingCents: 6000, adjustments: [] }], payments: [] } }] };
  }
  if (p === '/admin/payouts') return { people: [{ id: 'p-alexis', name: 'Alexis Thomas', preferredMethod: 'Zelle', totalDueCents: 15000, paidToDateCents: 42000, reviewCount: 0, payoutAccount: { status: 'verified', payoutsEnabled: true, bankName: 'Chase', bankLast4: '4821' } }, { id: 'p-sam', name: 'Sam Patel', preferredMethod: 'Venmo', totalDueCents: 7500, paidToDateCents: 21500, reviewCount: 1, payoutAccount: { status: 'not_connected', payoutsEnabled: false, bankName: null, bankLast4: null } }], totalOutstandingCents: 22500, paidToDateCents: 63500, reviewCount: 1, unassignedReviewCount: 0, achEnabled: false };
  if (p.startsWith('/admin/payouts/')) return { id: 'p-alexis', name: 'Alexis Thomas', preferredMethod: 'Zelle', totalDueCents: 15000, paidToDateCents: 42000, reviewCount: 0, payoutAccount: { status: 'verified', payoutsEnabled: true, bankName: 'Chase', bankLast4: '4821' }, cleanings: [{ id: 'ac-1', jobId: 'done', propertyName: '3628 Trumbull', cleaningDate: today, participation: 'solo', originalEarningsCents: 9500, adjustmentCents: 0, paidCents: 0, remainingCents: 9500, status: 'unpaid', reviewReason: null, comments: null, adjustments: [] }, { id: 'ac-2', jobId: 'mine', propertyName: '512 West Canfield', cleaningDate: isoPlus(today, -3), participation: 'shared', originalEarningsCents: 5500, adjustmentCents: 0, paidCents: 0, remainingCents: 5500, status: 'unpaid', reviewReason: null, comments: null, adjustments: [] }], payments: [] };
  if (p === '/admin/billing') return { achEnabled: false, totalOutstandingCents: 31500, collectedToDateCents: 128000, owners: [{ id: 'design-owner', name: 'Jordan Lee', balanceDueCents: 18500, paidToDateCents: 54000, billingMethod: { status: 'active', autopayEnabled: true, bankName: 'Chase', bankLast4: '9104' } }, { id: 'design-owner-2', name: 'Casey Morgan', balanceDueCents: 13000, paidToDateCents: 74000, billingMethod: { status: 'not_connected', autopayEnabled: false, bankName: null, bankLast4: null } }] };
  if (p.endsWith('/access-info')) return { info: { entryType: 'lockbox', code: '4821', entryNotes: 'Side door lockbox.', parking: ['street'], garageCode: '', parkingNotes: 'Free street parking.', version: 1 }, instructions: 'Leave keys on the counter.', canEdit: false };
  if (id) {
    const current = jobById(id);
    if (p.endsWith('/team')) return Array.from({ length: current.activeCleanerCount }, (_, slot) => ({ id: `c${slot}`, displayName: slot ? 'Sam Patel' : 'Alex Rivera', avatarUrl: null, slot }));
    if (p.endsWith('/photos')) return [];
    if (p.endsWith('/supplies')) return { supplies: config.supplies, reports: [{ supplyId: 's-tp', level: 'low', reportedAt: at(-30) }] };
    if (p.endsWith('/details')) return { instructions: 'Lockbox on the side door.', address: '3628 Trumbull Ave' };
    if (p.endsWith('/journey') || p.endsWith('/start')) return { job: current, config, startedAt: p.endsWith('/start') ? new Date().toISOString() : null, startedBy: null, previousReports: [], previousMaintenance: [], receipt: null };
    if (p.endsWith('/handoff')) return { revision: 0, draft: null, senderId: null, senderName: null, missing: [] };
    if (p.endsWith('/claim')) return { ...current, activeCleanerCount: current.activeCleanerCount + 1, myAssignmentId: 'design-assignment', version: current.version + 1 };
  }
  void method;
  return undefined;
}

/** Answers same-origin /api calls from fixtures so dialogs and hubs render without a session. */
export function installDesignFetch() {
  if (typeof window === 'undefined' || (window as { __bloomDesign?: boolean }).__bloomDesign) return;
  (window as { __bloomDesign?: boolean }).__bloomDesign = true;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url;
    if (!path.startsWith('/api') && !path.startsWith(`${location.origin}/api`)) return nativeFetch(input, init);
    const data = routes(path.replace(location.origin, ''), init?.method ?? 'GET', typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
    if (data === undefined) return Response.json({ error: { code: 'CONFIGURATION_ERROR', message: `Design fixture missing for ${path}`, requestId: 'design' } }, { status: 503 });
    return Response.json({ data });
  };
}
