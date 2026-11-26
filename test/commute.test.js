const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../scripts/lib/commute');

const TZ = 'America/New_York';
const PER = { mode: 'TRANSIT', maxMinutes: { onsite: 40, hybrid: 60 }, maxTransfers: 1 };

test('lenientMinutes: single limit, per-workplace limits, none, and defaults', () => {
  assert.equal(C.lenientMinutes({ maxMinutes: 40 }), 40);
  assert.equal(C.lenientMinutes(PER), 60);
  assert.equal(C.lenientMinutes({ maxMinutes: null }), null);
  assert.equal(C.lenientMinutes({}), 45);
  assert.equal(C.lenientMinutes({ maxMiles: 10 }), null);
});

test('minutesFor uses the workplace limit, or the lenient one when that type has none', () => {
  assert.equal(C.minutesFor(PER, 'onsite'), 40);
  assert.equal(C.minutesFor(PER, 'hybrid'), 60);
  assert.equal(C.minutesFor({ maxMinutes: { onsite: 40 } }, 'hybrid'), 40);
  assert.equal(C.minutesFor({ maxMinutes: 30 }, 'onsite'), 30);
});

test('workplaceOf prefers the verified workplace over the card hint', () => {
  assert.equal(C.workplaceOf({ workplace: 'onsite', workplaceHint: 'hybrid' }), 'onsite');
  assert.equal(C.workplaceOf({ workplace: 'unknown', workplaceHint: 'hybrid' }), 'hybrid');
  assert.equal(C.workplaceOf({ workplace: 'remote' }), null);
  assert.equal(C.workplaceOf({}), null);
});

test('judge: reachable, too far, too many transfers, too many miles, no route', () => {
  assert.equal(C.judge({ maxMinutes: 45 }, { minutes: 30, transfers: 0 }).reachable, true);
  assert.match(C.judge({ maxMinutes: 45 }, { minutes: 50, transfers: 0 }).reason, /Too far \(50 min > 45\)/);
  assert.match(C.judge({ maxMinutes: 45 }, { minutes: 30, transfers: 2 }).reason, /Requires 2 transfer/);
  assert.equal(C.judge({ mode: 'DRIVE', maxMinutes: 45 }, { minutes: 30, transfers: 2 }).reachable, true);
  assert.match(C.judge({ mode: 'DRIVE', maxMinutes: null, maxMiles: 10 }, { minutes: 30, miles: 12 }).reason, /12 mi > 10/);
  const none = C.judge({ maxMinutes: 45 }, { minutes: null, reason: 'no route' });
  assert.deepEqual([none.reachable, none.reason], [false, 'no route']);
});

test('judge with per-workplace limits: lenient until confirmed, reachableFor per type', () => {
  const unconfirmed = C.judge(PER, { minutes: 50, transfers: 0 }, null);
  assert.equal(unconfirmed.reachable, true);
  assert.match(unconfirmed.basis, /not confirmed/);
  assert.deepEqual(unconfirmed.reachableFor, { onsite: false, hybrid: true });
  const onsite = C.judge(PER, { minutes: 50, transfers: 0 }, 'onsite');
  assert.equal(onsite.reachable, false);
  assert.match(onsite.reason, /for onsite/);
});

test('rejudge re-applies the limit for a confirmed workplace and keeps the measurement', () => {
  const stored = { minutes: 50, transfers: 0, precision: 'street', ...C.judge(PER, { minutes: 50, transfers: 0 }, null) };
  const r = C.rejudge(PER, stored, 'onsite');
  assert.equal(r.reachable, false);
  assert.equal(r.minutes, 50);
  assert.equal(r.precision, 'street');
  assert.equal(C.rejudge(PER, stored, 'remote').reachable, true); // unknown type: lenient
  assert.equal(C.rejudge(PER, null, 'onsite'), null);
});

test('zonedToUtc converts wall-clock time on both sides of a DST change', () => {
  assert.equal(C.zonedToUtc('2026-01-13', '09:00', TZ).toISOString(), '2026-01-13T14:00:00.000Z');
  assert.equal(C.zonedToUtc('2026-03-10', '09:00', TZ).toISOString(), '2026-03-10T13:00:00.000Z');
});

test('localHHMM formats a UTC instant as local time', () => {
  assert.equal(C.localHHMM(TZ, new Date('2026-07-01T13:05:00Z')), '09:05');
});

test('typicalWeekday picks a Tue-Thu at least 2 days out', () => {
  assert.equal(C.typicalWeekday(TZ, new Date('2026-03-09T16:00:00Z')), '2026-03-11'); // Mon -> Wed
});

test('typicalWeekday skips Thanksgiving week, the holidays and Juneteenth', () => {
  assert.equal(C.typicalWeekday(TZ, new Date('2026-11-20T16:00:00Z')), '2026-12-01');
  assert.equal(C.typicalWeekday(TZ, new Date('2026-12-18T16:00:00Z')), '2027-01-05');
  assert.equal(C.typicalWeekday(TZ, new Date('2029-06-15T16:00:00Z')), '2029-06-20'); // Tue Jun 19 skipped
});
