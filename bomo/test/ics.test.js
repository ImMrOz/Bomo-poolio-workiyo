import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIcs, expandEvents, buildIcs, wallToUtc } from '../src/lib/ics.js';

const ics = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}\r\nEND:VCALENDAR\r\n`;
const range = (a, b) => [Date.parse(a), Date.parse(b)];

test('single timed event with TZID converts to UTC (CST = UTC-6)', () => {
  const ev = parseIcs(ics([
    'BEGIN:VEVENT', 'UID:a1', 'SUMMARY:Pools', 'LOCATION:Maple Ct\\, Tulsa',
    'DTSTART;TZID=America/Chicago:20261208T080000', 'DTEND;TZID=America/Chicago:20261208T150000',
    'END:VEVENT'].join('\r\n')));
  const out = expandEvents(ev, ...range('2026-12-01', '2026-12-31'));
  assert.equal(out.length, 1);
  assert.equal(out[0].startsAt, '2026-12-08T14:00:00.000Z');
  assert.equal(out[0].endsAt, '2026-12-08T21:00:00.000Z');
  assert.equal(out[0].location, 'Maple Ct, Tulsa');
  assert.equal(out[0].allDay, false);
});

test('weekly recurrence keeps local time across DST change', () => {
  const ev = parseIcs(ics([
    'BEGIN:VEVENT', 'UID:w1', 'SUMMARY:Standup',
    'DTSTART;TZID=America/Chicago:20261026T090000', 'DTEND;TZID=America/Chicago:20261026T093000',
    'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3', 'END:VEVENT'].join('\r\n')));
  const out = expandEvents(ev, ...range('2026-10-01', '2026-12-31'));
  assert.deepEqual(out.map((o) => o.startsAt), [
    '2026-10-26T14:00:00.000Z', // CDT (UTC-5)
    '2026-11-02T15:00:00.000Z', // CST (UTC-6) after Nov 1
    '2026-11-09T15:00:00.000Z',
  ]);
});

test('daily recurrence with EXDATE and an overridden instance', () => {
  const ev = parseIcs(ics([
    'BEGIN:VEVENT', 'UID:d1', 'SUMMARY:Walk',
    'DTSTART:20261201T120000Z', 'DTEND:20261201T123000Z', 'RRULE:FREQ=DAILY;UNTIL=20261205T120000Z',
    'EXDATE:20261203T120000Z', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:d1', 'SUMMARY:Walk (late)', 'RECURRENCE-ID:20261204T120000Z',
    'DTSTART:20261204T180000Z', 'DTEND:20261204T183000Z', 'END:VEVENT'].join('\r\n')));
  const out = expandEvents(ev, ...range('2026-11-30', '2026-12-31'));
  assert.deepEqual(out.map((o) => [o.startsAt.slice(5, 16), o.title]), [
    ['12-01T12:00', 'Walk'], ['12-02T12:00', 'Walk'], ['12-04T18:00', 'Walk (late)'], ['12-05T12:00', 'Walk'],
  ]);
  assert.equal(new Set(out.map((o) => o.uid)).size, 4);
});

test('all-day event and window filtering', () => {
  const ev = parseIcs(ics([
    'BEGIN:VEVENT', 'UID:ad', 'SUMMARY:Holiday', 'DTSTART;VALUE=DATE:20261225', 'DTEND;VALUE=DATE:20261226', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:old', 'SUMMARY:Old', 'DTSTART:20250101T100000Z', 'DTEND:20250101T110000Z', 'END:VEVENT',
  ].join('\r\n')));
  const out = expandEvents(ev, ...range('2026-12-01', '2027-01-01'));
  assert.equal(out.length, 1);
  assert.equal(out[0].allDay, true);
  assert.equal(out[0].startsAt, '2026-12-25T00:00:00.000Z');
  assert.equal(out[0].endsAt, '2026-12-26T00:00:00.000Z');
});

test('cancelled events and nested alarms are ignored', () => {
  const ev = parseIcs(ics([
    'BEGIN:VEVENT', 'UID:c', 'SUMMARY:Gone', 'STATUS:CANCELLED', 'DTSTART:20261210T100000Z', 'DTEND:20261210T110000Z', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:k', 'SUMMARY:Kept', 'DTSTART:20261210T100000Z', 'DURATION:PT2H',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:ignore me', 'END:VALARM', 'END:VEVENT'].join('\r\n')));
  const out = expandEvents(ev, ...range('2026-12-01', '2026-12-31'));
  assert.equal(out.length, 1);
  assert.equal(out[0].title, 'Kept');
  assert.equal(out[0].notes, '');
  assert.equal(out[0].endsAt, '2026-12-10T12:00:00.000Z');
});

test('buildIcs round-trips through the parser', () => {
  const text = buildIcs([
    { id: 'e1', title: 'Pools; Maple, Oak', notes: 'line1\nline2', location: 'Tulsa', startsAt: '2026-12-08T14:00:00.000Z', endsAt: '2026-12-08T21:00:00.000Z', allDay: false },
    { id: 'e2', title: 'Day off', startsAt: '2026-12-24T00:00:00.000Z', endsAt: '2026-12-25T00:00:00.000Z', allDay: true },
  ]);
  assert.match(text, /^BEGIN:VCALENDAR\r\n/);
  const out = expandEvents(parseIcs(text), ...range('2026-12-01', '2026-12-31'));
  assert.equal(out[0].title, 'Pools; Maple, Oak');
  assert.equal(out[0].notes, 'line1\nline2');
  assert.equal(out[0].startsAt, '2026-12-08T14:00:00.000Z');
  assert.equal(out[1].allDay, true);
});

test('wallToUtc handles both sides of DST', () => {
  assert.equal(new Date(wallToUtc(Date.UTC(2026, 6, 1, 9), 'America/Chicago')).toISOString(), '2026-07-01T14:00:00.000Z');
  assert.equal(new Date(wallToUtc(Date.UTC(2026, 11, 1, 9), 'America/Chicago')).toISOString(), '2026-12-01T15:00:00.000Z');
});
