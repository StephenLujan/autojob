/**
 * TEMPLATE for a screening filter. Copy to scripts/filters/<id>.js. Files
 * starting with "_" are ignored. Applicants opt in with
 * profile.search.filters = ['<id>'], and scripts/screen_jobs.js runs it over
 * the jobs in jobs.json. Sessions read only screen_jobs.js output, which
 * prints each filter's `hints` with its verdict counts, so put what to do with
 * a verdict in `hints`. Document the rules, evidence and maintenance in
 * .kiro/steering/filter-<id>.md (inclusion: manual, for maintainers).
 *
 * A filter returns a VERDICT, not a bucket. A filter module that declares
 * `buckets`, or whose classify() returns the old { bucket, signals } shape,
 * is REJECTED with an error naming the filter. There is no compatibility
 * adapter.
 *
 * Input: classify({ job, scannedText, cardOnly, truncated, options })
 *   job         the jobs.json record (read-only; use it for evidence `field`s).
 *   scannedText the job title + the full saved posting text. When no posting
 *               text is saved yet (cardOnly = true) it is only the card text:
 *               title | company | location | cardText.
 *   cardOnly    true when scannedText is card text only (no posting body).
 *   truncated   true when the saved posting text hit the size cap, so the
 *               end of the posting was not scanned.
 *   options     this filter's OWN block, profile.search.filterOptions[<id>],
 *               or {} when the applicant has none. A filter gets nothing else
 *               from the profile and must not load the profile itself.
 *
 * Output (a Verdict): { verdict: 'clear' | 'flagged' | 'unverified', evidence: [...] }
 *   clear       the text was fully scanned and no rule matched. Only return it
 *               when cardOnly and truncated are both false.
 *   flagged     a rule matched. REQUIRES at least one evidence item whose
 *               `quote` is an EXACT substring of scannedText (or, for an item
 *               with a `field`, of job[field]). screen_jobs.js stores a
 *               flagged verdict with no verifiable quote as `unverified`.
 *   unverified  nothing was found but the scan was incomplete (cardOnly or
 *               truncated), or a softer signal needs a human look.
 *
 * Evidence item: { quote, rule, field? }
 *   quote  exact text that triggered the rule (copy the regex match, never
 *          paraphrase it).
 *   rule   short id of the rule that matched.
 *   field  optional: 'company' | 'location' | 'source'. When set, `quote` is
 *          checked against job[field] instead of scannedText. Use it for
 *          evidence that comes from the job record, not the posting.
 *
 * Only a `flagged` verdict can cause a job to be skipped (screen_jobs.js
 * --skip); `unverified` never does.
 */
module.exports = {
  id: 'example',
  name: 'Example filter',
  description: 'One line: what it screens for.',
  // One sentence each: what a session does with a flagged or an unverified job.
  // screen_jobs.js prints them once per filter, next to the counts.
  hints: {
    flagged: 'What the flag means and what to check before dropping the job.',
    unverified: 'What to read in the posting, and how to decide keep or skip.',
  },

  // NO `buckets` table: declaring one makes the registry reject this filter.

  classify: ({ job, scannedText, cardOnly, truncated, options }) => {
    // Example of an option: extra phrases from profile.search.filterOptions.example.
    const extra = Array.isArray(options && options.extraPhrases) ? options.extraPhrases : [];
    const pattern = new RegExp(['disqualifier', ...extra].join('|'), 'i');

    const m = pattern.exec(scannedText);
    if (m) return { verdict: 'flagged', evidence: [{ quote: m[0], rule: 'disqualifier' }] };

    // Evidence from the job record rather than the posting text:
    // if (/example corp/i.test(job.company || '')) {
    //   return { verdict: 'unverified', evidence: [{ quote: job.company, rule: 'company', field: 'company' }] };
    // }

    // Nothing matched: only "clear" when the whole posting was scanned.
    return { verdict: cardOnly || truncated ? 'unverified' : 'clear', evidence: [] };
  },
};
