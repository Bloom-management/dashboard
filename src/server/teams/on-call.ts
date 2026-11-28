import 'server-only';
import type {OnCallPerson, OnCallWeek, OnCallWeeks} from '../../contracts/on-call';
import {DEFAULT_AVATAR} from '../../lib/avatar';
import {userRpc} from '../db/rpc';
import {dateRange, integer, mutation, uuid} from '../db/http';
import {BackendError} from '../db/errors';
import {cleanerIdentities} from '../jobs/cleaner-identities';
import {currentUser} from '../auth/session';

type RawWeek = Omit<OnCallWeek, 'days'> & {days: {id: string; name: string}[][]};

const palette = ['#B4506F', '#A8531C', '#7F6200', '#3D7A4E', '#3F6AA8', '#6E55A8'];
function colorFor(id: string) { let hash = 0; for (const c of id) hash = (hash * 31 + c.charCodeAt(0)) | 0; return palette[Math.abs(hash) % palette.length]; }
function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toUpperCase()).join('') || '?'; }

async function people(weeks: RawWeek[], extra: {id: string; name: string}[] = []) {
  const ids = [...new Set([...extra, ...weeks.flatMap(week => week.days.flat())].map(person => person.id))];
  const profiles = await cleanerIdentities(ids);
  const person = (raw: {id: string; name: string}): OnCallPerson => {
    const profile = profiles.get(raw.id);
    const name = profile?.displayName ?? raw.name;
    const image = profile?.avatarUrl && profile.avatarUrl !== DEFAULT_AVATAR ? profile.avatarUrl : undefined;
    return {id: raw.id, name, initials: initials(name), color: colorFor(raw.id), ...(image ? {imageUrl: image} : {})};
  };
  return {person, weeks: weeks.map(week => ({...week, days: week.days.map(day => day.map(person))}))};
}
async function withPeople(weeks: RawWeek[]): Promise<OnCallWeek[]> { return (await people(weeks)).weeks; }

function weekStart(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(`${value}T12:00:00Z`).getUTCDay() !== 0) throw new BackendError('VALIDATION_ERROR');
  return value;
}

export async function onCallWeeks(request: Request): Promise<OnCallWeeks> {
  const [from, to] = dateRange(request);
  const city = uuid(new URL(request.url).searchParams.get('city'));
  const raw = await userRpc<{today: string; weeks: RawWeek[]}>('bloom_on_call_weeks', {p_city: city, p_from: from, p_to: to});
  const user = await currentUser();
  const self = {id: user.id, name: user.displayName || 'You'};
  const result = await people(raw.weeks, [self]);
  return {today: raw.today, me: result.person(self), weeks: result.weeks};
}

/** PUT: join the week, or update its days off. */
export async function joinOnCallWeek(request: Request, params: {weekStart: string}): Promise<OnCallWeek> {
  const {body, key} = await mutation(request, ['city', 'daysOff']);
  if (!Array.isArray(body.daysOff) || body.daysOff.length > 7) throw new BackendError('VALIDATION_ERROR');
  const daysOff = body.daysOff.map(day => integer(day, 0, 6));
  const raw = await userRpc<RawWeek>('bloom_on_call_join', {p_city: uuid(body.city), p_week: weekStart(params.weekStart), p_days_off: daysOff, p_key: key});
  return (await withPeople([raw]))[0];
}

export async function leaveOnCallWeek(request: Request, params: {weekStart: string}): Promise<OnCallWeek> {
  const {body, key} = await mutation(request, ['city']);
  const raw = await userRpc<RawWeek>('bloom_on_call_leave', {p_city: uuid(body.city), p_week: weekStart(params.weekStart), p_key: key});
  return (await withPeople([raw]))[0];
}
