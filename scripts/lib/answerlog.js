/**
 * Per-job answers log: a record of every value pw.js put into an application
 * form, so the applicant reviews what the script filled (not the model's
 * summary) before Submit, and so pw.js submit can tell whether the answers
 * changed after the applicant approved them.
 *
 * One file per job: applicants/<id>/jobs/answers/<safeJobId>.json, a JSON array
 * of entries:
 *   { ts, kind: 'answer'|'action'|'refusal', action, field, value, source,
 *     fieldKind, url, frame, followUp }
 * - 'answer'  a value was put into a field (fill, select, check, fillKnown, …).
 * - 'action'  a button/link was clicked.
 * - 'refusal' a tripwire refused an action.
 *
 * A secret is logged as "(secret NAME)" and a private.js value as
 * "(private.js <key>)": the real value is never written here, and reviewText()
 * never prints a secret, private or (under policy 'answer') EEO value.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PostingText = require('./postingtext');

const KINDS = ['answer', 'action', 'refusal'];

function fileFor(paths, jobId) {
  return path.join(paths.answersDir || path.join(paths.jobsDir, 'answers'), `${PostingText.safeJobId(jobId)}.json`);
}

/** All entries for a job, oldest first. [] when nothing is logged yet. Never throws. */
function load(paths, jobId) {
  const file = fileFor(paths, jobId);
  try {
    if (!fs.existsSync(file)) return [];
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    const data = raw.trim() ? JSON.parse(raw) : [];
    return Array.isArray(data) ? data : [];
  } catch { return []; }
}

/** Append one entry (ts added here) and return the saved entry. Writes via temp file + rename. */
function append(paths, jobId, entry) {
  if (entry && entry.kind && !KINDS.includes(entry.kind)) throw new Error(`Unknown answer-log kind "${entry.kind}"`);
  const file = fileFor(paths, jobId);
  const list = load(paths, jobId);
  const saved = { ts: new Date().toISOString(), ...entry };
  list.push(saved);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2) + '\n');
  try { fs.renameSync(tmp, file); }
  catch { fs.writeFileSync(file, JSON.stringify(list, null, 2) + '\n'); try { fs.unlinkSync(tmp); } catch {} }
  return saved;
}

/** The timestamp of the most recent entry of any kind, or null. Used for the screenshot-freshness check. */
function lastTimestamp(entries) {
  const ts = (entries || []).map(e => e && e.ts).filter(Boolean).sort();
  return ts.length ? ts[ts.length - 1] : null;
}

/** The 'answer' entries, scoped to a follow-up when `followUp` is given (else the main application). */
function answerEntries(entries, followUp) {
  return (entries || []).filter(e => e && e.kind === 'answer' && (followUp ? e.followUp === followUp : !e.followUp));
}

/**
 * A stable sha256 over the answer entries (content only, not timestamps), used
 * to detect answers changing after an approval. Order-sensitive.
 */
function answersHash(entries, followUp) {
  const content = answerEntries(entries, followUp).map(e => ({
    action: e.action || null, field: e.field || null, value: e.value ?? null,
    source: e.source || null, fieldKind: e.fieldKind || null,
  }));
  return crypto.createHash('sha256').update(JSON.stringify(content), 'utf8').digest('hex');
}

function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

/**
 * The job whose answers log a pw.js call should write to:
 *   - the --job id when given;
 *   - else the applying:* job whose ats.url or url host matches the page host;
 *   - else the only applying:* job;
 *   - else null (e.g. a board search form, where nothing is logged).
 */
function currentJob(jobs, pageUrl, explicitId) {
  const list = Array.isArray(jobs) ? jobs : [];
  if (explicitId) return list.find(j => j.jobId === explicitId) || null;
  const applying = [];
  const seen = new Set();
  for (const j of list) {
    if (!String(j.status || '').startsWith('applying:')) continue;
    if (seen.has(j.jobId)) continue;
    seen.add(j.jobId);
    applying.push(j);
  }
  const host = hostOf(pageUrl);
  if (host) {
    const byHost = applying.find(j => hostOf(j.ats && j.ats.url) === host || hostOf(j.url) === host);
    if (byHost) return byHost;
  }
  return applying.length === 1 ? applying[0] : null;
}

const NEEDS_APPLICANT_KINDS = new Set(['legal-consent', 'identity', 'reference', 'essay']);
/** The answer entries that need the applicant's own OK whatever the submit policy. */
function needsApplicant(entries) {
  return answerEntries(entries).filter(e => NEEDS_APPLICANT_KINDS.has(e.fieldKind));
}

/** How a value is shown in reviewText: secrets, private values and EEO answers are never printed. */
function displayValue(e, eeoPolicy) {
  const v = String(e.value == null ? '' : e.value);
  if (/^\(secret /.test(v)) return '(saved password)';
  if (/^\(private\.js /.test(v) || /^private\.js/.test(String(e.source || ''))) return '(from your private file)';
  if (/^\(eeoAnswers/.test(v) || String(e.fieldKind || '').startsWith('eeo:')) {
    return eeoPolicy === 'answer' ? '(your saved EEO answer)' : v;
  }
  return v;
}

/**
 * The final value per field: for each field name the latest answer entry, in the
 * order the fields first appeared. Probe values and retries are replaced, so the
 * review shows what will be submitted. An entry with no field name is kept as is.
 */
function latestPerField(answers) {
  const byField = new Map();
  const list = [];
  for (const e of answers) {
    const key = e.field ? String(e.field).replace(/\s+/g, ' ').trim().toLowerCase() : null;
    if (key === null) { list.push({ e }); continue; }
    if (byField.has(key)) byField.get(key).e = e;
    else { const slot = { e }; byField.set(key, slot); list.push(slot); }
  }
  return list.map(s => s.e);
}
/**
 * A plain-text review of what will be submitted, shown to the applicant word
 * for word. One line per answered field, then what needs their OK and the
 * screenshot path. Never contains a secret, private or (under 'answer') EEO value.
 * opts: { followUp, eeoPolicy, screenshot, history }; history lists every attempt, not just the latest per field
 */
function reviewText(job, entries, opts = {}) {
  const answers = opts.history ? answerEntries(entries, opts.followUp) : latestPerField(answerEntries(entries, opts.followUp));
  const lines = [`Application: ${(job && job.title) || '(unknown title)'} at ${(job && job.company) || '(unknown employer)'}`];
  if (opts.followUp) lines[0] += ` — follow-up: ${opts.followUp}`;
  lines.push('');
  if (!answers.length) lines.push('(no fields were recorded as filled)');
  for (const e of answers) {
    const src = e.source ? ` (from ${e.source})` : '';
    lines.push(`${e.field || '(field)'}: ${displayValue(e, opts.eeoPolicy)}${src}`);
  }
  const needs = opts.history ? needsApplicant(entries) : latestPerField(needsApplicant(entries));
  if (needs.length) {
    lines.push('', 'Needs your OK:');
    for (const e of needs) lines.push(`- ${e.field || '(field)'}`);
  }
  if (opts.screenshot) lines.push('', `Screenshot: ${opts.screenshot}`);
  return lines.join('\n');
}

module.exports = {
  KINDS, fileFor, load, append, answerEntries, answersHash, currentJob,
  needsApplicant, reviewText, displayValue, lastTimestamp,
};
