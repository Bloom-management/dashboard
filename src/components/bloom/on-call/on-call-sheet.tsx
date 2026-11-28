'use client';
import {useEffect, useState} from 'react';
import type {OnCallPerson as Person, OnCallWeek} from '../../../contracts/on-call';
import {Drawer, DrawerContent} from '../../ui/drawer';
import {AvatarStack} from './on-call-rail';
import {addDays, shortDate} from './use-on-call';
import './on-call-sheet.css';

const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

type Props = {
  week: OnCallWeek | null;           // null = closed
  me: Person;
  today: string;                     // ISO date, property-local
  onClose: () => void;
  onSave: (week: OnCallWeek, daysOff: number[]) => void; // join or update
  onLeave: (week: OnCallWeek) => void;
};

/** Phone bottom sheet: join an on-call week and pick available days. Built on the shared Drawer (Filters sheet). */
export function OnCallSheet({week, me, today, onClose, onSave, onLeave}: Props) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  useEffect(() => { setContainer(document.querySelector<HTMLElement>('.app')); }, []);
  // Keep the last week rendered while the sheet animates closed.
  const [shown, setShown] = useState<OnCallWeek | null>(week);
  const [daysOff, setDaysOff] = useState<number[]>([]);
  const start = week?.start;
  useEffect(() => { if (week) setShown(week); }, [week]);
  // Reset the draft only when a week's sheet opens, not when its roster refreshes.
  useEffect(() => { if (week) setDaysOff(week.youIn ? week.daysOff : []); }, [start]);

  const current = week ?? shown;
  if (!current) return null;
  const toggle = (i: number) => setDaysOff(cur => (cur.includes(i) ? cur.filter(x => x !== i) : [...cur, i]));
  const isPast = (i: number) => addDays(current.start, i) < today;
  const anyAvailable = DAYS.some((_, i) => !isPast(i) && !daysOff.includes(i));

  return (
    <Drawer open={!!week} onOpenChange={open => { if (!open) onClose(); }}>
      <DrawerContent
        container={container}
        title={`${current.youIn ? 'Your on-call week' : 'Be on call'} · ${shortDate(current.start)}–${shortDate(current.end)}`}
        footer={
          <div className="ocs-actions">
            <button type="button" className="ocs-primary" disabled={!anyAvailable} onClick={() => onSave(current, daysOff)}>
              {current.youIn ? 'Save' : 'Go on call'}
            </button>
            {current.youIn && (
              <button type="button" className="ocs-leave" onClick={() => onLeave(current)}>
                Leave on-call
              </button>
            )}
          </div>
        }
      >
        <div className="ocs-label" id="ocs-days-label">Tap the days you’re available</div>
        <div className="ocs-chips" role="group" aria-labelledby="ocs-days-label">
          {DAYS.map((d, i) => {
            const date = addDays(current.start, i);
            const past = isPast(i);
            const available = !past && !daysOff.includes(i);
            const others = current.days[i] ?? [];
            return (
              <button
                key={d}
                type="button"
                className={`ocs-chip ${available ? 'is-on' : ''}`}
                disabled={past}
                aria-pressed={available}
                onClick={() => toggle(i)}
              >
                <span>{d} {Number(date.slice(8))}</span>
                {past ? (
                  <small>past</small>
                ) : others.length || available ? (
                  <AvatarStack people={others} me={available ? me : undefined}/>
                ) : (
                  <small className="ocs-warn">nobody</small>
                )}
              </button>
            );
          })}
        </div>

        <p className="ocs-key">
          <span className="ocs-key-me"/> you · faces in line order · <span className="ocs-warn">yellow = nobody</span>
        </p>
      </DrawerContent>
    </Drawer>
  );
}
