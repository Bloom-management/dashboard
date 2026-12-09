'use client';
import type {ReactNode} from 'react';
import {OnCallColumn, OnCallDayCell, OnCallDayMark, OnCallGridFrame, OnCallGutter, onCallCellClass} from './on-call-rail';
import {addDays, dayIndexOf, gridStart, longDate, useOnCall, useOnCallRange, weekStartOf, type OnCallStore} from './use-on-call';

/** Desktop: drawer column of week buttons beside one month grid. Loads that grid's six weeks. */
export function DesktopOnCallFrame({month, open, children}: {month: string; open: boolean; children: ReactNode}) {
  const onCall = useOnCall(); const start = gridStart(month);
  useOnCallRange(start, addDays(start, 41));
  if (!onCall.enabled) return <>{children}</>;
  const toggleWeek = (week: {start: string; youIn: boolean}) => onCall.save(week.start, !week.youIn, []);
  return <OnCallGridFrame open={open} column={grid => <OnCallColumn open={open} gridStart={start} weeks={onCall.weeks} today={onCall.today} grid={grid} onToggleWeek={toggleWeek}/>}>{children}</OnCallGridFrame>;
}

/** Phone: a bell gutter beside one month grid; tapping a bell opens the week's sheet. */
export function PhoneOnCallFrame({month, open, onOpenWeek, children}: {month: string; open: boolean; onOpenWeek: (start: string) => void; children: ReactNode}) {
  const onCall = useOnCall(); const start = gridStart(month);
  useOnCallRange(start, addDays(start, 41));
  if (!onCall.enabled) return <>{children}</>;
  return <OnCallGridFrame phone open={open} column={grid => <OnCallGutter open={open} gridStart={start} weeks={onCall.weeks} today={onCall.today} grid={grid} onOpenWeek={onOpenWeek}/>}>{children}</OnCallGridFrame>;
}

const ALL_WEEK_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/** Toggle backup availability for a single date; selecting a day in an off week joins only that day. */
export function toggleOnCallDay(onCall: OnCallStore, date: string) {
  if (!onCall.enabled || !onCall.today || date < onCall.today) return;
  const week = onCall.weeks[weekStartOf(date)];
  if (!week) return;
  const index = dayIndexOf(date);
  if (!week.youIn) {
    onCall.save(week.start, true, ALL_WEEK_DAYS.filter(day => day !== index));
    return;
  }
  if (week.daysOff.includes(index)) {
    onCall.save(week.start, true, week.daysOff.filter(day => day !== index));
    return;
  }
  const nextOff = [...week.daysOff, index];
  const anyRemaining = ALL_WEEK_DAYS.some(day => addDays(week.start, day) >= onCall.today! && !nextOff.includes(day));
  onCall.save(week.start, anyRemaining, anyRemaining ? nextOff : []);
}

/**
 * Day-cell hooks for the shared calendar grid. Open: roster instead of job pills, plus (desktop) the day bell.
 * Closed: job pills as usual, plus a small lifebuoy on the cleaner's own on-call days.
 */
export function onCallDayProps(onCall: OnCallStore, open: boolean, phone: boolean, jobCounts?: Record<string, number>) {
  const lookup = (date: string) => ({week: onCall.weeks[weekStartOf(date)], index: dayIndexOf(date), past: !onCall.today || date < onCall.today});
  return {
    dayClassName: (date: string) => {
      if (!onCall.enabled) return '';
      const {week, index, past} = lookup(date); const name = onCallCellClass(week, index, past);
      return open ? name : '';
    },
    dayOverlay: (date: string) => {
      if (!onCall.enabled) return null;
      const {week, index, past} = lookup(date); if (!week) return null;
      if (!open) return onCallCellClass(week, index, past) === 'ocr-cell--on' ? <OnCallDayMark/> : null;
      if (!onCall.me) return null;
      const toggleDay = () => toggleOnCallDay(onCall, date);
      // TODO(on-call): when a cleaner drops a job on this day, offer it to this queue (dropout → backup flow).
      return <OnCallDayCell week={week} dayIndex={index} me={onCall.me} isPast={past} max={phone ? 2 : 3} onToggleDay={phone ? undefined : toggleDay} dayLabel={longDate(date)} jobCount={jobCounts?.[date] ?? 0}/>;
    },
  };
}
