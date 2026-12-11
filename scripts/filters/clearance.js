/**
 * Security-clearance screening filter (port of the MWEJobs triage.py).
 * For applicants WITHOUT an active clearance who are searching around the
 * DC–Baltimore defense corridor, where most software listings need one.
 * Maintainer doc: .kiro/steering/filter-clearance.md (the clearance ladder is in job-search.md step 6)
 *
 * Returns a Verdict { verdict: 'clear'|'flagged'|'unverified', evidence }.
 * No longer a pre-filter: on full posting text, 'clear' means no clearance
 * language was found; on card-only or truncated input, no match is 'unverified'.
 * 'flagged' quotes are exact substrings of the scanned text.
 */

// NOTE: the bare word "clearance" is deliberately NOT a standalone trigger: it also
// appears in finance ("trade clearance", "Clearance and Collateral Management") and
// logistics. Require it to co-occur with a security context, or match specific phrases.

// Unambiguous security-clearance phrases (strong signal anywhere in title or body).
const CLEAR_STRONG = new RegExp(
  'TS/SCI|top secret|\\bsecret\\b|\\bpolygraph\\b|\\bpoly\\b|w/\\s*poly|with poly|' +
  'security clearance|active clearance|clearance required|requires? (?:a )?clearance|' +
  'must (?:have|possess|hold|maintain|be able to obtain).{0,40}clearance|' +
  'current(?:ly)?.{0,20}clearance|\\bcleared\\b|public trust|\\bDoD\\b (?:secret|clearance)|' +
  '\\bTS\\b|\\bSCI\\b|interim secret|full[- ]scope poly|counterintelligence poly|\\bCI poly\\b', 'i');

// "Clearance" in a SECURITY context, so "government clearance" counts but a bare
// "trade clearance" (finance) does not.
const CLEAR_CONTEXT = new RegExp(
  '(?:security|government|federal|DoD|DoE|agency|facility|personnel|eligib\\w+|obtain|' +
  'maintain|active|interim|secret|clearable)\\W{0,20}clearance|' +
  'clearance\\W{0,20}(?:required|eligib\\w+|level|holder|active|secret|verification|investigation)', 'i');

// "Able to obtain" / sponsor-a-clearance language (eligible, low odds, not day one).
const OBTAIN_PAT = new RegExp(
  'able to obtain|must obtain and maintain|obtain a .{0,20}clearance|' +
  'willing(?:ness)? to (?:obtain|undergo).{0,20}(?:clearance|investigation)|' +
  'eligible to obtain|ability to obtain a? ?(?:security )?clearance', 'i');

// Active / day-one required: the hard skip.
const ACTIVE_PAT = new RegExp(
  'active.{0,20}(?:secret|clearance|ts/sci|poly)|current.{0,20}(?:secret|clearance|ts/sci|poly)|' +
  'required to start|day one|day-one|upon hire|at time of hire|at the time of hire|' +
  'existing clearance|must currently (?:hold|possess)|' +
  'clearance is required|requires? an active|' +
  'ts/sci(?:\\W{0,20}(?:with|w/)\\s*poly)?|top secret.{0,20}(?:with|w/)\\s*poly|' +
  '\\bTS/SCI\\b|clearance required: ', 'i');

// Phrases that LOOK like "clearance" but are not security clearance.
const NON_SECURITY_CLEAR = new RegExp(
  'clearance and collateral|trade clearance|customs clearance|clearance center|' +
  'clearance sale|price clearance|inventory clearance|security\\s+clearance\\s+rack', 'gi');

// Title-level clearance cues (titles are terse).
const TITLE_CLEAR = new RegExp(
  'TS/SCI|top secret|\\bsecret\\b|w/\\s*poly|with poly|\\bpolygraph\\b|\\bpoly\\b|\\bts\\b|' +
  '\\bcleared\\b|clearance|public trust|\\bTS/?SCI\\b', 'i');

// Defense / cleared-work corridor around Fort Meade, NSA and BWI.
const CORRIDOR = new RegExp(
  'annapolis junction|fort (george g )?meade|ft\\.? meade|hanover, ?md|laurel, ?md|jessup|' +
  'linthicum|elkridge|columbia, ?md|fort belvoir|ft\\.? belvoir|quantico|aberdeen proving|' +
  'ridgecrest|chantilly, ?va|herndon, ?va', 'i');

/** Blank NON_SECURITY_CLEAR phrases with same-length spaces so match offsets still index the original text. */
function mask(text) {
  return text.replace(NON_SECURITY_CLEAR, m => ' '.repeat(m.length));
}

/** First match of re in masked text, returned as the exact slice of the original text, or null. */
function quoteOf(re, masked, original) {
  const m = re.exec(masked);
  return m ? original.slice(m.index, m.index + m[0].length) : null;
}

module.exports = {
  id: 'clearance',
  name: 'Security clearance',
  description: 'Flags postings that need an active security clearance, for applicants without one.',
  // What a session does with each verdict (printed by screen_jobs.js; maintainers: filter-clearance.md).
  hints: {
    flagged: 'Active or day-one clearance required (see the quote). --skip drops it only when it was flagged on card or feed text; a flag on saved page text stays new: check the quote, since regexes can misread a posting, and skip the job only if the quote holds: jobs.js set <jobId> skipped --note "clearance: <quote>".',
    unverified: 'Clearance wording that is not clearly day-one, a ClearanceJobs source, a defense-corridor location or card-only text: read the posting\'s clearance line (the ladder in job-search.md step 6) and record it with jobs.js annotate <jobId> --clearance none|must-obtain|active-required.',
  },

  classify: ({ job, scannedText, cardOnly, truncated }) => {
    const text = String(scannedText || '');
    const masked = mask(text);
    const title = String(job.title || '');
    const maskedTitle = title && text.startsWith(title) ? masked.slice(0, title.length) : '';
    const ev = (quote, rule, field) => (field ? { quote, rule, field } : { quote, rule });

    const active = quoteOf(ACTIVE_PAT, masked, text);
    if (active) return { verdict: 'flagged', evidence: [ev(active, 'active-or-day-one-clearance')] };

    const obtain = quoteOf(OBTAIN_PAT, masked, text);
    if (obtain) return { verdict: 'unverified', evidence: [ev(obtain, 'able-to-obtain-clearance')] };

    const sig = quoteOf(CLEAR_STRONG, masked, text) || quoteOf(CLEAR_CONTEXT, masked, text) ||
      (maskedTitle ? quoteOf(TITLE_CLEAR, maskedTitle, text.slice(0, title.length)) : null);
    if (sig) return { verdict: 'unverified', evidence: [ev(sig, 'clearance-language')] };

    const cjText = quoteOf(/clearancejobs/i, masked, text);
    if (cjText) return { verdict: 'unverified', evidence: [ev(cjText, 'corridor-or-cj-source')] };
    const srcField = [['source', job.source], ['source', job.sourceSite]].find(([, v]) => /clearancejobs/i.test(String(v || '')));
    if (srcField && srcField[1] === job.source) {
      return { verdict: 'unverified', evidence: [ev(String(job.source), 'corridor-or-cj-source', 'source')] };
    }
    if (srcField) return { verdict: 'unverified', evidence: [ev(String(job.sourceSite), 'corridor-or-cj-source')] };
    const loc = String(job.location || '');
    if (loc && CORRIDOR.test(loc)) {
      return { verdict: 'unverified', evidence: [ev(loc, 'corridor-or-cj-source', 'location')] };
    }

    return { verdict: cardOnly || truncated ? 'unverified' : 'clear', evidence: [] };
  },
};
