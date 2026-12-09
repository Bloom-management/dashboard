'use client';
import {useLayoutEffect, useState, type ReactNode} from 'react';
import type {OnCallPerson as Person, OnCallWeek} from '../../../contracts/on-call';
import {Icon} from '../primitives';
import {addDays, shortDate} from './use-on-call';
import './on-call-rail.css';

/* ── Rail toggle (sits on the property rail's right edge) ───── */
export function OnCallRailTab({open, onToggle}: {open: boolean; onToggle: () => void}) {
  return (
    <button
      type="button"
      className="ocr-tab"
      aria-expanded={open}
      aria-controls="ocr-column"
      aria-label={open ? 'Hide on-call weeks' : 'Show on-call weeks'}
      onClick={onToggle}
    >
      <Icon name="lifebuoy" size={16}/>
      <span className="ocr-tab__label" aria-hidden="true">Backup</span>
    </button>
  );
}

/* ── Avatar stack: faces in line order, then +N.
      If `me` is given, it is always shown last (after +N) so the cleaner can
      see themselves even on busy days. ──────────────────────── */
export function AvatarStack({people, me, max = 3}: {people: Person[]; me?: Person; max?: number}) {
  if (!people.length && !me) return <span className="ocr-empty">Nobody yet</span>;
  const room = me ? max - 1 : max;
  const shown = people.slice(0, room);
  const extra = people.length - shown.length;
  const face = (p: Person, isMe = false) => (
    <span key={isMe ? 'me' : p.id} className={`ocr-av ${isMe ? 'is-me' : ''}`} style={{background: p.color}} title={isMe ? 'You' : p.name}>
      {p.imageUrl ? <img src={p.imageUrl} alt=""/> : p.initials}
    </span>
  );
  return (
    <span className="ocr-stack">
      {shown.map(p => face(p))}
      {extra > 0 && <span className="ocr-more">+{extra}</span>}
      {me && face(me, true)}
    </span>
  );
}

/** Top offset and height of each calendar week row (tbody tr) relative to `grid`, so buttons line up with real rows. */
function useWeekRows(element: HTMLElement | null) {
  const [rows, setRows] = useState<{top: number; height: number}[]>([]);
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => {
      const base = element.getBoundingClientRect().top;
      const next = Array.from(element.querySelectorAll('tbody tr')).map(row => { const box = row.getBoundingClientRect(); return {top: Math.round(box.top - base), height: Math.round(box.height)}; });
      setRows(previous => previous.length === next.length && previous.every((row, i) => row.top === next[i].top && row.height === next[i].height) ? previous : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return rows;
}

/** Placeholder until a week loads: buttons render disabled. */
const blankWeek = (start: string): OnCallWeek => ({start, end: addDays(start, 6), youIn: false, daysOff: [], days: [[], [], [], [], [], [], []]});

/* ── One week button in the drawer column ──────────────────── */
function WeekButton({week, past, loading, onToggle}: {week: OnCallWeek; past: boolean; loading: boolean; onToggle: () => void}) {
  return (
    <button
      type="button"
      className={`ocr-btn ${week.youIn ? 'is-on' : ''}`}
      disabled={past || loading}
      aria-pressed={week.youIn}
      aria-label={`${week.youIn ? 'Leave' : 'Join'} on call, week of ${shortDate(week.start)}`}
      onClick={onToggle}
    >
      <span className="ocr-bell" aria-hidden="true"><Icon name={week.youIn ? 'bell-ring' : 'plus'} size={18}/></span>
      <span className="ocr-btn__label">{week.youIn ? 'On call' : 'On call?'}</span>
    </button>
  );
}

/* ── The drawer column: one button per calendar week row of `month`, aligned to `grid`'s rows ── */
export function OnCallColumn({open, gridStart, weeks, today, grid, onToggleWeek}: {
  open: boolean;
  gridStart: string; // Sunday of the grid's first row
  weeks: Record<string, OnCallWeek>;
  today: string | null; // ISO date, property-local
  grid: HTMLElement | null;
  onToggleWeek: (week: OnCallWeek) => void;
}) {
  const rows = useWeekRows(grid);
  return (
    <div id="ocr-column" className={`ocr-col ${open ? 'is-open' : ''}`} aria-hidden={!open} inert={!open}>
      {rows.map((row, i) => {
        const start = addDays(gridStart, i * 7); const week = weeks[start];
        return row.height > 0 && (
          <div key={start} className="ocr-week" style={{top: row.top, height: row.height}}>
            <WeekButton week={week ?? blankWeek(start)} loading={!week || !today} past={!!today && addDays(start, 6) < today} onToggle={() => week && onToggleWeek(week)}/>
          </div>
        );
      })}
    </div>
  );
}

/* ── Phone gutter: a bell per week row that opens the on-call sheet ── */
export function OnCallGutter({open, gridStart, weeks, today, grid, onOpenWeek}: {
  open: boolean;
  gridStart: string;
  weeks: Record<string, OnCallWeek>;
  today: string | null;
  grid: HTMLElement | null;
  onOpenWeek: (start: string) => void;
}) {
  const rows = useWeekRows(grid);
  return (
    <div className="oc-mobile-gutter" aria-hidden={!open} inert={!open}>
      {rows.map((row, i) => {
        const start = addDays(gridStart, i * 7); const week = weeks[start];
        return row.height > 0 && (
          <button
            key={start}
            type="button"
            className={`oc-mobile-weekbtn ${week?.youIn ? 'is-on' : ''}`}
            style={{top: row.top, height: row.height}}
            disabled={!week || !today || addDays(start, 6) < today}
            aria-haspopup="dialog"
            aria-label={`On call, week of ${shortDate(start)}`}
            onClick={() => onOpenWeek(start)}
          >
            <Icon name={week?.youIn ? 'bell-ring' : 'bell-plus'} size={16}/>
          </button>
        );
      })}
    </div>
  );
}

/** Lays the on-call column (or phone gutter) beside a calendar grid. */
export function OnCallGridFrame({column, phone = false, open, children}: {column: (grid: HTMLElement | null) => ReactNode; phone?: boolean; open: boolean; children: ReactNode}) {
  // State, not a ref: the column measures the grid, and a sibling ref is not attached yet when its layout effect runs.
  const [grid, setGrid] = useState<HTMLDivElement | null>(null);
  return <div className={phone ? `oc-mobile-grid ${open ? 'is-oncall' : ''}` : 'ocr-layout'}>{column(grid)}<div ref={setGrid} className="ocr-grid">{children}</div></div>;
}

/* ── Day toggle inside each calendar cell of an on-call week ── */
export function DayOnCallToggle({off, onToggle, label}: {off: boolean; onToggle: () => void; label: string}) {
  return (
    <button
      type="button"
      className={`ocr-day ${off ? 'is-off' : ''}`}
      aria-pressed={!off}
      aria-label={off ? `Mark ${label} available` : `Mark ${label} off`}
      onClick={e => { e.stopPropagation(); onToggle(); }}
    >
      <Icon name={off ? 'bell-off' : 'bell'} size={16}/>
    </button>
  );
}

/**
 * What a day cell shows while on-call view is open — render this INSTEAD of the
 * property job pills. Without `onToggleDay` (phone) the bell toggle is omitted.
 */
export function OnCallDayCell({week, dayIndex, me, isPast, max = 3, jobCount = 0}: {
  max?: number;
  week: OnCallWeek;
  dayIndex: number;
  me: Person;
  isPast: boolean;
  onToggleDay?: () => void;
  dayLabel?: string;
  jobCount?: number;
}) {
  if (isPast) return null;
  const mine = week.youIn;
  const off = mine && week.daysOff.includes(dayIndex);
  const others = week.days[dayIndex] ?? [];
  return (
    <>
      {jobCount > 0 && (
        <span className="ocr-job-count" aria-label={`${jobCount} ${jobCount === 1 ? 'cleaning' : 'cleanings'}`}>
          <Icon name="house" size={13}/>
          <span>{jobCount > 9 ? '9+' : jobCount}</span>
        </span>
      )}
      <div className="ocr-cell-roster">
        {others.length || (mine && !off) ? (
          <AvatarStack people={others} me={mine && !off ? me : undefined} max={max}/>
        ) : (
          <span className="ocr-nobody">Nobody</span>
        )}
      </div>
    </>
  );
}

/** Closed view: a small lifebuoy in the corner of the cleaner's own on-call days. */
export function OnCallDayMark() {
  return <span className="ocr-mark" role="img" aria-label="You're on call"><Icon name="lifebuoy" size={14}/></span>;
}

/** Class to add on a calendar day cell. */
export function onCallCellClass(week: OnCallWeek | undefined, dayIndex: number, isPast: boolean) {
  if (!week?.youIn || isPast) return '';
  return week.daysOff.includes(dayIndex) ? 'ocr-cell--off' : 'ocr-cell--on';
}
