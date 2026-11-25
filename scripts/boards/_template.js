/**
 * TEMPLATE for a job board module. Copy to scripts/boards/<id>.js, where <id>
 * is lowercase (e.g. "linkedin", "ziprecruiter"). Files starting with "_" are
 * ignored by the registry. Full checklist: .kiro/steering/adding-a-job-board.md
 *
 * Two kinds of functions live here:
 *   - NODE functions (searchUrl, jobUrl, addressFromText) run in the script.
 *   - IN-PAGE functions (extractCards, applyType) are sent to the browser with
 *     page.evaluate(). They must be self-contained: no imports, no variables
 *     from outside the function body, plain DOM code only.
 *
 * Required: id, name, hosts, accountUrl, searchUrl, jobUrl, extractCards.
 * Everything else is optional and falls back to the defaults in scripts/lib/boards.js.
 */
module.exports = {
  id: 'example',                       // must equal the file name without .js
  name: 'Example Jobs',
  hosts: ['example.com'],              // hostnames (and their subdomains) that belong to this board

  // A page that only works when signed in. launch_chrome.js opens it, and
  // `pw.js session <id>` visits it to check the sign-in.
  accountUrl: 'https://www.example.com/my-jobs',
  // After visiting accountUrl, a final URL matching this means "signed out".
  signedOutUrl: /example\.com\/(login|signin)/i,

  // Results page for one query. radiusMiles may be ignored if the board has none.
  searchUrl: ({ query, location, radiusMiles }) =>
    `https://www.example.com/jobs?q=${encodeURIComponent(query)}&where=${encodeURIComponent(location)}&miles=${radiusMiles || 25}&sort=date`,

  // Canonical, stable URL for one job given its board-native id.
  jobUrl: nativeId => `https://www.example.com/job/${encodeURIComponent(nativeId)}`,

  // CSS for the "next page" control on results (used by `pw.js nextPage`).
  nextPageSelector: 'a[aria-label="Next"]',

  // Body-text patterns: an anti-bot wall, and an expired/closed listing.
  blockedText: /verify you are human|unusual traffic/i,
  expiredText: /no longer accepting applications|this job has expired/i,

  // [min, max] ms between job-page loads in batch scripts (resolve_addresses,
  // verify_shortlist). Raise it if the board starts showing anti-bot walls.
  pageDelayMs: [4000, 8000],
  settleMs: 2000,                      // wait after navigation before reading

  // IN-PAGE: read result cards on the current results page.
  // Return [{ nativeId, title, company, location, salary, url }]; nativeId is required.
  extractCards: () => Array.from(document.querySelectorAll('.job-card')).map(card => {
    const a = card.querySelector('a[href*="/job/"]');
    const text = sel => ((card.querySelector(sel) || {}).innerText || '').trim();
    const nativeId = a ? (a.getAttribute('href').match(/\/job\/([^/?#]+)/) || [])[1] || '' : '';
    return { nativeId, title: text('.title'), company: text('.company'), location: text('.location'), salary: text('.pay'), url: a ? a.href : '' };
  }).filter(j => j.nativeId && j.title),

  // Optional: CSS to wait for (up to 8 s) before applyType() runs.
  applyControlSelector: 'button.apply, a.apply',

  // Optional IN-PAGE: what kind of apply this job page offers.
  // type: 'board-apply' (the board's own form) | 'company-site' | 'unclear' | 'none'
  applyType: () => {
    const texts = Array.from(document.querySelectorAll('button, a')).map(e => (e.innerText || '').trim()).filter(t => /apply/i.test(t));
    const joined = texts.join(' | ').toLowerCase();
    const type = /apply on company|company website/.test(joined) ? 'company-site'
      : /quick apply|easy apply/.test(joined) ? 'board-apply'
      : texts.length ? 'unclear' : 'none';
    return { type, texts: [...new Set(texts)].slice(0, 8) };
  },

  // Optional NODE: pull the street address out of job-page text when the
  // shared US-address regex (scripts/lib/address.js) isn't enough.
  // addressFromText: (text, cityHint) => null,
};
