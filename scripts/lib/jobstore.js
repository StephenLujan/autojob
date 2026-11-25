/**
 * jobs.json / apply_log.json access for one applicant.
 *
 * Job ids are "<board>:<nativeId>", e.g. "indeed:adc47613790761af", so ids from
 * different boards never collide. Records also carry `board` and `nativeId`.
 * `dupKey` (title|company|city) flags the same posting found on two boards.
 *
 * jobs.json is the source of truth for every job's status. Change status ONLY
 * through setStatus() (or `node scripts/jobs.js set ...`), which:
 *   - updates EVERY record with that jobId (duplicates can exist),
 *   - appends an event to apply_log.json,
 *   - updates the Status cell of that job's row in the newest shortlist file.
 */
const fs = require('fs');
const path = require('path');
const { localDate } = require('./applicant');

// Lifecycle: new -> shortlisted -> applying:reached-ats -> applying:form-filled -> applied
// Side exits: skipped (chose not to apply), failed-abandoned (tried, could not), expired.
const STATUSES = [
  'new',
  'shortlisted',
  'applying:reached-ats',
  'applying:form-filled',
  'applied',
  'skipped',
  'failed-abandoned',
  'expired',
];
const CLOSED = new Set(['applied', 'skipped', 'failed-abandoned', 'expired']);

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
const saveJobs = (paths, jobs) => writeJson(paths.jobs, jobs);

function appendLog(paths, entry) {
  const log = readJson(paths.applyLog, []);
  log.push({ timestamp: new Date().toISOString(), ...entry });
  writeJson(paths.applyLog, log);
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
    const rec = {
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
    ['shortlisted', 'applying:reached-ats', 'applying:form-filled', 'applied'].includes(statusOf(j)) &&
    !(mine && j.resolvedAddress && addr(j.resolvedAddress) !== mine));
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
  const now = new Date().toISOString();
  for (const j of matches) {
    j.status = status;
    j.statusDate = now;
    if (extra.note !== undefined) j.statusNote = extra.note;
    if (extra.ats) j.ats = { ...(j.ats || {}), ...extra.ats };
    if (extra.method) j.applyMethod = extra.method;
    if (status === 'applied') j.appliedDate = localDate();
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
  STATUSES, CLOSED, readJson, writeJson, loadJobs, saveJobs, appendLog,
  dupKey, addJobs, activeTwins, uniqueJobs, statusOf, setStatus, updateShortlistRow,
};
