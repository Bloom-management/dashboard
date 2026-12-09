import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { AvatarStack, OnCallDayCell, onCallCellClass } from '../../src/components/bloom/on-call/on-call-rail';
import { toggleOnCallDay } from '../../src/components/bloom/on-call/on-call-calendar';
import { addDays, gridStart, weekStartOf, type OnCallStore } from '../../src/components/bloom/on-call/use-on-call';
import type { OnCallPerson, OnCallWeek } from '../../src/contracts/on-call';

const person = (id: string): OnCallPerson => ({ id, name: `Cleaner ${id}`, initials: id.toUpperCase(), color: '#3F6AA8' });
const me = person('me');
const week = (over: Partial<OnCallWeek> = {}): OnCallWeek => ({ start: '2026-11-22', end: '2026-11-28', youIn: false, daysOff: [], days: [[], [], [], [], [], [], []], ...over });
const faces = (html: string) => [...html.matchAll(/title="([^"]+)"/g)].map(match => match[1]);

test('avatar stack keeps queue order, collapses the rest into +N and shows me last', () => {
  const html = renderToStaticMarkup(<AvatarStack people={[person('a'), person('b'), person('c'), person('d')]} me={me} />);
  assert.deepEqual(faces(html), ['Cleaner a', 'Cleaner b', 'You']);
  assert.match(html, />\+2</);
  assert.match(html, /ocr-av is-me/);
});

test('day cell: yellow Nobody when empty, nothing for past days, no bell toggle, and job count capped at 9+', () => {
  assert.match(renderToStaticMarkup(<OnCallDayCell week={week()} dayIndex={1} me={me} isPast={false} dayLabel="Monday" />), /ocr-nobody">Nobody</);
  assert.equal(renderToStaticMarkup(<OnCallDayCell week={week({ youIn: true })} dayIndex={1} me={me} isPast dayLabel="Monday" />), '');
  const mine = renderToStaticMarkup(<OnCallDayCell week={week({ youIn: true, daysOff: [2] })} dayIndex={2} me={me} isPast={false} onToggleDay={() => {}} dayLabel="Tuesday" jobCount={12} />);
  assert.doesNotMatch(mine, /ocr-day/);
  assert.match(mine, /Nobody/);
  assert.match(mine, /ocr-job-count" aria-label="12 cleanings"/);
  assert.match(mine, />9\+<\/span><\/span>/);
  const phone = renderToStaticMarkup(<OnCallDayCell week={week({ youIn: true })} dayIndex={3} me={me} isPast={false} dayLabel="Wednesday" jobCount={4} />);
  assert.doesNotMatch(phone, /ocr-day/);
  assert.deepEqual(faces(phone), ['You']);
  assert.match(phone, /ocr-job-count" aria-label="4 cleanings"/);
  assert.match(phone, />4<\/span><\/span>/);
  assert.doesNotMatch(renderToStaticMarkup(<OnCallDayCell week={week()} dayIndex={3} me={me} isPast={false} dayLabel="Wednesday" jobCount={0} />), /ocr-job-count/);
});

test('cell classes and week arithmetic', () => {
  assert.equal(onCallCellClass(week({ youIn: true, daysOff: [0] }), 0, false), 'ocr-cell--off');
  assert.equal(onCallCellClass(week({ youIn: true }), 1, false), 'ocr-cell--on');
  assert.equal(onCallCellClass(week({ youIn: true }), 1, true), '');
  assert.equal(onCallCellClass(week(), 1, false), '');
  assert.equal(gridStart('2026-11'), '2026-11-01');
  assert.equal(gridStart('2026-12'), '2026-11-29');
  assert.equal(weekStartOf('2026-11-20'), '2026-11-15');
  assert.equal(addDays('2026-03-07', 1), '2026-03-08'); // across the US DST change
});

test('toggleOnCallDay selects only the clicked date, adds/removes individual days, and leaves when the last day is toggled off', () => {
  const calls: Array<[string, boolean, number[]]> = [];
  const makeStore = (w: OnCallWeek): OnCallStore => ({
    enabled: true, today: '2026-11-23', me, weeks: { [w.start]: w }, ensure: () => {},
    save: (start, youIn, daysOff) => { calls.push([start, youIn, daysOff]); },
  });

  // Past date does nothing.
  toggleOnCallDay(makeStore(week()), '2026-11-22');
  assert.equal(calls.length, 0);

  // Clicking Tuesday (index 2) in an off week joins ONLY Tuesday.
  toggleOnCallDay(makeStore(week()), '2026-11-24');
  assert.deepEqual(calls.pop(), ['2026-11-22', true, [0, 1, 3, 4, 5, 6]]);

  // Clicking Thursday (index 4) adds Thursday without disturbing Tuesday.
  toggleOnCallDay(makeStore(week({ youIn: true, daysOff: [0, 1, 3, 4, 5, 6] })), '2026-11-26');
  assert.deepEqual(calls.pop(), ['2026-11-22', true, [0, 1, 3, 5, 6]]);

  // Clicking the only remaining on-call day (Tuesday) cleanly leaves the week.
  toggleOnCallDay(makeStore(week({ youIn: true, daysOff: [0, 1, 3, 4, 5, 6] })), '2026-11-24');
  assert.deepEqual(calls.pop(), ['2026-11-22', false, []]);
});
