'use client';
import {createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {OnCallPerson, OnCallWeek, OnCallWeeks} from '../../../contracts/on-call';
import {request} from '../api';
import {toast} from '../../ui/toast';

/** ISO date helpers. Dates are property-local calendar days, so all arithmetic is done in UTC. */
export function addDays(iso: string, days: number) { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
/** Sunday of the first row of a month's 6-week calendar grid. */
export function gridStart(month: string) { const first = `${month}-01`; return addDays(first, -new Date(`${first}T12:00:00Z`).getUTCDay()); }
export function weekStartOf(iso: string) { return addDays(iso, -new Date(`${iso}T12:00:00Z`).getUTCDay()); }
export function dayIndexOf(iso: string) { return new Date(`${iso}T12:00:00Z`).getUTCDay(); }
export const shortDate = (iso: string) => new Intl.DateTimeFormat('en-US', {timeZone: 'UTC', month: 'short', day: 'numeric'}).format(new Date(`${iso}T12:00:00Z`));
export const longDate = (iso: string) => new Intl.DateTimeFormat('en-US', {timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric'}).format(new Date(`${iso}T12:00:00Z`));

export type OnCallStore = {
  enabled: boolean;
  today: string | null;
  me: OnCallPerson | null;
  weeks: Record<string, OnCallWeek>;
  ensure: (from: string, to: string) => void;
  /** Join (youIn) or leave a week, optimistically. */
  save: (start: string, youIn: boolean, daysOff: number[]) => void;
};

const disabled: OnCallStore = {enabled: false, today: null, me: null, weeks: {}, ensure: () => {}, save: () => {}};
export const OnCallContext = createContext<OnCallStore>(disabled);
export const useOnCall = () => useContext(OnCallContext);

/** Loads the requested ranges once (and again on window focus), keyed by week start. */
export function useOnCallRange(from: string, to: string) {
  const {ensure, enabled} = useOnCall();
  useEffect(() => { if (enabled) ensure(from, to); }, [ensure, enabled, from, to]);
}

const failureMessage = (error: unknown) => error instanceof Error && error.message ? error.message : 'Please try again.';

export function useOnCallStore(city: string | null | undefined): OnCallStore {
  const [state, setState] = useState<{city: string | null; today: string | null; me: OnCallPerson | null; weeks: Record<string, OnCallWeek>}>({city: null, today: null, me: null, weeks: {}});
  const ranges = useRef(new Map<string, {from: string; to: string}>());
  const inFlight = useRef(new Set<string>());
  const confirmed = useRef<Record<string, OnCallWeek>>({});
  const sequence = useRef<Record<string, number>>({});
  const chains = useRef<Record<string, Promise<void>>>({});
  const cityRef = useRef(city ?? null);
  cityRef.current = city ?? null;

  // Layout effect: runs before the children's ensure() effects of the same commit.
  useLayoutEffect(() => {
    ranges.current.clear(); inFlight.current.clear(); confirmed.current = {}; sequence.current = {}; chains.current = {};
    setState({city: city ?? null, today: null, me: null, weeks: {}});
  }, [city]);

  const fetchRange = useCallback((from: string, to: string) => {
    const forCity = cityRef.current; const key = `${from}:${to}`;
    if (!forCity || inFlight.current.has(key)) return;
    inFlight.current.add(key);
    request<OnCallWeeks>(`/cleaner/on-call?${new URLSearchParams({city: forCity, from, to})}`)
      .then(result => {
        if (cityRef.current !== forCity) return;
        for (const week of result.weeks) confirmed.current[week.start] = week;
        setState(previous => {
          const weeks = {...previous.weeks};
          // A week with a request still running keeps its optimistic value; the request reconciles it.
          for (const week of result.weeks) if (!chains.current[week.start]) weeks[week.start] = week;
          return {...previous, today: result.today, me: result.me, weeks};
        });
      })
      .catch(error => {
        if (cityRef.current !== forCity) return;
        ranges.current.delete(key);
        toast.add({title: 'Couldn’t load on-call weeks', description: failureMessage(error), type: 'error', data: {source: 'action'}});
      })
      .finally(() => inFlight.current.delete(key));
  }, []);

  const ensure = useCallback((from: string, to: string) => {
    const key = `${from}:${to}`;
    if (ranges.current.has(key)) return;
    ranges.current.set(key, {from, to});
    fetchRange(from, to);
  }, [fetchRange, city]); // a new city re-requests every visible range

  // Other cleaners join and leave too: refresh what is on screen when the window regains focus.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') for (const range of ranges.current.values()) fetchRange(range.from, range.to); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [fetchRange]);

  const save = useCallback((start: string, youIn: boolean, daysOff: number[]) => {
    const forCity = cityRef.current; if (!forCity) return;
    const run = (sequence.current[start] ?? 0) + 1; sequence.current[start] = run;
    const sorted = [...new Set(daysOff)].sort((a, b) => a - b);
    setState(previous => previous.weeks[start] ? {...previous, weeks: {...previous.weeks, [start]: {...previous.weeks[start], youIn, daysOff: youIn ? sorted : []}}} : previous);
    // Requests for one week run in order, so the server ends in the state the cleaner chose last.
    const send = async () => {
      try {
        const path = `/cleaner/on-call/${encodeURIComponent(start)}`;
        const week = youIn
          ? await request<OnCallWeek>(path, {method: 'PUT', body: {city: forCity, daysOff: sorted}})
          : await request<OnCallWeek>(path, {method: 'DELETE', body: {city: forCity}});
        if (cityRef.current !== forCity) return;
        confirmed.current[start] = week;
        if (sequence.current[start] === run) setState(previous => ({...previous, weeks: {...previous.weeks, [start]: week}}));
      } catch (error) {
        if (cityRef.current !== forCity || sequence.current[start] !== run) return;
        const known = confirmed.current[start];
        if (known) setState(previous => ({...previous, weeks: {...previous.weeks, [start]: known}}));
        toast.add({title: youIn ? 'Couldn’t save your on-call week' : 'Couldn’t leave on-call', description: failureMessage(error), type: 'error', data: {source: 'action'}});
      }
    };
    const chain = (chains.current[start] ?? Promise.resolve()).then(send);
    chains.current[start] = chain;
    void chain.finally(() => { if (chains.current[start] === chain) delete chains.current[start]; });
  }, []);

  const enabled = !!city;
  return useMemo(() => ({enabled, today: state.today, me: state.me, weeks: state.city === (city ?? null) ? state.weeks : {}, ensure, save}), [enabled, state, city, ensure, save]);
}
