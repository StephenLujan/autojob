/**
 * jobs.json / apply_log.json access for one applicant.
 *
 * Job ids are "<board>:<nativeId>", e.g. "indeed:adc47613790761af", so ids from
 * different boards never collide. Records also carry `board` and `nativeId`.
 * `dupKey` (title|company|city) flags the same posting found on two boards.
 *
 * Follow-ups: when a job becomes `applied`, every follow-up its board declares
 * (board.afterApply, e.g. MWEJobs' "record the application in MWE") is added
 * to job.followUps as pending. `jobs.js next` serves pending follow-ups before
 * any new application, so a session that dies after Submit can't lose them.
 *
 * jobs.json is the source of truth for every job's status. Change status ONLY
 * through setStatus() (or `node scripts/jobs.js set ...`), which:
 *   - refuses the moves TRANSITIONS forbids (out of applied; around submitted-unconfirmed),
 *   - updates EVERY record with that jobId (duplicates can exist),
 *   - appends an event to apply_log.json,
 *   - updates the Status cell of that job's row in the newest shortlist file.
 */
const fs = require('fs');
const path = require('path');
const { localDate } = require('./applicant');
const Locks = require('./locks');

// Lifecycle: new -> shortlisted -> applying:reached-ats -> applying:form-filled
//   -> submitted-unconfirmed (set just before clicking Submit) -> applied
// Side exits: skipped (chose not to apply), failed-abandoned (tried, could not), expired.
const STATUSES = [
  'new',
  'shortlisted',
  'applying:reached-ats',
  'applying:form-filled',
  'submitted-unconfirmed',
  'applied',
  'skipped',
  'failed-abandoned',
  'expired',
];
const CLOSED = new Set(['applied', 'skipped', 'failed-abandoned', 'expired']);

// The restricted moves. Every move not restricted here is allowed (e.g. re-shortlisting a
// skipped job, or recording an application the applicant made by hand).
const TRANSITIONS = {
  // from this status, only to these
  from: {
    'applied': ['applied'],
    'submitted-unconfirmed': ['submitted-unconfirmed', 'applied', 'applying:form-filled', 'failed-abandoned'],
  },
  // into this status, only from these
  into: {
    'submitted-unconfirmed': ['applying:form-filled', 'submitted-unconfirmed'],
  },
};
const TRANSITION_REASONS = {
  'applied': 'the application was already sent, so the job stays applied',
  'submitted-unconfirmed': 'Submit may already have been sent. Set applied once it is confirmed, applying:form-filled once the applicant confirms it was not sent, or failed-abandoned',
  'into:submitted-unconfirmed': 'submitted-unconfirmed is set just before clicking Submit, from applying:form-filled',
};

/** { ok: true } or { ok: false, reason } for a status change from -> to. */
function canMove(from, to) {
  const allowedOut = TRANSITIONS.from[from];
  if (allowedOut && !allowedOut.includes(to)) return { ok: false, reason: TRANSITION_REASONS[from] };
  const allowedIn = TRANSITIONS.into[to];
  if (allowedIn && !allowedIn.includes(from)) return { ok: false, reason: TRANSITION_REASONS[`into:${to}`] };
  return { ok: true };
}
const FOLLOWUP_STATES = ['pending', 'done', 'not-needed', 'not-possible'];

// Facts verified from a posting, settable with `jobs.js annotate`. value check = allowed values or null (free).
const ANNOTATIONS = {
  workplace: ['remote', 'hybrid', 'onsite', 'unknown'],
  employment: ['permanent', 'contract', 'contract-to-hire', 'temporary', 'part-time', 'unknown'],
  clearance: ['none', 'must-obtain', 'active-required', 'unknown'],
  degree: ['not-required', 'preferred', 'or-equivalent', 'required', 'unknown'],
  matchScore: null,
  fitNote: null,
  boardRef: null,       // the board's own reference number (e.g. an MWE job order id)
  siteConfirmed: ['yes'], // the applicant confirmed an unfamiliar application site is the employer's real one
};
// Card fields a board may not overwrite.
const RESERVED = new Set(['jobId', 'board', 'nativeId', 'status', 'statusDate', 'statusNote', 'followUps', 'dupKey', 'foundDate', 'approvals']);

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); // tolerate a BOM
  if (!raw.trim()) return fallback;
  return JSON.parse(raw);
}

/** Write via temp file + rename so a killed process can't leave half a JSON file. */
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  try {
    fs.renameSync(tmp, file);
  } catch {
    // Windows can refuse the rename if another program has the file open.
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
    try { fs.unlinkSync(tmp); } catch {}
  }
}

const loadJobs = paths => readJson(paths.jobs, []);

const jobsBusyMessage = holder =>
  `jobs.json is being written by ${holder.script || 'another script'} (pid ${holder.pid ?? 'unknown'}). Run one jobs.json writer at a time.`;

/** Refuses (throws) while another live process holds the jobs.json lock. Callers that hold no lock still work. */
function saveJobs(paths, jobs) {
  const holder = Locks.heldByOther(Locks.jobsLockFile(paths));
  if (holder) throw new Error(jobsBusyMessage(holder));
  writeJson(paths.jobs, jobs);
}

/**
 * Hold the jobs.json lock until this process exits (waits up to waitMs for another writer).
 * Throws Locks.LockBusyError with a plain message when another writer keeps it.
 */
function holdJobsLock(paths, { waitMs = 5000 } = {}) {
  const file = Locks.jobsLockFile(paths);
  if (!file) return null;
  try { return Locks.hold(file, { waitMs }); } catch (e) {
    if (e instanceof Locks.LockBusyError) e.message = jobsBusyMessage(e.holder);
    throw e;
  }
}

/** Run fn while holding the jobs.json lock, then release it (unless this process already held it). */
function withJobsLock(paths, fn, { waitMs = 5000 } = {}) {
  const held = holdJobsLock(paths, { waitMs });
  try { return fn(); } finally { if (held && !held.reentrant) Locks.release(held.file); }
}

function appendLog(paths, entry) {
  const log = readJson(paths.applyLog, []);
  log.push({ timestamp: new Date().toISOString(), ...entry });
  writeJson(paths.applyLog, log);
}

/** Follow-ups a board requires after applying (empty for unknown boards). */
function boardFollowUps(boardId) {
  try {
    return (require('./boards').get(boardId).afterApply || []).map(f => ({ id: f.id, label: f.label, state: 'pending' }));
  } catch { return []; }
}

function mergeFollowUps(existing, wanted) {
  const list = Array.isArray(existing) ? existing.map(f => ({ ...f })) : [];
  for (const f of wanted) if (!list.some(x => x.id === f.id)) list.push(f);
  return list;
}

/** [{ job, followUp }] for every pending follow-up, oldest application first. */
function pendingFollowUps(jobs) {
  const out = [];
  for (const j of uniqueJobs(jobs)) for (const f of j.followUps || []) if (f.state === 'pending') out.push({ job: j, followUp: f });
  return out.sort((a, b) => String(a.job.appliedDate || '').localeCompare(String(b.job.appliedDate || '')));
}

/** Mark one follow-up done / not-needed / not-possible on every record with this jobId. */
function setFollowUp(paths, jobs, jobId, followUpId, state, note) {
  if (!FOLLOWUP_STATES.includes(state)) throw new Error(`Follow-up state must be one of: ${FOLLOWUP_STATES.join(', ')}`);
  const matches = jobs.filter(j => j.jobId === jobId);
  if (!matches.length) throw new Error(`No job with jobId "${jobId}"`);
  const has = (matches[0].followUps || []).some(f => f.id === followUpId);
  if (!has) throw new Error(`Job ${jobId} has no follow-up "${followUpId}". It has: ${(matches[0].followUps || []).map(f => f.id).join(', ') || '(none)'}`);
  for (const j of matches) {
    j.followUps = j.followUps.map(f => f.id === followUpId ? { ...f, state, date: localDate(), ...(note ? { note } : {}) } : f);
  }
  saveJobs(paths, jobs);
  appendLog(paths, { jobId, board: matches[0].board, title: matches[0].title, company: matches[0].company, followUp: followUpId, state, ...(note ? { note } : {}) });
  return matches[0];
}

/**
 * Record facts verified from the posting (see ANNOTATIONS) on every record with
 * this jobId. A confirmed workplace type re-judges a stored commute against that
 * type's limit (no API call) when commuteCfg is given.
 */
function annotate(paths, jobs, jobId, fields, commuteCfg) {
  const matches = jobs.filter(j => j.jobId === jobId);
  if (!matches.length) throw new Error(`No job with jobId "${jobId}"`);
  for (const [k, v] of Object.entries(fields)) {
    if (!(k in ANNOTATIONS) && k !== 'ats') throw new Error(`Unknown annotation "${k}". Known: ${Object.keys(ANNOTATIONS).join(', ')}, ats`);
    const allowed = ANNOTATIONS[k];
    if (allowed && !allowed.includes(v)) throw new Error(`${k} must be one of: ${allowed.join(', ')}`);
  }
  for (const j of matches) {
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'ats') j.ats = { ...(j.ats || {}), ...v };
      else j[k] = k === 'matchScore' ? Number(String(v).replace('%', '')) : v;
    }
    if (fields.workplace && commuteCfg && j.commute) j.commute = require('./commute').rejudge(commuteCfg, j.commute, fields.workplace);
  }
  saveJobs(paths, jobs);
  appendLog(paths, { jobId, board: matches[0].board, title: matches[0].title, company: matches[0].company, annotate: fields });
  return matches[0];
}

/**
 * Record the applicant's approval of a Submit (key 'submit') or a follow-up Save
 * (key = follow-up id) on every record with this jobId. `approval` carries
 * { logHash, entries, note }; `at` is added here. pw.js submit checks it and
 * clears it after one use.
 */
function recordApproval(paths, jobs, jobId, key, approval) {
  const matches = jobs.filter(j => j.jobId === jobId);
  if (!matches.length) throw new Error(`No job with jobId "${jobId}"`);
  const rec = { at: new Date().toISOString(), ...approval };
  for (const j of matches) j.approvals = { ...(j.approvals || {}), [key]: rec };
  saveJobs(paths, jobs);
  appendLog(paths, { jobId, board: matches[0].board, title: matches[0].title, company: matches[0].company, approved: key, note: approval.note });
  return matches[0];
}

/** Remove a recorded approval (one use) from every record with this jobId. */
function clearApproval(paths, jobs, jobId, key) {
  const matches = jobs.filter(j => j.jobId === jobId);
  let changed = false;
  for (const j of matches) if (j.approvals && j.approvals[key]) { delete j.approvals[key]; changed = true; }
  if (changed) saveJobs(paths, jobs);
  return matches[0];
}

/** Normalized title|company|city, used to spot one posting listed on several boards. */
function dupKey(job) {
  const norm = v => String(v || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
  const city = String(job.location || '').split(',')[0];
  return `${norm(job.title)}|${norm(job.company)}|${norm(city)}`;
}

/**
 * Merge result cards from a board into jobs.json. Cards already tracked (same
 * board + nativeId) are left untouched. A new card whose dupKey matches an
 * existing job (another board, or a repost) gets possibleDuplicateOf = that
 * jobId. It's only a hint: chains post separate openings per store, so the
 * same title + company + city can be two real jobs.
 * cards: [{ nativeId, title, company, location, salary, url }]
 */
function addJobs(paths, board, cards, extra = {}) {
  const all = loadJobs(paths);
  const byId = new Set(all.map(j => j.jobId));
  const byDup = new Map();
  for (const j of all) if (!byDup.has(j.dupKey || dupKey(j))) byDup.set(j.dupKey || dupKey(j), j);
  const added = [];
  for (const c of cards) {
    if (!c || !c.nativeId) continue;
    const jobId = `${board.id}:${c.nativeId}`;
    if (byId.has(jobId)) continue;
    byId.add(jobId);
    const extraCardFields = Object.fromEntries(Object.entries(c).filter(([k, v]) =>
      !RESERVED.has(k) && !['nativeId', 'title', 'company', 'location', 'salary', 'url'].includes(k) && v !== '' && v != null));
    const rec = {
      ...extraCardFields,
      jobId, board: board.id, nativeId: String(c.nativeId),
      title: c.title || '', company: c.company || '', location: c.location || '', salary: c.salary || '',
      url: c.url || board.jobUrl(c.nativeId),
      status: 'new', foundDate: localDate(), ...extra,
    };
    rec.dupKey = dupKey(rec);
    const twin = byDup.get(rec.dupKey);
    if (twin) rec.possibleDuplicateOf = twin.jobId;
    else byDup.set(rec.dupKey, rec);
    all.push(rec);
    added.push(rec);
  }
  saveJobs(paths, all);
  return { added, total: all.length };
}

/**
 * Jobs that may be the same posting as `job` and are already in play
 * (shortlisted, applying, applied). Same dupKey, and not at two different
 * known street addresses.
 */
function activeTwins(jobs, job) {
  const key = job.dupKey || dupKey(job);
  const addr = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const mine = addr(job.resolvedAddress);
  return uniqueJobs(jobs).filter(j => j.jobId !== job.jobId && (j.dupKey || dupKey(j)) === key &&
    ['shortlisted', 'applying:reached-ats', 'applying:form-filled', 'submitted-unconfirmed', 'applied'].includes(statusOf(j)) &&
    !(mine && j.resolvedAddress && addr(j.resolvedAddress) !== mine));
}

/** A URL for comparing: lowercase host, no fragment, no utm_* parameters, no trailing slash. */
function normalizeUrl(url) {
  const raw = String(url || '').trim();
  let u;
  try { u = new URL(raw); } catch { return raw.replace(/#.*$/, '').replace(/\/+$/, ''); }
  for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k)) u.searchParams.delete(k);
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}${u.search}`;
}

/**
 * The applied job whose ATS URL (on: 'ats') or posting URL (on: 'posting') is this URL,
 * else null. An ATS match wins over a posting match.
 */
function findApplied(jobs, url) {
  const want = normalizeUrl(url);
  if (!want) return null;
  const applied = uniqueJobs(jobs || []).filter(j => statusOf(j) === 'applied');
  const ats = applied.find(j => j.ats && j.ats.url && normalizeUrl(j.ats.url) === want);
  if (ats) return { job: ats, on: 'ats' };
  const posting = applied.find(j => j.url && normalizeUrl(j.url) === want);
  return posting ? { job: posting, on: 'posting' } : null;
}

/** One record per jobId (first occurrence wins). */
function uniqueJobs(jobs) {
  const seen = new Set();
  return jobs.filter(j => {
    const key = j.jobId || j.url;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function statusOf(job) {
  return job.status || 'new';
}

/**
 * Set status on every record with this jobId, log it, and update the shortlist.
 * extra: { note, ats: {type,url,reqId}, method }
 * Mutates and saves `jobs`. Returns the updated first record.
 */
function setStatus(paths, jobs, jobId, status, extra = {}) {
  if (!STATUSES.includes(status)) {
    throw new Error(`Unknown status "${status}". Valid: ${STATUSES.join(', ')}`);
  }
  const matches = jobs.filter(j => j.jobId === jobId);
  if (!matches.length) throw new Error(`No job with jobId "${jobId}" in ${paths.jobs}`);
  const from = statusOf(matches[0]);
  const move = canMove(from, status);
  if (!move.ok) throw new Error(`Can't move ${jobId} from ${from} to ${status}: ${move.reason}.`);
  const now = new Date().toISOString();
  for (const j of matches) {
    j.status = status;
    j.statusDate = now;
    if (extra.note !== undefined) j.statusNote = extra.note;
    if (extra.ats) j.ats = { ...(j.ats || {}), ...extra.ats };
    if (extra.method) j.applyMethod = extra.method;
    if (status === 'applied') {
      j.appliedDate = localDate();
      j.followUps = mergeFollowUps(j.followUps, boardFollowUps(j.board));
    }
    if (extra.shortlistRank !== undefined) j.shortlistRank = extra.shortlistRank;
    if (extra.shortlistDate !== undefined) j.shortlistDate = extra.shortlistDate;
  }
  saveJobs(paths, jobs);
  const job = matches[0];
  appendLog(paths, {
    jobId, board: job.board, title: job.title, company: job.company, from, to: status,
    ...(extra.note ? { note: extra.note } : {}),
    ...(job.ats ? { ats: job.ats } : {}),
    ...(extra.method ? { method: extra.method } : {}),
  });
  const shortlistFile = updateShortlistRow(paths, jobId, status);
  return { job, from, shortlistFile };
}

const STATUS_CELL_RE = new RegExp(`^\\s*(?:${STATUSES.join('|')})(?:\\s+\\d{4}-\\d{2}-\\d{2})?\\s*$`);

/**
 * In the newest shortlist-*.md that mentions jobId, rewrite the first table cell
 * of matching rows, but only when that cell already holds a status value (so
 * other tables in the file, e.g. dropped jobs, are left alone).
 */
function updateShortlistRow(paths, jobId, status) {
  if (!fs.existsSync(paths.jobsDir)) return null;
  const files = fs.readdirSync(paths.jobsDir)
    .filter(f => /^shortlist-\d{4}-\d{2}-\d{2}.*\.md$/.test(f))
    .sort()
    .reverse();
  const label = CLOSED.has(status) ? `${status} ${localDate()}` : status;
  for (const f of files) {
    const file = path.join(paths.jobsDir, f);
    const text = fs.readFileSync(file, 'utf8');
    if (!text.includes(jobId)) continue;
    let changed = false;
    const lines = text.split(/\r?\n/).map(line => {
      if (!line.trim().startsWith('|') || !line.includes(jobId)) return line;
      const cells = line.split('|');
      if (cells.length < 3 || !STATUS_CELL_RE.test(cells[1])) return line;
      cells[1] = ` ${label} `;
      changed = true;
      return cells.join('|');
    });
    if (changed) {
      fs.writeFileSync(file, lines.join(text.includes('\r\n') ? '\r\n' : '\n'));
      return file;
    }
  }
  return null;
}

module.exports = {
  STATUSES, CLOSED, TRANSITIONS, canMove, FOLLOWUP_STATES, ANNOTATIONS, readJson, writeJson, loadJobs, saveJobs, appendLog,
  holdJobsLock, withJobsLock,
  dupKey, addJobs, activeTwins, uniqueJobs, statusOf, setStatus, updateShortlistRow, normalizeUrl, findApplied,
  boardFollowUps, mergeFollowUps, pendingFollowUps, setFollowUp, annotate,
  RESERVED, recordApproval, clearApproval,
};
