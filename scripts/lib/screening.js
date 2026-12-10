/**
 * Screening logic used by scripts/screen_jobs.js, kept free of CLI and profile
 * loading so tests can call it with temp `paths` and an in-memory `jobs` array.
 *
 * Scanned input, stored-verdict freshness, flagged-quote verification and skip
 * selection live here. Filter calling and verdict storage (7.2) and skip mode
 * and reporting (7.3) build on these functions.
 */
const PostingText = require('./postingtext');
const S = require('./jobstore');
const Filters = require('./filters');

/** Card_Text: title, company, location and cardText of the job record. */
function cardTextFor(job) {
  return [job.title, job.company, job.location, job.cardText].filter(Boolean).join(' | ');
}

/**
 * What a filter gets to scan for one job.
 * Trusted posting text (file present, hash matches metadata):
 *   { scannedText: title + '\n' + text, cardOnly: false, truncated, hash }
 * Otherwise Card_Text: { scannedText, cardOnly: true, truncated: false, hash: null }.
 */
function scannedInputFor(paths, jobs, job) {
  const stored = PostingText.get(paths, jobs, job.jobId);
  if (stored) {
    return {
      scannedText: `${job.title || ''}\n${stored.text}`,
      cardOnly: false,
      truncated: !!stored.truncated,
      hash: stored.hash,
    };
  }
  return { scannedText: cardTextFor(job), cardOnly: true, truncated: false, hash: null };
}

/** True when the stored entry has the verdict format (not the old { bucket, signals }). */
function hasVerdict(entry) {
  return !!entry && typeof entry.verdict === 'string';
}

/**
 * Should `filterId` screen `job` again without --all?
 * Yes when there is no verdict-format entry, or its hash no longer matches the
 * current text hash (text appeared where there was none, or the text changed).
 */
function needsRescreen(paths, jobs, job, filterId) {
  const prev = job.screen && job.screen[filterId];
  if (!hasVerdict(prev)) return true;
  const { hash } = scannedInputFor(paths, jobs, job);
  return (prev.hash === undefined ? null : prev.hash) !== hash;
}

/** True when some evidence quote is found in scannedText, or in job[field] if the item names a field. */
function hasVerifiableQuote(job, scannedText, evidence) {
  return (evidence || []).some(e => e && typeof e.quote === 'string' && e.quote !== '' &&
    (e.field ? String(job[e.field] || '').includes(e.quote) : String(scannedText).includes(e.quote)));
}

/**
 * Downgrade a `flagged` verdict to `unverified` (with a note naming the filter)
 * when it has no evidence or no quote that checks out. Other verdicts pass through.
 */
function verifyVerdict(filterId, job, scannedText, verdict) {
  if (verdict.verdict === 'flagged' && !hasVerifiableQuote(job, scannedText, verdict.evidence)) {
    return { verdict: 'unverified', evidence: [], note: `filter ${filterId} returned a flagged verdict without a verifiable quote` };
  }
  return verdict;
}

/**
 * May --skip act on this stored verdict? Only when it was made on card text
 * (hash null) or on feed text. A flag on saved page text (pw-read, manual) is
 * for a person to check, so --skip never acts on it.
 */
function autoSkippable(job, entry) {
  if (!entry || entry.hash == null) return true;
  const meta = job.postingText || {};
  return meta.source === 'feed' && meta.hash === entry.hash;
}

// `new` jobs (one per jobId) flagged by any of `filterIds` on input that is (or isn't) autoSkippable.
function flaggedNew(targets, filterIds, skippable) {
  const picks = [];
  const seen = new Set();
  for (const job of targets) {
    if (seen.has(job.jobId) || S.statusOf(job) !== 'new') continue;
    const filterId = filterIds.find(id => job.screen && job.screen[id] && job.screen[id].verdict === 'flagged' &&
      autoSkippable(job, job.screen[id]) === skippable);
    if (!filterId) continue;
    seen.add(job.jobId);
    const ev = job.screen[filterId].evidence || [];
    picks.push({ jobId: job.jobId, filterId, quote: ev[0] && ev[0].quote ? ev[0].quote : '(no quote)' });
  }
  return picks;
}

/**
 * Jobs (one per jobId) with status `new` that any of `filterIds` flagged on card
 * or feed text, with the first flagging filter and its first quote, for the skip note.
 * Returns [{ jobId, filterId, quote }] in the order of `targets`.
 */
function selectSkips(targets, filterIds) {
  return flaggedNew(targets, filterIds, true);
}

/**
 * Jobs with status `new` flagged only on saved page text: --skip leaves them
 * `new` for a person to check the quote. Same shape as selectSkips.
 */
function selectHeld(targets, filterIds) {
  const skips = new Set(selectSkips(targets, filterIds).map(p => p.jobId));
  return flaggedNew(targets, filterIds, false).filter(p => !skips.has(p.jobId));
}

/**
 * Skip mode. Picks `new` jobs among `targets` that any filter flagged on card or
 * feed text (selectSkips; a flag on saved page text is never picked). With
 * `skip` true, marks each skipped once via setStatus (the only status path) with
 * a note naming the filter and its first quote. Without it, changes nothing.
 * `filters` may be filter objects or ids. Returns [{ jobId, filterId, quote, note }].
 */
function applySkips(paths, jobs, targets, filters, { skip = false } = {}) {
  const filterIds = filters.map(f => (typeof f === 'string' ? f : f.id));
  const picks = selectSkips(targets, filterIds).map(p => ({ ...p, note: `filter ${p.filterId}: ${p.quote}` }));
  if (skip) for (const p of picks) S.setStatus(paths, jobs, p.jobId, 'skipped', { note: p.note });
  return picks;
}

/**
 * Screen one job with every filter and store job.screen[filterId] on every record
 * sharing its jobId: { verdict, evidence, hash, note? }. Does not save jobs.json.
 * `optionsFor(filterId)` supplies that filter's own options; filters get nothing else.
 */
function screenJob(paths, jobs, job, filters, optionsFor) {
  const input = scannedInputFor(paths, jobs, job);
  const stored = {};
  for (const f of filters) {
    const raw = f.classify({
      job, scannedText: input.scannedText, cardOnly: input.cardOnly, truncated: input.truncated,
      options: (optionsFor && optionsFor(f.id)) || {},
    });
    const v = verifyVerdict(f.id, job, input.scannedText, Filters.toVerdict(f, raw));
    stored[f.id] = { ...v, hash: input.hash };
  }
  for (const j of jobs) if (j.jobId === job.jobId) j.screen = { ...(j.screen || {}), ...stored };
  return stored;
}

/** optionsFor(filterId) for screenJob: that filter's profile.search.filterOptions entry, or {}. */
function filterOptionsFor(profile) {
  return id => (((profile || {}).search || {}).filterOptions || {})[id] || {};
}

/** Jobs to screen: explicit ids, else all open jobs (--all), else `new` jobs needing a rescreen. */
function selectTargets(paths, jobs, filters, { all = false, ids = [] } = {}) {
  return S.uniqueJobs(jobs).filter(j => {
    if (ids.length) return ids.includes(j.jobId);
    if (S.CLOSED.has(S.statusOf(j))) return false;
    if (all) return true;
    return S.statusOf(j) === 'new' && filters.some(f => needsRescreen(paths, jobs, j, f.id));
  });
}

/**
 * Per-filter summary for screen_jobs.js: the verdict counts over `jobs`, then the
 * filter's hint for each verdict that occurred. -> array of lines.
 */
function verdictSummary(filter, jobs) {
  const counts = { flagged: 0, unverified: 0, clear: 0 };
  for (const job of jobs) {
    const v = job.screen && job.screen[filter.id];
    if (v && counts[v.verdict] !== undefined) counts[v.verdict]++;
  }
  const lines = [`  ${counts.flagged} flagged, ${counts.unverified} unverified, ${counts.clear} clear.`];
  const hints = filter.hints || {};
  for (const k of ['flagged', 'unverified']) {
    if (counts[k] && hints[k]) lines.push(`  ${k === 'flagged' ? 'Flagged' : 'Unverified'}: ${hints[k]}`);
  }
  return lines;
}

module.exports = { verdictSummary, screenJob, filterOptionsFor, selectTargets, cardTextFor, scannedInputFor, hasVerdict, needsRescreen, hasVerifiableQuote, verifyVerdict, autoSkippable, selectSkips, selectHeld, applySkips };
