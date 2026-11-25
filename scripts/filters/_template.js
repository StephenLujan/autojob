/**
 * TEMPLATE for a screening filter. Copy to scripts/filters/<id>.js. Files
 * starting with "_" are ignored. Applicants opt in with
 * profile.search.filters = ['<id>'], and scripts/screen_jobs.js runs it over
 * the jobs in jobs.json. Document how to read its buckets in
 * .kiro/steering/filter-<id>.md (load-on-demand steering).
 *
 * A filter is a PRE-FILTER over the text a board's result card gave us
 * (title, company, location, cardText). It narrows the list; the agent still
 * verifies keepers from the posting body before shortlisting.
 */
module.exports = {
  id: 'example',
  name: 'Example filter',
  description: 'One line: what it screens for.',

  // Buckets in display order, most applyable first. `skip: true` buckets are
  // set to status "skipped" when screen_jobs.js runs with --skip.
  buckets: {
    KEEP: { skip: false, meaning: 'no signal found' },
    DROP: { skip: true, meaning: 'clear disqualifier' },
  },

  // job: a jobs.json record. Return { bucket, signals: [short strings] }.
  classify: job => {
    const text = `${job.title || ''} ${job.cardText || ''}`;
    return /disqualifier/i.test(text) ? { bucket: 'DROP', signals: ['disqualifier'] } : { bucket: 'KEEP', signals: [] };
  },
};
