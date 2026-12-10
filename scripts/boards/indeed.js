/**
 * Indeed board module. Interface: scripts/boards/_template.js.
 * Steering: .kiro/steering/board-indeed.md
 */
module.exports = {
  id: 'indeed',
  name: 'Indeed',
  hosts: ['indeed.com'],
  // Filled in by a person who read the terms (adding-a-job-board.md step 1); not reviewed yet.
  terms: { url: null, reviewed: null, permitted: null },

  accountUrl: 'https://myjobs.indeed.com/',
  signedOutUrl: /secure\.indeed\.com\/(auth|account)/i,
  // The account page (myjobs.indeed.com) shows neither name nor email (2026-11-26 fixture);
  // start.js relies on its Chrome window check instead.
  showsIdentity: false,

  searchUrl: ({ query, location, radiusMiles }) =>
    `https://www.indeed.com/jobs?q=${encodeURIComponent(query)}&l=${encodeURIComponent(location)}&radius=${radiusMiles || 25}&sort=date`,
  jobUrl: jk => `https://www.indeed.com/viewjob?jk=${encodeURIComponent(jk)}`,
  // NODE: board-native id (jk) from a viewjob URL, else null. Used by `pw.js read` auto-save.
  nativeIdFromUrl: url => {
    try {
      const u = new URL(url);
      if (!/(^|\.)indeed\.com$/i.test(u.hostname) || !/^\/viewjob\/?$/i.test(u.pathname)) return null;
      return u.searchParams.get('jk') || null;
    } catch { return null; }
  },
  nextPageSelector: '[data-testid="pagination-page-next"]',
  // Signed-in account page (myjobs.indeed.com, 2026-11-26 fixture): the global nav, the
  // account menu button, and the "Applied" tab of My jobs.
  healthCheck: () => {
    const need = ['#gnav-main-container', '#AccountMenu', '[role="tablist"] [data-testid="APPLIED"]'];
    const missing = need.filter(sel => !document.querySelector(sel));
    return { ok: missing.length === 0, missing };
  },
  // Wording of Indeed's empty search (synthetic fixture; not confirmed on the live site).
  noResultsText: /did not match any jobs|no jobs found|no results found/i,

  blockedText: /additional verification required|just a moment|verify you are human/i,
  expiredText: /this job has expired/i,

  // A flat ~3 s cadence tripped Cloudflare's "Just a moment..." loop; a
  // jittered 11–18 s stopped it. PAGE_DELAY_MIN_MS/MAX_MS can only slow this.
  // After a challenge, batch scripts stop loading Indeed pages for that run.
  pageDelayMs: [11000, 18000],
  settleMs: 2500,
  dailyPageBudget: 150,        // page loads per day (policies.dailyPageBudget.indeed overrides)
  batchStopAfterWalls: 2,      // after Indeed's 2nd wall of a day, batch visits stop until midnight (board-indeed.md)

  // `.job_seen_beacon` sits inside `[data-testid="slider_item"]`, so both selectors find
  // the same job (2026-11-26 fixture: 42 cards for 21 jobs). Each job is returned once.
  // The location element also holds Indeed's commute label ("25 min", then "·"), which is dropped.
  extractCards: () => {
    const cleanLocation = raw => String(raw || '')
      .replace(/^\s*\d+\s*(?:hr|hrs|hours?|min|mins|minutes)\b(?:\s*\d+\s*(?:min|mins|minutes)\b)?/i, '')
      .split(/\n|·/).map(s => s.trim())
      .filter(s => s && !/^\d+\s*(?:hr|hrs|hours?|min|mins|minutes)\b(?:\s*\d+\s*(?:min|mins|minutes)\b)?$/i.test(s))
      .join(' ').replace(/\s+/g, ' ').trim();
    const byJk = new Map();
    for (const card of document.querySelectorAll('.job_seen_beacon, [data-testid="slider_item"]')) {
      // A card in its own aria-hidden container is a hidden copy of a real card under a
      // patterned id (2026-12-10, e.g. fedcba9876543210). A hidden container holding several
      // jobs (e.g. the page behind a dialog) is not a decoy, so its cards are kept.
      const hidden = card.closest('[aria-hidden="true"]');
      if (hidden && hidden.querySelectorAll('a[data-jk], a[id^="job_"]').length <= 1) continue;
      const pick = sel => { const el = card.querySelector(sel); return (el && el.innerText || '').trim(); };
      const linkEl = card.querySelector('a[data-jk], a[id^="job_"]');
      const href = (linkEl && linkEl.href) || '';
      const jk = (linkEl && linkEl.dataset && linkEl.dataset.jk) || (href.match(/jk=([^&]+)/) || [])[1] || '';
      const location = cleanLocation(pick('[data-testid="text-location"], .companyLocation'));
      const job = {
        nativeId: jk,
        title: pick('[data-testid="jobTitle"], h2.jobTitle a, .jcs-JobTitle'),
        company: pick('[data-testid="company-name"], .companyName'),
        location,
        salary: pick('[data-testid="attribute_snippet_testid"], .salary-snippet-container'),
        // Store the stable viewjob URL, not the /rc/clk tracking link.
        url: jk ? `https://www.indeed.com/viewjob?jk=${jk}` : href,
        // Whole card text, for screening filters (scripts/filters/).
        cardText: (card.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 800),
        // From the card only; verify in the posting body before relying on it.
        workplaceHint: /hybrid/i.test(location) ? 'hybrid' : /\bremote\b/i.test(location) ? 'remote' : undefined,
      };
      if (!job.nativeId || !job.title) continue;
      const filled = j => Object.values(j).filter(v => v !== undefined && v !== '').length;
      const seen = byJk.get(jk);
      if (!seen || filled(job) > filled(seen)) byJk.set(jk, job);
    }
    return [...byJk.values()];
  },

  // How pw.js submit recognises a finished Indeed Easy Apply (smartapply).
  successUrl: /smartapply\.indeed\.com\/.*post-apply|\/post-apply\b/i,
  successText: /your application has been submitted|application submitted/i,
  applyControlSelector: '.jobsearch-IndeedApplyButton, [id^="indeedApplyButton"], .ia-IndeedApplyButton, button:has-text("Apply"), a:has-text("Apply")',

  applyType: () => {
    const ia = document.querySelector('.jobsearch-IndeedApplyButton, .ia-IndeedApplyButton, [id^="indeedApplyButton"], [class*="IndeedApplyButton"], [data-testid*="indeedApply"]');
    const texts = Array.from(document.querySelectorAll('button, a, [role="button"]'))
      .map(e => (e.innerText || e.textContent || '').trim()).filter(t => /apply/i.test(t));
    const joined = texts.join(' | ').toLowerCase();
    const companySite = /apply on company site|apply on employer|on company site|company website/.test(joined);
    const type = (ia || (/\bapply now\b/.test(joined) && !companySite)) ? 'board-apply'
      : companySite ? 'company-site'
      : texts.length ? 'unclear' : 'none';
    return { type, texts: [...new Set(texts)].slice(0, 8) };
  },
};
