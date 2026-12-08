/* Design gallery: synthetic owner data, so owner screens render instantly with no session or network. Never used by app routes. */
import type { OwnerCalendarBlock, SessionUser } from '../../../contracts';
import type { OwnerListing, OwnerPerformance } from '../../../contracts/owner-hub';
import type { PayoutDetail, PayoutSummary } from '../../../contracts/payouts';
import type { CalendarAddCleaning } from '../../../contracts/calendar-add';

const tz = 'America/Detroit';
const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d); };
const ago = (hours: number) => new Date(Date.now() - hours * 3600000).toISOString();

export const ownerUser: SessionUser = { id: 'design-owner', role: 'owner', displayName: 'Jordan Lee', approvedCityId: null };

const supplies = (levels: (string | null)[]) => ['Toilet paper', 'Dish soap', 'Coffee pods', 'Paper towels'].map((name, index) => ({ supplyId: `s-${index}`, name, level: levels[index] as never, reportedAt: levels[index] ? ago(20 + index) : null }));
const sources = (id: string) => [{ id: `${id}-airbnb`, propertyId: id, provider: 'airbnb' as const, enabled: true, lastSuccessAt: ago(1), lastAttemptAt: ago(1), message: null }, { id: `${id}-vrbo`, propertyId: id, provider: 'vrbo' as const, enabled: true, lastSuccessAt: ago(30), lastAttemptAt: ago(2), message: 'Last sync failed. Retrying.' }];
const base = { timezone: tz, active: true, cityId: 'design-detroit', cityName: 'Detroit', currency: 'USD' as const, hostPayoutCents: null, maintenance: [] };

export const ownerListings: OwnerListing[] = [
  { ...base, id: 'design-trumbull', name: '3628 Trumbull', listingType: 'entire_home', bedroomCount: 3, bathroomCount: 2, nightlyGuestRateCents: 18500, supplies: supplies(['full', 'low', 'empty', 'moderate']), sources: sources('design-trumbull') },
  { ...base, id: 'design-canfield', name: '512 West Canfield', listingType: 'entire_home', bedroomCount: 2, bathroomCount: 1, nightlyGuestRateCents: 14200, supplies: supplies(['moderate', 'full', null, 'full']), sources: sources('design-canfield').slice(0, 1) },
  { ...base, id: 'design-room-a', name: 'Corktown House · Room A', listingType: 'room', houseId: 'design-house', houseName: 'Corktown House', roomIdentifier: 'A', bedroomCount: 1, bathroomCount: 1, nightlyGuestRateCents: 6800, supplies: supplies(['full', 'full', 'low', null]), sources: sources('design-room-a').slice(0, 1) },
  { ...base, id: 'design-room-b', name: 'Corktown House · Room B', listingType: 'room', houseId: 'design-house', houseName: 'Corktown House', roomIdentifier: 'B', bedroomCount: 1, bathroomCount: 1, nightlyGuestRateCents: 6400, supplies: supplies(['low', 'moderate', 'full', 'full']), sources: [] },
];

const stay = (id: string, listing: OwnerListing, start: number, nights: number, provider: 'airbnb' | 'vrbo' | 'manual', kind: OwnerCalendarBlock['kind'] = 'reservation'): OwnerCalendarBlock =>
  ({ id, propertyId: listing.id, propertyName: listing.name, timezone: tz, startDate: day(start), endDate: day(start + nights), providers: [provider], kind, removed: false, changes: [] });
const [trumbull, canfield, roomA, roomB] = ownerListings;
export const ownerCalendar: OwnerCalendarBlock[] = [
  stay('b1', trumbull, -9, 3, 'airbnb'), stay('b2', trumbull, -3, 4, 'airbnb'), stay('b3', trumbull, 2, 2, 'vrbo'), stay('b4', trumbull, 6, 5, 'airbnb'),
  stay('b5', canfield, -6, 2, 'vrbo'), stay('b6', canfield, 0, 3, 'airbnb'), stay('b7', canfield, 9, 4, 'manual'), stay('b8', canfield, 15, 3, 'airbnb', 'blocked'),
  stay('b9', roomA, -2, 2, 'airbnb'), stay('b10', roomA, 3, 6, 'airbnb'), stay('b11', roomB, -1, 1, 'airbnb'), stay('b12', roomB, 4, 2, 'airbnb', 'unknown'),
];
const cleaning = (id: string, listing: OwnerListing, offset: number, status: CalendarAddCleaning['status'], cleaners: string[]): CalendarAddCleaning =>
  ({ id, propertyId: listing.id, propertyName: listing.name, timezone: tz, date: day(offset), startTime: '11:00', endTime: '16:00', management: 'bloom', eligibleForCheckout: true, status, eligibleToMove: status === 'open', version: 1, assignedCleaners: cleaners.map((name, index) => ({ id: `${id}-c${index}`, name })) });
export const ownerCleanings: CalendarAddCleaning[] = [
  cleaning('c1', trumbull, -6, 'completed', ['Alexis Thomas']), cleaning('c2', trumbull, 1, 'open', ['Alexis Thomas', 'Sam Patel']), cleaning('c3', trumbull, 4, 'open', []),
  cleaning('c4', canfield, -4, 'completed', ['Sam Patel']), cleaning('c5', canfield, 3, 'open', ['Priya Shah']), cleaning('c6', roomA, 1, 'open', []), cleaning('c7', roomB, 0, 'open', ['Alexis Thomas']),
  cleaning('c9', canfield, 1, 'cancelled', []),
  // Room B's guest extended, so its owner-managed visit was cancelled; the owner can make it a common-space cleaning.
  { ...cleaning('c10', roomB, 1, 'cancelled', []), propertyName: 'Corktown House', management: 'private', houseId: 'design-house' },
];

const totals = (booked: number, blocked: number, total: number) => ({ bookedNights: booked, blockedNights: blocked, occupiedNights: booked + blocked, unbookedNights: total - booked - blocked, checkIns: Math.round(booked / 3), occupancy: booked / total,
  coverage: { status: 'complete' as const, from: day(-30), toExclusive: day(0), eligibleUnitNights: total, totalUnitNights: total, message: '' },
  platformShare: [{ platform: 'airbnb' as const, nights: Math.round(booked * 0.7), share: 0.7 }, { platform: 'vrbo' as const, nights: Math.round(booked * 0.2), share: 0.2 }, { platform: 'manual' as const, nights: Math.round(booked * 0.1), share: 0.1 }] });
const performance = (propertyId?: string): OwnerPerformance => {
  const rows = ownerListings.filter(item => !propertyId || item.id === propertyId).map((item, index) => ({ propertyId: item.id, propertyName: item.name, ...totals(18 - index * 3, 2, 30) }));
  return { from: day(-30), toExclusive: day(0), totals: totals(rows.reduce((sum, row) => sum + row.bookedNights, 0), rows.length * 2, rows.length * 30), properties: rows, assumption: 'Nights are counted in each property’s local time.' };
};

const payoutPeople = [
  { id: 'p-alexis', name: 'Alexis Thomas', preferredMethod: 'Zelle' as const, totalDueCents: 15000, paidToDateCents: 42000, reviewCount: 0, payoutAccount: { status: 'verified' as const, payoutsEnabled: true, bankName: 'Chase', bankLast4: '4821' } },
  { id: 'p-sam', name: 'Sam Patel', preferredMethod: 'Venmo' as const, totalDueCents: 7500, paidToDateCents: 21500, reviewCount: 1, payoutAccount: { status: 'onboarding' as const, payoutsEnabled: false, bankName: null, bankLast4: null } },
  { id: 'p-priya', name: 'Priya Shah', preferredMethod: null, totalDueCents: 0, paidToDateCents: 18000, reviewCount: 0, payoutAccount: { status: 'not_connected' as const, payoutsEnabled: false, bankName: null, bankLast4: null } },
];
const payouts: PayoutSummary = { people: payoutPeople, totalOutstandingCents: 22500, paidToDateCents: 81500, reviewCount: 1, unassignedReviewCount: 0, achEnabled: false };
const payoutDetail = (id: string): PayoutDetail => {
  const person = payoutPeople.find(item => item.id === id) ?? payoutPeople[0];
  return { ...person,
    cleanings: [
      { id: `${id}-1`, jobId: 'c1', propertyName: trumbull.name, cleaningDate: day(-6), participation: 'solo', originalEarningsCents: 7500, adjustmentCents: 0, paidCents: 0, remainingCents: 7500, status: 'unpaid', reviewReason: null, comments: null, adjustments: [] },
      { id: `${id}-2`, jobId: 'c4', propertyName: canfield.name, cleaningDate: day(-4), participation: 'shared', originalEarningsCents: 3750, adjustmentCents: 500, paidCents: 2000, remainingCents: 2250, status: 'partial', reviewReason: null, comments: 'Extra laundry load.', adjustments: [{ id: 'adj1', amountCents: 500, reason: 'Extra laundry', enteredBy: 'Jordan Lee', createdAt: ago(60) }] },
      { id: `${id}-3`, jobId: 'c8', propertyName: roomA.name, cleaningDate: day(-12), participation: 'solo', originalEarningsCents: 4000, adjustmentCents: 0, paidCents: 4000, remainingCents: 0, status: 'paid', reviewReason: null, comments: null, adjustments: [] },
    ],
    payments: [{ id: 'pay1', amountCents: 6000, method: 'Zelle', rail: 'manual', settlementStatus: 'settled', estimatedArrivalDate: null, failureMessage: null, paymentDate: day(-3), note: null, enteredBy: 'Jordan Lee', createdAt: ago(72), allocations: [{ cleaningId: `${id}-3`, amountCents: 4000, propertyName: roomA.name, cleaningDate: day(-12) }, { cleaningId: `${id}-2`, amountCents: 2000, propertyName: canfield.name, cleaningDate: day(-4) }], voidedAt: null, voidedBy: null, voidReason: null }],
  };
};
const ownerBilling = {
  achEnabled: false,
  ownerId: 'design-owner',
  balanceDueCents: 18500,
  paidToDateCents: 54000,
  billingMethod: { status: 'not_connected' as const, autopayEnabled: false, bankName: null, bankLast4: null },
  plan: { id: 'anthurium' as const, name: 'Anthurium' as const, status: 'active' as const },
  houses: [
    { id: 'design-house', address: '1450 Brooklyn St, Detroit, MI', name: null, kind: 'room_house' as const, roomCount: 2 },
    { id: 'design-trumbull', address: '3628 Trumbull Ave, Detroit, MI', name: trumbull.name, kind: 'entire_home' as const, roomCount: null },
    { id: 'design-canfield', address: '512 W Canfield St, Detroit, MI', name: canfield.name, kind: 'entire_home' as const, roomCount: null },
  ],
  charges: [
    { id: 'ch-1', kind: 'cleaning' as const, description: 'Turnover cleaning · 3628 Trumbull', serviceDate: day(-4), propertyName: trumbull.name, amountCents: 9500, paidCents: 0, remainingCents: 9500, status: 'unpaid' as const, createdAt: ago(90) },
    { id: 'ch-2', kind: 'cleaning' as const, description: 'Turnover cleaning · 512 West Canfield', serviceDate: day(-2), propertyName: canfield.name, amountCents: 9000, paidCents: 0, remainingCents: 9000, status: 'unpaid' as const, createdAt: ago(40) },
    { id: 'ch-3', kind: 'cohosting' as const, description: 'Monthly co-hosting service fee', serviceDate: day(-15), propertyName: trumbull.name, amountCents: 54000, paidCents: 54000, remainingCents: 0, status: 'paid' as const, createdAt: ago(360) },
  ],
  payments: [
    { id: 'obp-1', amountCents: 54000, method: 'Bank transfer' as const, rail: 'manual' as const, settlementStatus: 'settled' as const, paymentDate: day(-14), estimatedArrivalDate: null, note: 'Monthly invoice settled', failureMessage: null, voidedAt: null, voidReason: null, createdAt: ago(330) },
  ],
};
const adminBilling = {
  achEnabled: false,
  totalOutstandingCents: 31500,
  collectedToDateCents: 128000,
  owners: [
    { id: 'design-owner', name: 'Jordan Lee', balanceDueCents: 18500, paidToDateCents: 54000, billingMethod: { status: 'active' as const, autopayEnabled: true, bankName: 'Chase', bankLast4: '9104' } },
    { id: 'design-owner-2', name: 'Casey Morgan', balanceDueCents: 13000, paidToDateCents: 74000, billingMethod: { status: 'not_connected' as const, autopayEnabled: false, bankName: null, bankLast4: null } },
  ],
};

const drafts = [
  { id: 'draft-1', name: 'Corktown House · Room C', houseId: 'design-house', houseName: 'Corktown House', address: '1450 Brooklyn St, Detroit, MI', timezone: tz, listingType: 'room', identifier: 'C', label: 'Garden room', listingUrl: null, image: null, revision: 1, data: {} },
  { id: 'draft-2', name: '88 Corktown Row', houseId: null, houseName: null, address: '88 Corktown Row, Detroit, MI', timezone: tz, listingType: 'entire_home', identifier: null, label: null, listingUrl: null, image: null, revision: 1, data: {} },
];

const propertyPeople = (propertyId: string) => ({ propertyId, bloomOwned: false,
  members: [{ id: 'design-owner', displayName: 'Jordan Lee', imageUrl: null, location: 'Detroit' }, { id: 'p-casey', displayName: 'Casey Morgan', imageUrl: null, location: 'Ann Arbor' }],
  invitations: [{ id: 'inv-1', email: 'partner@example.com', status: 'sent', expiresAt: ago(-72) }] });
const cleaningTeam = (propertyId: string) => ({ propertyId, management: propertyId === 'design-canfield' ? 'private' : 'bloom', bloomApproved: true, coverage: 'available', requestStatus: 'accepted', capacity: 2, totalCents: 7500, payerOwnerId: 'design-owner', hostChargeCents: 9000,
  members: [{ id: 'p-alexis', name: 'Alexis Thomas', defaultAssigned: true, individualAmountCents: 3750, needsResolution: false }, { id: 'p-sam', name: 'Sam Patel', defaultAssigned: false, individualAmountCents: null, needsResolution: false }],
  invitations: [{ id: 'tinv-1', email: 'newcleaner@example.com', status: 'sent', expiresAt: ago(-48) }] });
const cleaningConfig = { version: 1, rooms: [{ id: 'r-bed', type: 'bedrooms', label: 'Bedroom', requiredPhoto: true }, { id: 'r-bath', type: 'bathrooms', label: 'Bathroom', requiredPhoto: true }, { id: 'r-kit', type: 'kitchen', label: 'Kitchen', requiredPhoto: true }], supplies: [{ id: 's-0', name: 'Toilet paper' }, { id: 's-1', name: 'Dish soap' }] };
const pushSettings = { unclaimed: true, assignments: true, teammates: true, changes: true, payments: true, coverage: true, calendar: true, requests: true, payouts: true, invitations: true, transport: 'native', nativeEnabled: false, vapidPublicKey: null, accountId: 'design-owner', accountName: 'Jordan Lee', pushEnabled: false, opportunities: true, lowSupplies: true, maintenance: true, starts: true, role: 'owner', completions: true, verified: false, linked: false, newJobs: true, reminders: true, configured: true };

const pricing = { firstHostCents: 4500, additionalHostCents: 2500, firstPoolCents: 4000, additionalPoolCents: 2000 };
const rentalModel = (id: string) => {
  const listing = ownerListings.find(item => item.id === id);
  const room = listing?.listingType === 'room';
  return {
    listing: { id, name: listing?.name ?? 'Listing', listingType: room ? 'room' : 'entire_home', status: 'active', houseId: room ? 'design-house' : null, channelCheckRequired: false, archivedAt: null, canConvert: true },
    house: room ? { id: 'design-house', name: 'Corktown House', address: '1450 Brooklyn St, Detroit, MI', timezone: tz, pricing: { ...pricing, revision: 1 }, sharedSpaces: [{ id: 'sp-k', kind: 'kitchen', label: 'Kitchen' }, { id: 'sp-l', kind: 'living_room', label: 'Living room' }] } : null,
    rooms: room ? ownerListings.filter(item => item.houseId === 'design-house').map(item => ({ id: item.id, name: item.name, identifier: item.roomIdentifier ?? null, status: 'active', nightlyRateCents: item.nightlyGuestRateCents, hasEntry: true, hasChannel: item.sources.length > 0, channelCheckRequired: false })) : null,
    pendingMerge: null, splitDefaults: room ? null : { reusesHouse: false, pricing, sharedSpaces: [{ kind: 'kitchen', label: 'Kitchen' }], blockedByClaimedCleaning: false }, mergePreview: null,
  };
};
const item = (id: string, kind: 'supply' | 'maintenance', category: string, name: string, scope: 'room' | 'shared', value: string | null) => ({ id, kind, category, name, scope, value, reportedAt: value ? ago(30) : null, revision: 1, proposed: false });
const houseItems = [
  item('hi-1', 'supply', 'bathroom', 'Toilet paper', 'room', 'low'), item('hi-2', 'supply', 'kitchen', 'Dish soap', 'shared', 'full'), item('hi-3', 'supply', 'kitchen', 'Coffee pods', 'shared', 'empty'),
  item('hi-4', 'maintenance', 'hvac', 'Furnace filter', 'shared', null), item('hi-5', 'maintenance', 'safety', 'Smoke detector battery', 'room', null),
];

/** Answers owner-hub reads; `undefined` means "not an owner fixture". */
/** Room B's cancelled visit, as the owner's room-visit dialog loads it. */
/** The shared job record a calendar cleaning carries, as the server adds it. */
function ownerJob(c: CalendarAddCleaning) {
  const at = (time: string) => new Date(`${c.date}T${time}:00-05:00`).toISOString();
  const room = !!c.houseId, pay = generalPay.get(c.id) ?? (room ? 4000 : 9000);
  return { id: c.id, propertyId: c.propertyId, propertyName: c.propertyName, cityId: 'design-detroit', checkoutDate: c.date, startAt: at(c.startTime), endAt: at(c.endTime), timezone: tz, status: c.status, reviewRequired: false, version: c.version, soloRateCents: pay, sharedRateCents: pay / 2, activeCleanerCount: c.assignedCleaners.length, myAssignmentId: null, myCompletedPayCents: null, management: c.management, payerName: c.management === 'private' ? 'Jordan Lee' : 'Bloom', capacity: room ? 1 : 2, houseId: c.houseId ?? null, generalCleaning: room && c.status === 'open', changes: [] };
}
function ownerVisit(id: string) {
  const c = ownerCleanings.find(item => item.id === id && item.houseId);
  if (!c) return undefined;
  const general = c.status === 'open';
  return {
    job: ownerJob(c),
    startedAt: null, canManage: true, hostChargeCents: null, completion: { photos: false, supplies: false, maintenance: false },
    rooms: general ? [] : [{ id: 't-b', propertyId: 'design-room-b', identifier: 'B', included: false, state: 'cancelled', date: day(4), instructions: null, access: null }],
    spaces: general ? [{ id: 'sp-k', label: 'Kitchen', type: 'kitchen', requiredPhoto: true, done: false, scope: 'shared', propertyId: null }, { id: 'sp-l', label: 'Living room', type: 'living_room', requiredPhoto: true, done: false, scope: 'shared', propertyId: null }, { id: 'sp-b', label: 'Bathroom', type: 'bathrooms', requiredPhoto: true, done: false, scope: 'shared', propertyId: null }].filter(space => !ownerChoice.has(id) || ownerChoice.get(id)!.includes(space.id)) : [],
    proposals: [], sharedEntry: general ? { entryType: 'keypad', code: '1450', entryNotes: 'Front door keypad.', version: 1 } : null, generalDeclinable: false,
    generalSpaces: [{ id: 'sp-k', label: 'Kitchen', kind: 'kitchen', selected: !ownerChoice.has(id) || ownerChoice.get(id)!.includes('sp-k') }, { id: 'sp-l', label: 'Living room', kind: 'living_room', selected: !ownerChoice.has(id) || ownerChoice.get(id)!.includes('sp-l') }, { id: 'sp-b', label: 'Bathroom', kind: 'bathroom', selected: !ownerChoice.has(id) || ownerChoice.get(id)!.includes('sp-b') }],
  };
}
const generalPay = new Map<string, number>();
const ownerChoice = new Map<string, string[]>();

export function ownerRoute(p: string, url: URL): unknown {
  const roomVisit = p.match(/^\/jobs\/([^/]+)\/room-visit$/)?.[1];
  if (roomVisit) return ownerVisit(roomVisit);
  if (p === '/me') return ownerUser;
  if (p === '/owner/listings') return { items: ownerListings, nextCursor: null };
  if (p === '/owner/calendar') return ownerCalendar;
  if (p === '/calendar/add/cleanings') return ownerCleanings.map(item => ({ ...item, job: ownerJob(item) }));
  if (p === '/jobs/pins') return ownerCleanings.filter(item => item.date === url.searchParams.get('date') && item.status !== 'cancelled').map((item, index) => ({ jobId: item.id, latitude: 42.33 + index * 0.012, longitude: -83.06 - index * 0.01 }));
  if (p === '/owner/performance') return performance(url.searchParams.get('propertyId') ?? undefined);
  if (p === '/owner/payouts' || p === '/admin/payouts') return payouts;
  const payout = p.match(/^\/(?:owner|admin)\/payouts\/([^/]+)$/)?.[1];
  if (payout) return payoutDetail(payout);
  if (p === '/owner/billing') return ownerBilling;
  if (p === '/admin/billing') return adminBilling;
  if (p === '/listing-drafts') return drafts;
  if (p === '/activity') return { items: [], total: 0 };
  if (p === '/property-invitations' || p === '/admin/invitations') return [];
  if (p === '/cities') return [{ id: 'design-detroit', name: 'Detroit', active: true }];
  if (p === '/notifications') return { items: [], unread: 0, hasMore: false };
  if (p === '/push/settings') return pushSettings;
  if (p === '/house-items') return houseItems;
  const ownerSources = p.match(/^\/owner\/properties\/([^/]+)\/calendar-sources$/);
  if (ownerSources) return { items: ownerListings.find(listing => listing.id === ownerSources[1])?.sources ?? [], nextCursor: null };
  const config = p.match(/^\/owner\/properties\/[^/]+\/cleaning-config$/);
  if (config) return cleaningConfig;
  if (/^\/properties\/[^/]+\/cleaning-team\/jobs$/.test(p)) return [];
  const property = p.match(/^\/properties\/([^/]+)\/([\w-]+)$/);
  if (property) {
    const [, , what] = property;
    if (what === 'people') return propertyPeople(property[1]);
    if (what === 'rental-model') return rentalModel(property[1]);
    if (what === 'visit-pricing') return { ...pricing, revision: 1 };
    if (what === 'spaces') return [{ id: 'sp-bed', label: 'Bedroom', scope: 'room', kind: 'bedroom', revision: 1 }, { id: 'sp-bath', label: 'Bathroom', scope: 'room', kind: 'bathroom', revision: 1 }, { id: 'sp-k', label: 'Kitchen', scope: 'shared', kind: 'kitchen', revision: 1 }];
    if (what === 'room-setup') return { sharedKinds: ['kitchen', 'living_room'], pricing, hasAccess: true, canEdit: true };
    if (what === 'calendar-export') return { enabled: true, url: 'https://bloomhub.co/ical/design-example.ics', lastFetchedAt: ago(3), ownerConfirmedAt: ago(200) };
    if (what === 'airbnb') return { listingUrl: null, image: null, status: 'none', revision: 1, canEdit: true };
    if (what === 'access-info') return { info: { entryType: 'lockbox', code: '4821', entryNotes: 'Side door lockbox.', parking: ['street'], garageCode: '', parkingNotes: 'Free street parking.', version: 1 }, instructions: 'Leave keys on the counter.', canEdit: true };
    if (what === 'cleaning-team') return cleaningTeam(property[1]);
  }
  return undefined;
}

/** Wraps fetch (outside the cleaner fixtures) so owner screens never reach the server. */
export function installOwnerFixtures() {
  if (typeof window === 'undefined' || (window as { __bloomOwnerDesign?: boolean }).__bloomOwnerDesign) return;
  (window as { __bloomOwnerDesign?: boolean }).__bloomOwnerDesign = true;
  const inner = window.fetch.bind(window);
  const missing = ((window as { __designMissing?: string[] }).__designMissing = [] as string[]);
  window.fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url;
    const path = raw.replace(location.origin, '');
    if (!path.startsWith('/api')) return inner(input, init);
    const url = new URL(path, location.origin);
    const p = url.pathname.replace(/^\/api/, '');
    const method = (init?.method ?? 'GET').toUpperCase();
    // Checkout changes save in memory so the owner calendar shows the new window.
    const moved = method === 'POST' ? p.match(/^\/jobs\/([^/]+)\/checkout-change$/)?.[1] : undefined;
    const target = ownerCleanings.find(item => item.id === moved);
    // Switching a cancelled room visit to a common-space cleaning reopens it in memory.
    const switching = method === 'POST' ? p.match(/^\/jobs\/([^/]+)\/room-visit$/)?.[1] : undefined;
    const visitCleaning = ownerCleanings.find(item => item.id === switching);
    if (visitCleaning && typeof init?.body === 'string') {
      const body = JSON.parse(init.body);
      if (body.action === 'general') { generalPay.set(visitCleaning.id, body.data.payCents); if (body.data.spaces) ownerChoice.set(visitCleaning.id, body.data.spaces); Object.assign(visitCleaning, { status: 'open', version: visitCleaning.version + 1 }); return Response.json({ data: ownerVisit(visitCleaning.id) }); }
    }
    if (target && typeof init?.body === 'string') { const body = JSON.parse(init.body); Object.assign(target, { startTime: body.checkoutTime, endTime: body.checkInTime, version: target.version + 1 }); return Response.json({ data: {} }); }
    if (method !== 'GET' && !/\/read-url$/.test(p)) return Response.json({ error: { code: 'FORBIDDEN', message: 'Design preview: changes are not saved.', requestId: 'design' } }, { status: 403 });
    const data = ownerRoute(p, url);
    if (data !== undefined) return Response.json({ data });
    const fallback = await inner(input, init);
    if (fallback.status === 503) missing.push(p);
    return fallback;
  };
}
