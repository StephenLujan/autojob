// Per-board guard state (scripts/lib/guards.js) with an injected clock.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('../scripts/lib/guards');
const Boards = require('../scripts/lib/boards');

const MIN = 60 * 1000;
const T0 = new Date(2026, 10, 26, 10, 0, 0, 0).getTime(); // local 10:00
const board = (extra = {}) => ({ ...Boards.get('indeed'), id: 'testb', name: 'TestBoard', pageDelayMs: [3000, 3000], dailyPageBudget: 10, ...extra });

function tmpPaths(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-guards-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jobsDir = path.join(dir, 'jobs');
  return { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json'), env: path.join(dir, '.env') };
}
const opts = (paths, b, now, extra = {}) => ({ paths, board: b, profile: {}, now, env: {}, ...extra });

test('pacing: the next page waits out the rest of pageDelayMs, across calls', t => {
  const p = tmpPaths(t);
  const b = board();
  assert.equal(G.beforeNav(opts(p, b, T0)).waitMs, 0, 'first page: no wait');
  G.recordNav(opts(p, b, T0));
  assert.equal(G.beforeNav(opts(p, b, T0 + 1000)).waitMs, 2000);
  assert.equal(G.beforeNav(opts(p, b, T0 + 5000)).waitMs, 0);
  const state = JSON.parse(fs.readFileSync(path.join(p.dir, 'guard', 'testb.json'), 'utf8'));
  assert.equal(state.lastNavAt, T0);
  assert.equal(state.pages.count, 1);
});

test('pacing: env PAGE_DELAY_MIN_MS can slow it but not speed it up', t => {
  const p = tmpPaths(t);
  const b = board();
  G.recordNav(opts(p, b, T0));
  assert.equal(G.beforeNav(opts(p, b, T0, { env: { PAGE_DELAY_MIN_MS: '500', PAGE_DELAY_MAX_MS: '500' } })).waitMs, 3000);
  assert.equal(G.beforeNav(opts(p, b, T0, { env: { PAGE_DELAY_MIN_MS: '8000' } })).waitMs, 8000);
});

test('navTurn sleeps the wait, counts the page and reports pacedMs', async t => {
  const p = tmpPaths(t);
  const b = board();
  const slept = [];
  const sleep = async ms => { slept.push(ms); };
  const first = await G.navTurn(opts(p, b, T0), sleep);
  assert.equal(first.ok, true);
  assert.equal(first.pacedMs, 0);
  const second = await G.navTurn(opts(p, b, T0 + 1000), sleep);
  assert.equal(second.pacedMs, 2000);
  assert.deepEqual(slept, [2000]);
  assert.equal(G.load(opts(p, b, T0)).lastNavAt, T0 + 3000, 'recorded after the wait');
  assert.deepEqual(G.turnFields(second), { pacedMs: 2000 });
  assert.deepEqual(G.turnFields(first), {});
});

test('budget: counts pages, refuses at the limit, resets at local midnight', t => {
  const p = tmpPaths(t);
  const b = board({ dailyPageBudget: 3, pageDelayMs: [0, 0] });
  for (let i = 0; i < 3; i++) {
    assert.equal(G.beforeNav(opts(p, b, T0 + i)).ok, true);
    G.recordNav(opts(p, b, T0 + i));
  }
  const r = G.beforeNav(opts(p, b, T0 + 10));
  assert.equal(r.ok, false);
  assert.equal(r.stop, 'budget');
  assert.match(r.error, /3 of 3 page loads used today/);
  assert.match(r.error, /policies\.dailyPageBudget\.testb/);
  assert.match(r.error, /resets at midnight/);
  assert.equal(new Date(r.until).getTime(), new Date(2026, 10, 27, 0, 0, 0, 0).getTime());
  assert.equal(G.beforeNav(opts(p, b, new Date(2026, 10, 26, 23, 59).getTime())).stop, 'budget');
  const next = G.beforeNav(opts(p, b, new Date(2026, 10, 27, 0, 1).getTime()));
  assert.equal(next.ok, true);
  assert.equal(next.pagesLeft, 3);
});

test('budget: policies.dailyPageBudget overrides the board value', t => {
  const p = tmpPaths(t);
  const b = board({ pageDelayMs: [0, 0] });
  const profile = { policies: { dailyPageBudget: { testb: 1 } } };
  assert.equal(G.budgetFor(b, profile), 1);
  assert.equal(G.budgetFor(b, {}), 10);
  G.recordNav(opts(p, b, T0, { profile }));
  assert.equal(G.beforeNav(opts(p, b, T0 + 1, { profile })).stop, 'budget');
  assert.equal(G.beforeNav(opts(p, b, T0 + 1)).ok, true);
});

test('lowBudget: pagesLeftToday once 20% or less is left', async t => {
  const p = tmpPaths(t);
  const b = board({ pageDelayMs: [0, 0] });
  for (let i = 0; i < 7; i++) G.recordNav(opts(p, b, T0));
  assert.equal(G.lowBudget(opts(p, b, T0)), null, '3 of 10 left');
  const turn = await G.navTurn(opts(p, b, T0), async () => {});
  assert.equal(turn.pagesLeftToday, 2);
  assert.deepEqual(G.turnFields(turn), { pagesLeftToday: 2 });
  assert.equal(G.lowBudget(opts(p, b, T0)), 2);
});

test('walls: 15, 30, 60 min doubling through the day, capped at 4 h', t => {
  const p = tmpPaths(t);
  const b = board();
  let now = T0;
  const got = [];
  for (let i = 0; i < 6; i++) {
    const r = G.recordWall(opts(p, b, now));
    const until = new Date(r.until).getTime();
    got.push((until - now) / MIN);
    now = until + 1000; // the next wall comes after the pause ended
  }
  assert.deepEqual(got, [15, 30, 60, 120, 240, 240]);
});

test('walls: the count resets the next day; a wall seen while blocked does not extend it', t => {
  const p = tmpPaths(t);
  const b = board();
  const first = G.recordWall(opts(p, b, T0));
  const again = G.recordWall(opts(p, b, T0 + 5 * MIN));
  assert.equal(again.until, first.until);
  assert.equal(G.load(opts(p, b, T0)).walls.count, 1);
  const tomorrow = new Date(2026, 10, 27, 9, 0).getTime();
  const r = G.recordWall(opts(p, b, tomorrow));
  assert.equal((new Date(r.until).getTime() - tomorrow) / MIN, 15);
});

test('walls: MWEJobs pauses a flat 2 minutes', t => {
  const p = tmpPaths(t);
  const b = Boards.get('mwejobs');
  const r1 = G.recordWall(opts(p, b, T0));
  assert.equal((new Date(r1.until).getTime() - T0) / MIN, 2);
  const later = T0 + 3 * MIN;
  const r2 = G.recordWall(opts(p, b, later));
  assert.equal((new Date(r2.until).getTime() - later) / MIN, 2);
});

test('walls: beforeNav refuses until the pause ends, with the lift time and who clears it', t => {
  const p = tmpPaths(t);
  const b = board();
  const w = G.recordWall(opts(p, b, T0));
  assert.equal(w.stop, 'wall');
  assert.equal(w.blocked, true);
  assert.ok(w.personMustDo);
  const r = G.beforeNav(opts(p, b, T0 + 5 * MIN));
  assert.equal(r.ok, false);
  assert.equal(r.stop, 'wall');
  assert.equal(r.until, w.until);
  assert.match(r.error, /until 10:15 \(in 10 min\)/);
  assert.match(r.error, /A person clears the check in the Chrome window; the pause ends at 10:15 either way/);
  assert.match(r.error, /Never edit or delete applicants\/[^/]+\/guard\/testb\.json/);
  assert.equal(G.beforeNav(opts(p, b, T0 + 16 * MIN)).ok, true);
});

test('batch visits stop for the day after batchStopAfterWalls walls; pw.js loads only follow the pause', async t => {
  const p = tmpPaths(t);
  const b = board({ batchStopAfterWalls: 2 });
  G.recordWall(opts(p, b, T0));
  assert.equal(G.beforeNav(opts(p, b, T0 + 16 * MIN, { batch: true })).ok, true, 'one wall: batch visits go on after the pause');
  G.recordWall(opts(p, b, T0 + 16 * MIN));
  assert.match(G.wallMessage(opts(p, b, T0 + 20 * MIN)), /batch scripts load no more TestBoard pages until tomorrow/);
  const later = T0 + 50 * MIN; // after the 30-min pause
  assert.equal(G.beforeNav(opts(p, b, later)).ok, true, 'pw.js is not affected');
  const r = G.beforeNav(opts(p, b, later, { batch: true }));
  assert.equal(r.ok, false);
  assert.equal(r.stop, 'wall');
  assert.equal(r.batchDay, true);
  assert.equal(new Date(r.until).getTime(), new Date(2026, 10, 27, 0, 0, 0, 0).getTime());
  assert.match(r.error, /showed an anti-bot check 2 times today/);
  assert.equal(G.beforeNav(opts(p, b, new Date(2026, 10, 27, 9, 0).getTime(), { batch: true })).ok, true, 'the next day');
  assert.equal(G.beforeNav(opts(p, board({ batchStopAfterWalls: null }), later, { batch: true })).ok, true, 'no limit');
  const turn = await G.navTurn(opts(p, b, later, { batch: true }), async () => {});
  assert.deepEqual(turn, r);
});

test('login: a failure blocks for 24 h; changing the .env lifts it early', t => {
  const p = tmpPaths(t);
  const b = Boards.get('mwejobs');
  fs.mkdirSync(p.dir, { recursive: true });
  fs.writeFileSync(p.env, "ATS_PASSWORD='old'\n");
  const f = G.recordLoginFailure(opts(p, b, T0));
  assert.equal(f.stop, 'login-failed');
  assert.match(f.error, /Sign-in to MWEJobs failed at 10:00\. Automatic sign-in there is blocked until \w{3} 10:00/);
  assert.match(f.error, /Chrome window/);
  const blocked = G.loginBlocked(opts(p, b, T0 + 60 * MIN));
  assert.equal(blocked.stop, 'login-blocked');
  assert.ok(blocked.personMustDo);
  assert.equal(G.loginBlocked(opts(p, b, T0 + 24 * 60 * MIN)), null, 'over after 24 h');
  const state = G.load(opts(p, b, T0));
  assert.deepEqual(Object.keys(state.envStamp).sort(), ['mtimeMs', 'size'], 'stores only mtime and size');
  assert.ok(!JSON.stringify(state).includes('old'));
  fs.writeFileSync(p.env, "ATS_PASSWORD='corrected'\n");
  assert.equal(G.loginBlocked(opts(p, b, T0 + 60 * MIN)), null, 'lifted by the .env change');
});

test('login: a touched .env (same size, new mtime) also lifts the block', t => {
  const p = tmpPaths(t);
  const b = Boards.get('mwejobs');
  fs.mkdirSync(p.dir, { recursive: true });
  fs.writeFileSync(p.env, 'X=1\n');
  const old = new Date(T0 - DAY());
  fs.utimesSync(p.env, old, old);
  G.recordLoginFailure(opts(p, b, T0));
  assert.ok(G.loginBlocked(opts(p, b, T0 + MIN)));
  const fresh = new Date(T0 + MIN);
  fs.utimesSync(p.env, fresh, fresh);
  assert.equal(G.loginBlocked(opts(p, b, T0 + 2 * MIN)), null);
});
function DAY() { return 24 * 60 * MIN; }

test('parseRetryAfter: seconds, an HTTP-date, and junk', () => {
  const now = Date.UTC(2026, 10, 26, 15, 0, 0);
  assert.equal(G.parseRetryAfter('120', now), 120000);
  assert.equal(G.parseRetryAfter(new Date(now + 90000).toUTCString(), now), 90000);
  assert.equal(G.parseRetryAfter(new Date(now - 90000).toUTCString(), now), 0);
  assert.equal(G.parseRetryAfter('soon', now), null);
  assert.equal(G.parseRetryAfter(undefined, now), null);
});

test('recordRateLimit: Retry-After blocks the type, else the base cooldown; blocked() lifts after', t => {
  const p = tmpPaths(t);
  const gh = Boards.get('greenhouse');
  G.recordRateLimit(opts(p, gh, T0), '120');
  assert.equal(G.blocked(opts(p, gh, T0 + 119000)).reason, 'rate-limited');
  assert.equal(G.blocked(opts(p, gh, T0 + 121000)), null);
  const r = G.recordRateLimit(opts(p, gh, T0 + 200000));
  assert.equal(new Date(r.until).getTime(), T0 + 200000 + 15 * MIN);
  assert.match(G.wallMessage(opts(p, gh, T0 + 200000)), /too many requests/);
});

test('summary lists active blocks, login blocks and low budgets', t => {
  const p = tmpPaths(t);
  const b = board({ pageDelayMs: [0, 0] });
  const boards = { testb: b, mwejobs: Boards.get('mwejobs') };
  for (let i = 0; i < 9; i++) G.recordNav(opts(p, b, T0));
  G.recordWall(opts(p, b, T0));
  G.recordLoginFailure(opts(p, boards.mwejobs, T0));
  const s = G.summary(p, { profile: {}, now: T0 + MIN, boards });
  assert.deepEqual(s.blocks.map(x => [x.board, x.reason]), [['testb', 'wall']]);
  assert.deepEqual(s.loginBlocks.map(x => x.board), ['mwejobs']);
  assert.deepEqual(s.lowBudgets, [{ board: 'testb', pagesLeftToday: 1, budget: 10 }]);
  assert.deepEqual(G.summary({ dir: path.join(p.dir, 'nope') }), { blocks: [], loginBlocks: [], lowBudgets: [] });
});

test('an unreadable guard file counts as empty', t => {
  const p = tmpPaths(t);
  const b = board();
  fs.mkdirSync(path.join(p.dir, 'guard'), { recursive: true });
  fs.writeFileSync(path.join(p.dir, 'guard', 'testb.json'), '{broken');
  assert.deepEqual(G.load(opts(p, b, T0)), {});
  assert.equal(G.beforeNav(opts(p, b, T0)).ok, true);
});

test('board defaults: cooldowns, budgets and MWEJobs login text', () => {
  const ind = Boards.get('indeed');
  assert.deepEqual([ind.wallCooldownMs, ind.wallCooldownMaxMs, ind.dailyPageBudget, ind.loginFailedText], [900000, 14400000, 150, null]);
  const mwe = Boards.get('mwejobs');
  assert.deepEqual([mwe.wallCooldownMs, mwe.wallCooldownMaxMs, mwe.dailyPageBudget], [120000, 120000, 300]);
  assert.equal(ind.batchStopAfterWalls, 2);
  assert.equal(mwe.batchStopAfterWalls, null);
  assert.match('Your login information is incorrect. Please try again.', mwe.loginFailedText);
});
