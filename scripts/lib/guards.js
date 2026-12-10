/**
 * Per-board guards that hold across separate script calls:
 *   - pacing: at least the board's pageDelayMs (jittered) between page loads (1.1)
 *   - walls: after an anti-bot or time-out page, no page loads there until
 *     blockedUntil (15 min after the first wall of the day, doubling, capped) (1.2).
 *     After board.batchStopAfterWalls walls in a local day, batch scripts
 *     (opts.batch: resolve_addresses.js, verify_shortlist.js) load no more of its
 *     pages until midnight; this reads the same walls count, no new fields
 *   - daily page budget per board, resetting at local midnight (1.3)
 *   - login: one failed sign-in blocks automatic sign-in there for 24 h, or
 *     until applicants/<id>/.env changes (1.4)
 *   - feed boards: a 429's Retry-After pauses that feed type (1.2)
 *
 * State lives in applicants/<id>/guard/<board>.json:
 *   { lastNavAt, pages: { date, count }, walls: { date, count },
 *     blockedUntil, blockedReason, blockedPhrase?, blockedSnippet?, loginFailedAt, envStamp }
 * An unreadable file counts as empty. Agents never edit or delete these
 * files; only a person does.
 *
 * Functions take opts = { paths, board, profile, now = Date.now(), env = process.env, rand, batch }.
 */
const fs = require('fs');
const path = require('path');
const { readJson, writeJson } = require('./jobstore');
const { localDate } = require('./applicant');
const Pacing = require('./pacing');
const Stops = require('./stops');

const DAY_MS = 24 * 60 * 60 * 1000;
const LOGIN_BLOCK_MS = DAY_MS;
const LOW_BUDGET_SHARE = 0.2;

/** applicants/<id>/guard, from paths.guardDir, paths.dir or paths.jobsDir; null when none is known. */
function guardDir(paths) {
  if (!paths) return null;
  if (paths.guardDir) return paths.guardDir;
  if (paths.dir) return path.join(paths.dir, 'guard');
  if (paths.jobsDir) return path.join(path.dirname(paths.jobsDir), 'guard');
  return null;
}
const applicantDir = paths => (paths && (paths.dir || (paths.jobsDir && path.dirname(paths.jobsDir)))) || null;
const applicantId = opts => opts.id || path.basename(applicantDir(opts.paths) || '<id>');
const envFile = paths => (paths && (paths.env || (applicantDir(paths) && path.join(applicantDir(paths), '.env')))) || null;
const fileFor = (paths, boardId) => { const d = guardDir(paths); return d ? path.join(d, `${boardId}.json`) : null; };
const guardFileText = opts => `applicants/${applicantId(opts)}/guard/${opts.board.id}.json`;

function load(opts) {
  const file = fileFor(opts.paths, opts.board.id);
  if (!file) return {};
  try {
    const s = readJson(file, {});
    return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
  } catch { return {}; }
}

function save(opts, state) {
  const file = fileFor(opts.paths, opts.board.id);
  if (file) writeJson(file, state);
  return state;
}

const nowOf = opts => (opts.now === undefined ? Date.now() : opts.now);
const today = now => localDate(new Date(now));
const hhmm = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayHhmm = t => `${new Date(t).toLocaleDateString('en-US', { weekday: 'short' })} ${hhmm(t)}`;
const minutesUntil = (t, now) => Math.max(1, Math.ceil((t - now) / 60000));
const iso = t => new Date(t).toISOString();

/** Local midnight after `now`. */
function nextMidnight(now) {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

/** The applicant's daily page budget for this board: policies.dailyPageBudget[board.id], else the board's. */
function budgetFor(board, profile) {
  const own = profile && profile.policies && profile.policies.dailyPageBudget;
  const v = own && typeof own === 'object' ? own[board.id] : undefined;
  return v ?? board.dailyPageBudget;
}

const pagesToday = (state, now) => (state.pages && state.pages.date === today(now) ? state.pages.count || 0 : 0);
const wallsToday = (state, now) => (state.walls && state.walls.date === today(now) ? state.walls.count || 0 : 0);

/** Pages left today when 20% or less of the budget is left, else null. */
function lowBudget(opts, state = load(opts)) {
  const budget = budgetFor(opts.board, opts.profile);
  if (!budget) return null;
  const left = Math.max(0, budget - pagesToday(state, nowOf(opts)));
  return left <= budget * LOW_BUDGET_SHARE ? left : null;
}

/** Active block { until (ms), reason } or null. */
function activeBlock(state, now) {
  return state.blockedUntil && state.blockedUntil > now ? { until: state.blockedUntil, reason: state.blockedReason || 'wall' } : null;
}

function wallMessage(opts, state = load(opts)) {
  const now = nowOf(opts);
  const { board } = opts;
  const until = state.blockedUntil || now;
  if (state.blockedReason === 'rate-limited') {
    return `${board.name} answered "too many requests". Requests to it are paused until ${hhmm(until)} (in ${minutesUntil(until, now)} min). ` +
      `Don't retry before then. Never edit or delete ${guardFileText(opts)}.`;
  }
  const n = wallsToday(state, now);
  const dayStop = board.batchStopAfterWalls && n >= board.batchStopAfterWalls
    ? ` After ${n} walls today, batch scripts load no more ${board.name} pages until tomorrow.` : '';
  return `${board.name} showed an anti-bot check or a time-out page. Browser scripts won't load ${board.name} pages until ${hhmm(until)} (in ${minutesUntil(until, now)} min). ` +
    `A person clears the check in the Chrome window; the pause ends at ${hhmm(until)} either way. Don't retry before then. ` +
    `Never edit or delete ${guardFileText(opts)}.${dayStop}`;
}

/**
 * Batch scripts only: a stop 'wall' (batchDay: true, until local midnight) once the board
 * had board.batchStopAfterWalls walls today, else null. Reads the same walls count as recordWall.
 */
function batchDayStop(opts, state = load(opts)) {
  const { board } = opts;
  const limit = board.batchStopAfterWalls;
  const now = nowOf(opts);
  const n = wallsToday(state, now);
  if (!limit || n < limit) return null;
  return Stops.stop('wall',
    `${board.name} showed an anti-bot check ${n} times today. Batch scripts (resolve_addresses.js, verify_shortlist.js) load no more ${board.name} pages until tomorrow. ` +
    `Never edit or delete ${guardFileText(opts)}.`,
    { blocked: true, batchDay: true, until: iso(nextMidnight(now)) });
}

function wallStop(opts, state) {
  return Stops.stop('wall', wallMessage(opts, state), {
    blocked: true, until: iso(state.blockedUntil),
    ...(state.blockedReason === 'rate-limited' ? {} : {
      personMustDo: `Look at the ${opts.board.name} tab of the Chrome window. If a check shows, clear it. If nothing unusual shows, no action is needed: wait until ${hhmm(state.blockedUntil)}.`,
      ...(state.blockedPhrase ? { matched: state.blockedPhrase, snippet: state.blockedSnippet || '' } : {}),
    }),
  });
}

function budgetMessage(opts, state = load(opts)) {
  const { board } = opts;
  const budget = budgetFor(board, opts.profile);
  return `${board.name}: ${pagesToday(state, nowOf(opts))} of ${budget} page loads used today, the daily budget ` +
    `(policies.dailyPageBudget.${board.id} in applicants/${applicantId(opts)}/profile.js). No more ${board.name} pages until the budget resets at midnight. ` +
    `Don't work around it; only the applicant changes the budget.`;
}

/**
 * Check before loading a board page. { ok: true, waitMs, pagesLeft, budget }, or a
 * stop 'wall' (blocked until a time; with opts.batch also the batch-day stop) or
 * 'budget' (used up for today).
 */
function beforeNav(opts) {
  const now = nowOf(opts);
  const state = load(opts);
  if (opts.batch) { const day = batchDayStop(opts, state); if (day) return day; }
  if (activeBlock(state, now)) return wallStop(opts, state);
  const budget = budgetFor(opts.board, opts.profile);
  const used = pagesToday(state, now);
  if (budget && used >= budget) {
    return Stops.stop('budget', budgetMessage(opts, state), {
      until: iso(nextMidnight(now)),
      personMustDo: `Only the applicant can raise policies.dailyPageBudget.${opts.board.id}; otherwise wait until tomorrow.`,
    });
  }
  const gap = Pacing.jitterMs(opts.board, opts.env || process.env, opts.rand);
  const waitMs = state.lastNavAt ? Math.max(0, state.lastNavAt + gap - now) : 0;
  return { ok: true, waitMs, pagesLeft: budget ? budget - used : null, budget: budget || null };
}

/** Count one page load now. */
function recordNav(opts) {
  const now = nowOf(opts);
  const state = load(opts);
  state.lastNavAt = now;
  state.pages = { date: today(now), count: pagesToday(state, now) + 1 };
  return save(opts, state);
}

const sleepFor = ms => new Promise(r => setTimeout(r, ms));

/**
 * One paced page load: check, wait out the pacing gap, count the page.
 * Resolves { ok: true, pacedMs, pagesLeft, pagesLeftToday? } or the beforeNav stop.
 */
async function navTurn(opts, sleep = sleepFor) {
  const check = beforeNav(opts);
  if (!check.ok) return check;
  if (check.waitMs > 0) await sleep(check.waitMs);
  const at = opts.now === undefined ? Date.now() : opts.now + check.waitMs;
  const state = recordNav({ ...opts, now: at });
  const low = lowBudget({ ...opts, now: at }, state);
  return {
    ok: true, pacedMs: check.waitMs,
    pagesLeft: check.budget ? Math.max(0, check.budget - pagesToday(state, at)) : null,
    ...(low !== null ? { pagesLeftToday: low } : {}),
  };
}

/** Result fields for a paced navigation: pacedMs when a wait happened, pagesLeftToday when low. */
function turnFields(turn) {
  if (!turn) return {};
  return { ...(turn.pacedMs > 0 ? { pacedMs: turn.pacedMs } : {}), ...(turn.pagesLeftToday !== undefined ? { pagesLeftToday: turn.pagesLeftToday } : {}) };
}

/**
 * A wall was seen: block the board for min(base * 2^(wallsToday - 1), max).
 * A wall seen while already blocked (e.g. a second read of the same page) doesn't extend it.
 * `opts.evidence` ({ phrase, snippet }, from lib/wallcheck.js) is saved as blockedPhrase and
 * blockedSnippet and shown in the stop.
 * Returns the stop 'wall' result.
 */
function recordWall(opts) {
  const now = nowOf(opts);
  const state = load(opts);
  const active = activeBlock(state, now);
  if (!(active && active.reason === 'wall')) {
    const count = wallsToday(state, now) + 1;
    const base = opts.board.wallCooldownMs;
    const max = opts.board.wallCooldownMaxMs;
    const cooldown = Math.min(base * 2 ** (count - 1), max);
    state.walls = { date: today(now), count };
    state.blockedUntil = Math.max(now + cooldown, active ? active.until : 0);
    state.blockedReason = 'wall';
    if (opts.evidence && opts.evidence.phrase) {
      state.blockedPhrase = String(opts.evidence.phrase).slice(0, 80);
      state.blockedSnippet = String(opts.evidence.snippet || '').slice(0, 300);
    } else { delete state.blockedPhrase; delete state.blockedSnippet; }
    save(opts, state);
  }
  return wallStop(opts, state);
}

/** Seconds or an HTTP-date to milliseconds from now; null when missing or unparseable. */
function parseRetryAfter(value, now = Date.now()) {
  if (value === undefined || value === null || value === '') return null;
  const s = String(value).trim();
  if (/^\d+$/.test(s)) return Number(s) * 1000;
  const t = Date.parse(s);
  return Number.isFinite(t) ? Math.max(0, t - now) : null;
}

/** A feed answered 429: pause that type for Retry-After, else the board's base cooldown. Returns { until }. */
function recordRateLimit(opts, retryAfter) {
  const now = nowOf(opts);
  const state = load(opts);
  const ms = parseRetryAfter(retryAfter, now) ?? opts.board.wallCooldownMs;
  state.blockedUntil = Math.max(now + ms, (activeBlock(state, now) || {}).until || 0);
  state.blockedReason = 'rate-limited';
  save(opts, state);
  return { until: iso(state.blockedUntil) };
}

/** { until (ISO), reason } while the board is blocked, else null. Reads only. */
function blocked(opts) {
  const b = activeBlock(load(opts), nowOf(opts));
  return b ? { until: iso(b.until), reason: b.reason } : null;
}

function envStampOf(paths) {
  const file = envFile(paths);
  if (!file) return null;
  try { const st = fs.statSync(file); return { mtimeMs: st.mtimeMs, size: st.size }; } catch { return null; }
}
const sameStamp = (a, b) => (a === null || a === undefined) ? (b === null || b === undefined)
  : !!b && a.mtimeMs === b.mtimeMs && a.size === b.size;

function loginMessage(opts, state) {
  const { board } = opts;
  return `Sign-in to ${board.name} failed at ${hhmm(state.loginFailedAt)}. Automatic sign-in there is blocked until ` +
    `${dayHhmm(state.loginFailedAt + LOGIN_BLOCK_MS)} so the account isn't locked, or until the applicant updates applicants/${applicantId(opts)}/.env. ` +
    `Ask the applicant to sign in by hand in the Chrome window, or to correct the .env.`;
}
const loginPersonMustDo = opts => `Sign in to ${opts.board.name} by hand in the Chrome window, or correct applicants/${applicantId(opts)}/.env.`;

/** A sign-in failed: record when, and the .env's mtime and size (never its contents). Returns the stop 'login-failed'. */
function recordLoginFailure(opts) {
  const now = nowOf(opts);
  const state = load(opts);
  if (!loginBlocked(opts)) {
    state.loginFailedAt = now;
    state.envStamp = envStampOf(opts.paths);
    save(opts, state);
  }
  return Stops.stop('login-failed', loginMessage(opts, state), {
    until: iso(state.loginFailedAt + LOGIN_BLOCK_MS), personMustDo: loginPersonMustDo(opts),
  });
}

/** A stop 'login-blocked' while a failure is under 24 h old and the .env is unchanged since, else null. */
function loginBlocked(opts) {
  const now = nowOf(opts);
  const state = load(opts);
  if (!state.loginFailedAt || now - state.loginFailedAt >= LOGIN_BLOCK_MS) return null;
  if (!sameStamp(state.envStamp, envStampOf(opts.paths))) return null;
  return Stops.stop('login-blocked', loginMessage(opts, state), {
    until: iso(state.loginFailedAt + LOGIN_BLOCK_MS), personMustDo: loginPersonMustDo(opts),
  });
}

/**
 * Active blocks, login blocks and low budgets across every guard file, for status output.
 * opts: { profile, now, boards } (boards: id -> board; defaults to the registry).
 */
function summary(paths, opts = {}) {
  const dir = guardDir(paths);
  const out = { blocks: [], loginBlocks: [], lowBudgets: [] };
  if (!dir || !fs.existsSync(dir)) return out;
  const lookup = opts.boards || (id => { try { return require('./boards').get(id); } catch { return null; } });
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
    const board = typeof lookup === 'function' ? lookup(f.slice(0, -5)) : lookup[f.slice(0, -5)];
    if (!board) continue;
    const o = { paths, board, profile: opts.profile, now: opts.now };
    const state = load(o);
    const b = activeBlock(state, nowOf(o));
    if (b) out.blocks.push({ board: board.id, until: iso(b.until), reason: b.reason });
    const lb = loginBlocked(o);
    if (lb) out.loginBlocks.push({ board: board.id, until: lb.until });
    const low = board.kind === 'feed' ? null : lowBudget(o, state);
    if (low !== null) out.lowBudgets.push({ board: board.id, pagesLeftToday: low, budget: budgetFor(board, opts.profile) });
  }
  return out;
}

/**
 * Plain sentences for a summary() result, e.g. "Indeed is paused until 14:35 (anti-bot check)."
 * opts: { nameOf: id -> board name, now }. A time on another day carries the weekday.
 */
function summarySentences(sum, opts = {}) {
  const now = opts.now === undefined ? Date.now() : opts.now;
  const nameOf = opts.nameOf || (id => { try { return require('./boards').get(id).name; } catch { return id; } });
  const when = t => (localDate(new Date(t)) === localDate(new Date(now)) ? hhmm(t) : dayHhmm(t));
  const why = { wall: 'anti-bot check', 'rate-limited': 'too many requests' };
  const lines = [];
  for (const b of (sum && sum.blocks) || []) lines.push(`${nameOf(b.board)} is paused until ${when(Date.parse(b.until))} (${why[b.reason] || b.reason}).`);
  for (const b of (sum && sum.loginBlocks) || []) lines.push(`Automatic sign-in to ${nameOf(b.board)} is blocked until ${when(Date.parse(b.until))} (a sign-in failed).`);
  for (const b of (sum && sum.lowBudgets) || []) lines.push(`${nameOf(b.board)} has ${b.pagesLeftToday} page load${b.pagesLeftToday === 1 ? '' : 's'} left today (of ${b.budget}).`);
  return lines;
}

module.exports = {
  LOGIN_BLOCK_MS, guardDir, load, budgetFor, lowBudget, beforeNav, batchDayStop, recordNav, navTurn, turnFields,
  recordWall, wallMessage, budgetMessage, parseRetryAfter, recordRateLimit, blocked,
  recordLoginFailure, loginBlocked, summary, summarySentences,
};
