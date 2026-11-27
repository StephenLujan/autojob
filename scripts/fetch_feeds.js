#!/usr/bin/env node
/**
 * fetch_feeds.js — browser-free discovery from public Greenhouse / Lever / Ashby
 * job feeds for the employers in profile.search.employers.
 *
 *   node scripts/fetch_feeds.js [--applicant <id>]
 *
 * No Chrome, CDP or playwright is used. The work is done by the exported
 * runFeeds(ctx, opts); getContext() and the CLI run only under
 * `require.main === module`.
 */
const A = require('./lib/applicant');
const Boards = require('./lib/boards');
const S = require('./lib/jobstore');
const PostingText = require('./lib/postingtext');
const Guards = require('./lib/guards');
const { extractStreetAddress } = require('./lib/address');

const FETCH_TIMEOUT_MS = 20000;

const out = obj => process.stdout.write(JSON.stringify(obj, null, 2) + '\n');

const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordsOf = s => String(s || '').match(/\S+/g) || [];
// Whole-word, case-insensitive. Lookarounds (not \b) so words that start or end
// with punctuation (e.g. "C++") still match.
const hasWord = (text, word) =>
  new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(word)}(?![\\p{L}\\p{N}_])`, 'iu').test(String(text || ''));

/** A Catalogue_Reference takes the catalogue entry's fields; the reference's own location/allInMarket win. */
function resolveEmployer(entry, catalogue) {
  if (!entry || entry.ref === undefined) return entry;
  const base = (catalogue || []).find(c => String(c.name).toLowerCase() === String(entry.ref).toLowerCase());
  if (!base) return entry;
  return {
    type: base.type,
    slug: base.slug,
    company: base.company,
    location: entry.location !== undefined ? entry.location : base.location,
    allInMarket: entry.allInMarket !== undefined ? entry.allInMarket : base.allInMarket,
  };
}

/** True when every word of at least one configured title appears as a whole word in cardTitle. */
function titleMatches(cardTitle, titles) {
  return (titles || []).some(t => {
    const ws = wordsOf(t);
    return ws.length > 0 && ws.every(w => hasWord(cardTitle, w));
  });
}

/** 'remote' | 'hybrid' | 'onsite' from the structured field, else the hint, else null (unknown). */
function workplaceOfCard(card) {
  return (card && (card.workplace || card.workplaceHint)) || null;
}

/** The city segment: text before the first comma. */
function cityOf(loc) {
  return String(loc || '').split(',')[0].trim();
}

function locationMatches(card, employer, locations) {
  if (employer && employer.allInMarket) return true;
  const text = (card && card.location) || '';
  return (locations || []).some(loc => {
    const ws = wordsOf(cityOf(loc));
    return ws.length > 0 && ws.every(w => hasWord(text, w));
  });
}

function marketMatch(card, employer, search) {
  search = search || {};
  if (!titleMatches(card.title, search.titles)) return false;
  const accepted = Array.isArray(search.workplace) && search.workplace.length
    ? search.workplace : ['remote', 'hybrid', 'onsite'];
  const wp = workplaceOfCard(card);
  if (wp && !accepted.includes(wp)) return false;
  if (wp === 'remote' && accepted.includes('remote')) return true;
  return locationMatches(card, employer, search.locations);
}

/** Rewrites "search.employers[0]" (from validating one entry alone) to the entry's real index. */
const reindex = (msg, i) => msg.replace(/^search\.employers\[0\]/, `search.employers[${i}]`);

/**
 * Validation step of runFeeds. Returns { error } to abort the run before any request or write,
 * or { search, catalogue, problems, entries } where entries[i] is { index, raw, employer|null, problems }.
 * An entry with problems (invalid, or a repeat of an earlier type+slug) has employer null and is skipped.
 */
function validateRun(ctx, opts) {
  const search = (ctx.profile && ctx.profile.search) || {};
  if (!Array.isArray(search.employers) || !search.employers.length) {
    return { error: 'profile.search.employers is empty. Add at least one employer to search (see applicants/_template/profile.js).' };
  }
  if (!Array.isArray(search.titles) || !search.titles.length) {
    return { error: 'profile.search.titles is empty. Add at least one title before fetching feeds.' };
  }
  let catalogue;
  if (opts.catalogue !== undefined) catalogue = opts.catalogue;
  else {
    try { catalogue = A.loadEmployerCatalogue(); } catch (e) { return { error: e.message }; }
  }

  const problems = [...A.validateEmployers(ctx.profile, catalogue)];
  const seen = new Map(); // "type:slug" lowercased -> first index
  const entries = search.employers.map((raw, i) => {
    const own = A.validateEmployers({ search: { employers: [raw] } }, catalogue).map(p => reindex(p, i));
    if (own.length) return { index: i, raw, employer: null, problems: own };
    const employer = resolveEmployer(raw, catalogue);
    const key = `${employer.type}:${employer.slug}`.toLowerCase();
    if (seen.has(key)) {
      const dup = `search.employers[${i}] duplicates type+slug "${employer.type}:${employer.slug}" already listed at search.employers[${seen.get(key)}]`;
      problems.push(dup);
      return { index: i, raw, employer: null, problems: [dup] };
    }
    seen.set(key, i);
    return { index: i, raw, employer, problems: [] };
  });
  problems.forEach(p => console.error(p));
  return { search, catalogue, problems, entries };
}

/**
 * Performs one fetch run for ctx. opts.fetchImpl goes to every board's fetch(); opts.catalogue,
 * when given, replaces the catalogue file load; opts.now (ms) replaces the clock for the
 * Retry-After pause. Never calls getContext(). A feed type that answered 429 is paused for its
 * Retry-After (else 15 min) across runs: its employers are reported 'skipped-blocked' with `until`.
 */
async function runFeeds(ctx, opts = {}) {
  const v = validateRun(ctx, opts);
  if (v.error) return { ok: false, error: v.error };

  const rateLimited = new Set(); // feed board types no longer called this run
  const results = [];
  let hadError = false;

  for (const entry of v.entries) {
    if (!entry.employer) { results.push({ entry: entry.raw, skipped: 'invalid', problems: entry.problems }); continue; }
    const employer = entry.employer;
    const id = { type: employer.type, slug: employer.slug, company: employer.company };
    if (rateLimited.has(employer.type)) { results.push({ ...id, status: 'skipped-after-rate-limit' }); continue; }

    const board = Boards.get(employer.type);
    // A 429 in an earlier run paused this feed type until its Retry-After (lib/guards.js): no request.
    const guard = { paths: ctx.paths, board, id: ctx.id, now: opts.now };
    const paused = Guards.blocked(guard);
    if (paused) { results.push({ ...id, status: 'skipped-blocked', until: paused.until }); continue; }
    let cards;
    try {
      cards = await board.fetch({ slug: employer.slug, company: employer.company, timeoutMs: FETCH_TIMEOUT_MS, fetchImpl: opts.fetchImpl });
    } catch (e) {
      hadError = true;
      if (e && e.code === 'rate-limited') { rateLimited.add(employer.type); Guards.recordRateLimit(guard, e.retryAfter); }
      // Only these fields are recorded: never headers or env values. Nothing is written for this employer.
      results.push({ ...id, error: { code: e && e.code, message: e && e.message, status: e && e.status, retryAfter: e && e.retryAfter } });
      continue;
    }

    if (employer.location) for (const c of cards) c.location = employer.location;
    const fetched = cards.length;
    const warnings = [];
    if (fetched === 0) {
      warnings.push({ kind: 'empty-feed', type: employer.type, slug: employer.slug,
        message: `${employer.type} board "${employer.slug}" returned zero postings; the employer may have no openings, or the slug may be wrong.` });
    }
    const matched = cards.filter(c => marketMatch(c, employer, v.search));

    // Task 6.4 hook: strip description, S.addJobs, address from description, PostingText.save,
    // possibleDuplicates / noDescription. It should return { added, alreadyTracked, ...extras }.
    const stored = storeEmployerCards(ctx, board, employer, matched);

    results.push({
      ...id,
      counts: { fetched, matched: matched.length, added: stored.added, alreadyTracked: stored.alreadyTracked },
      ...(warnings.length ? { warnings } : {}),
      ...stored.extras,
    });
  }

  const totals = results.reduce((t, r) => {
    if (!r.counts) return t;
    for (const k of Object.keys(t)) t[k] += r.counts[k];
    return t;
  }, { fetched: 0, matched: 0, added: 0, alreadyTracked: 0 });

  const gather = k => results.flatMap(r => r[k] || []);
  const top = {};
  for (const k of ['noDescription', 'possibleDuplicates', 'textErrors']) { const g = gather(k); if (g.length) top[k] = g; }

  return { ok: !hadError, applicant: ctx.id, problems: v.problems, employers: results, totals, ...top, next: 'node scripts/screen_jobs.js' };
}

/**
 * Stores the matched cards of one employer. Descriptions never reach jobs.json: they are taken off
 * the cards first, used for the street address, and saved as posting text (source 'feed').
 * Returns { added, alreadyTracked, extras: { noDescription?, possibleDuplicates?, textErrors? } }.
 */
function storeEmployerCards(ctx, board, employer, matched) {
  const descriptions = new Map();
  const cards = matched.map(c => {
    const { description, ...rest } = c;
    descriptions.set(String(c.nativeId), typeof description === 'string' ? description : '');
    return rest;
  });

  const foundVia = `feed:${employer.type}:${employer.slug}`;
  const { added } = S.addJobs(ctx.paths, board, cards, { foundVia });
  const extras = {};
  if (!added.length) return { added: 0, alreadyTracked: cards.length, extras };

  const jobs = S.loadJobs(ctx.paths);
  const newIds = new Set(added.map(r => r.jobId));
  const fresh = jobs.filter(j => newIds.has(j.jobId));
  for (const job of fresh) {
    const description = descriptions.get(String(job.nativeId)) || '';
    const cityHint = String(job.location || '').split(',')[0].trim();
    const addr = description ? extractStreetAddress(description, cityHint) : null;
    if (addr) {
      job.resolvedAddress = addr;
      job.addressResolved = true;
      job.addressSource = 'feed-description';
    } else {
      job.addressResolved = false;
    }
  }
  S.saveJobs(ctx.paths, jobs);

  const noDescription = [];
  const textErrors = [];
  for (const job of fresh) {
    const description = descriptions.get(String(job.nativeId)) || '';
    if (!description.trim()) { noDescription.push(job.jobId); continue; }
    try {
      PostingText.save(ctx.paths, jobs, job.jobId, description, 'feed');
    } catch (e) {
      textErrors.push({ jobId: job.jobId, message: e.message });
    }
  }
  if (noDescription.length) extras.noDescription = noDescription;
  if (textErrors.length) extras.textErrors = textErrors;

  const possibleDuplicates = fresh.filter(j => j.possibleDuplicateOf).map(j => ({
    jobId: j.jobId, pair: j.possibleDuplicateOf, title: j.title, company: j.company, location: j.location,
  }));
  if (possibleDuplicates.length) extras.possibleDuplicates = possibleDuplicates;

  return { added: added.length, alreadyTracked: cards.length - added.length, extras };
}

module.exports = {
  FETCH_TIMEOUT_MS, runFeeds, marketMatch, titleMatches, locationMatches,
  resolveEmployer, workplaceOfCard, cityOf,
};

if (require.main === module) {
  (async () => {
    const { getContext } = require('./lib/context');
    const ctx = getContext();
    require('./lib/locks').exitIfBusy(() => S.holdJobsLock(ctx.paths));
    const result = await runFeeds(ctx);
    out(result);
    process.exit(result.ok ? 0 : 1);
  })().catch(e => { console.error(e.message); process.exit(1); });
}
