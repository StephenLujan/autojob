/**
 * jobs.json / apply_log.json access for one applicant.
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
    jobId, title: job.title, company: job.company, from, to: status,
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
  uniqueJobs, statusOf, setStatus, updateShortlistRow,
};
