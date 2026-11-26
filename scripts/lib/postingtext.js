/**
 * Posting text store: applicants/<id>/jobs/text/<safeJobId>.txt plus the
 * `postingText` metadata on every jobs.json record that shares the jobId.
 *
 * Safe_Job_Id: every char outside [A-Za-z0-9._-] (including ':') becomes %XX,
 * the hex of its UTF-16 code unit, so the mapping is injective and reversible
 * and file names never contain ':' or a path separator.
 *
 * Text files are written to <file>.tmp and renamed. jobs.json is written
 * through jobstore.saveJobs (also atomic). Metadata is only touched after the
 * file write succeeded.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { localDate } = require('./applicant');
const { saveJobs } = require('./jobstore');

const SIZE_CAP = 200000;
const SOURCES = ['pw-read', 'manual', 'feed'];

function safeJobId(jobId) {
  const s = String(jobId);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (/[A-Za-z0-9._-]/.test(c)) { out += c; continue; }
    const code = s.charCodeAt(i);
    // %XX for code units up to 0xFF; %uXXXX above that, so decoding is unambiguous.
    out += code <= 0xFF
      ? '%' + code.toString(16).toUpperCase().padStart(2, '0')
      : '%u' + code.toString(16).toUpperCase().padStart(4, '0');
  }
  return out;
}

/** Inverse of safeJobId. */
function unsafeJobId(safeId) {
  return String(safeId).replace(/%u([0-9A-F]{4})|%([0-9A-F]{2})/g,
    (_, wide, narrow) => String.fromCharCode(parseInt(wide || narrow, 16)));
}

const textDir = paths => path.join(paths.jobsDir, 'text');
const textPath = (paths, jobId) => path.join(textDir(paths), `${safeJobId(jobId)}.txt`);
const hashOf = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/** { text, length, truncated, hash } when the file exists and matches the stored hash, else null. Never throws. */
function get(paths, jobs, jobId) {
  try {
    const job = (jobs || []).find(j => j.jobId === jobId);
    const meta = job && job.postingText;
    if (!meta || !meta.hash) return null;
    const file = textPath(paths, jobId);
    if (!fs.existsSync(file)) return null;
    const text = fs.readFileSync(file, 'utf8');
    if (hashOf(text) !== meta.hash) return null;
    return { text, length: meta.length, truncated: !!meta.truncated, hash: meta.hash };
  } catch {
    return null;
  }
}

/**
 * Save rawText as the posting text of jobId. Returns { jobId, length, truncated, changed }.
 * Throws (before touching disk) for an unknown source, unknown jobId, or blank text.
 */
function save(paths, jobs, jobId, rawText, source) {
  if (!SOURCES.includes(source)) {
    throw new Error(`Unknown posting text source "${source}". Valid: ${SOURCES.join(', ')}`);
  }
  const matches = jobs.filter(j => j.jobId === jobId);
  if (!matches.length) throw new Error(`Unknown jobId "${jobId}"`);
  const raw = rawText == null ? '' : String(rawText);
  if (!raw.trim()) throw new Error(`Posting text for "${jobId}" is empty`);

  const truncated = raw.length > SIZE_CAP;
  let saved = truncated ? raw.slice(0, SIZE_CAP) : raw;
  // Slicing may split a surrogate pair; a lone high surrogate would be written
  // as U+FFFD and break the hash on read-back, so drop it.
  if (truncated && /[\uD800-\uDBFF]$/.test(saved)) saved = saved.slice(0, -1);
  const hash = hashOf(saved);
  const prev = matches[0].postingText || {};
  const changed = prev.hash === undefined || prev.hash !== hash;

  const file = textPath(paths, jobId);
  if (changed || !fs.existsSync(file)) {
    const tmp = `${file}.tmp`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, saved);
      fs.renameSync(tmp, file);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch {}
      throw e;
    }
  }

  const today = localDate();
  for (const j of matches) {
    const old = j.postingText || {};
    j.postingText = {
      hash,
      length: saved.length,
      source,
      fetchedDate: today,
      truncated,
      textChangedDate: changed ? today : (old.textChangedDate || today),
    };
  }
  saveJobs(paths, jobs);
  return { jobId, length: saved.length, truncated, changed };
}

/**
 * Handler for `jobs.js text <jobId> [--file <path>]`. `args` is the argv after
 * the command name. Never throws and never exits: returns { result, exitCode }
 * where result is { ok: true, jobId, length, truncated, changed } or { ok: false, error }.
 * `readStdin` is injectable for tests; it defaults to reading fd 0.
 */
function runTextCommand(paths, jobs, args, readStdin = () => fs.readFileSync(0, 'utf8')) {
  const argv = [...args];
  const i = argv.indexOf('--file');
  let file;
  if (i !== -1) { file = argv[i + 1]; argv.splice(i, 2); }
  const jobId = argv[0];
  const fail = error => ({ result: { ok: false, error }, exitCode: 1 });
  if (!jobId) return fail('usage: jobs.js text <jobId> [--file <path>] (reads stdin without --file)');
  if (i !== -1 && !file) return fail(`--file needs a path (jobId "${jobId}")`);
  let raw;
  try {
    raw = file ? fs.readFileSync(file, 'utf8') : readStdin();
  } catch (e) {
    return fail(`Could not read posting text for "${jobId}": ${e.message}`);
  }
  try {
    return { result: { ok: true, ...save(paths, jobs, jobId, raw, 'manual') }, exitCode: 0 };
  } catch (e) {
    return fail(e.message);
  }
}

/**
 * Auto-save decision for `pw.js read`. Maps `url` to a jobId through
 * board.nativeIdFromUrl, finds the tracked job and saves `text` with source
 * 'pw-read'. Returns the postingText summary { saved: true, length, truncated,
 * changed }, { saved: false, error } when the save fails, or undefined when
 * nothing matches (no board, no nativeIdFromUrl, no id, no tracked job).
 * Never throws.
 */
function saveForPage(paths, jobs, board, url, text) {
  try {
    if (!board || typeof board.nativeIdFromUrl !== 'function') return undefined;
    const nativeId = board.nativeIdFromUrl(url);
    if (!nativeId) return undefined;
    const jobId = `${board.id}:${nativeId}`;
    if (!(jobs || []).some(j => j.jobId === jobId)) return undefined;
    try {
      const r = save(paths, jobs, jobId, text, 'pw-read');
      return { saved: true, length: r.length, truncated: r.truncated, changed: r.changed };
    } catch (e) {
      return { saved: false, error: e.message };
    }
  } catch {
    return undefined;
  }
}

module.exports = { saveForPage, runTextCommand, SIZE_CAP, safeJobId, unsafeJobId, textPath, hashOf, get, save };
