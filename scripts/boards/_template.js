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
  // Boards whose results can't be opened by URL (session guards, POST-only search)
  // set searchFormUrl instead, and their board doc explains how to fill the form.
  // searchFormUrl: 'https://www.example.com/search',
  searchUrl: ({ query, location, radiusMiles }) =>
    `https://www.example.com/jobs?q=${encodeURIComponent(query)}&where=${encodeURIComponent(location)}&miles=${radiusMiles || 25}&sort=date`,

  // Canonical, stable URL for one job given its board-native id.
  jobUrl: nativeId => `https://www.example.com/job/${encodeURIComponent(nativeId)}`,

  // Optional NODE: the inverse of jobUrl. Given a job-page URL, return its
  // board-native id, or null when the URL isn't a job page. `pw.js read` uses it
  // to auto-save posting text; boards without it simply skip auto-save.
  // nativeIdFromUrl: url => (String(url).match(/\/job\/([^/?#]+)/) || [])[1] || null,

  // CSS for the "next page" control on results (used by `pw.js nextPage`).
  nextPageSelector: 'a[aria-label="Next"]',
  // Optional: selectors every click action refuses as a final Submit (so the agent
  // uses `pw.js submit <jobId>` after the review step), e.g. ['button[type="submit"].apply'].
  // submitSelectors: [],
  // Optional: how `pw.js submit` recognises a successful submission, besides the
  // generic "thank you for applying" text. successText is a RegExp tested against
  // the page body; successUrl is a RegExp tested against the URL after the click.
  // successText: /application (?:submitted|received)/i,
  // successUrl: /\/confirmation\b/i,

  // Body-text patterns: an anti-bot wall, and an expired/closed listing.
  blockedText: /verify you are human|unusual traffic/i,
  expiredText: /no longer accepting applications|this job has expired/i,

  // [min, max] ms between page loads on this board, enforced across separate
  // calls (pw.js goto/search/nextPage/session, resolve_addresses, verify_shortlist;
  // see scripts/lib/guards.js). Raise it if the board starts showing anti-bot walls.
  pageDelayMs: [4000, 8000],
  settleMs: 2000,                      // wait after navigation before reading

  // Optional guards (defaults in scripts/lib/boards.js):
  // After blockedText matches, no page loads here for wallCooldownMs (15 min),
  // doubling with each further wall that day up to wallCooldownMaxMs (4 h).
  // wallCooldownMs: 900000,
  // wallCooldownMaxMs: 14400000,
  // After this many walls in a local day, batch scripts (resolve_addresses.js,
  // verify_shortlist.js) load no more pages here until midnight. null = no limit.
  // batchStopAfterWalls: null,
  // Page loads per applicant per day (resets at local midnight); the applicant's
  // policies.dailyPageBudget.<id> overrides it.
  // dailyPageBudget: 150,
  // Page text after a failed sign-in. A match blocks fillSecret on this board
  // for 24 h, or until the applicant's .env changes.
  // loginFailedText: /incorrect (?:user ?name|password)/i,

  // The board's terms of use, filled in by a PERSON who read them (adding-a-job-board.md
  // step 1), never by an agent: the URL, the date they read it, and in a few words
  // what automated use the terms permit. Until `reviewed` is set, applicant.js show
  // and start.js list this board under notes.
  terms: { url: null, reviewed: null, permitted: null },
  // IN-PAGE: read result cards on the current results page.
  // Return [{ nativeId, title, company, location, salary, url }]; nativeId is required.
  // Optional extra fields are stored on the job as-is, e.g.:
  //   cardText (the card's whole text, used by screening filters), workplaceHint
  //   ('remote' | 'hybrid' | 'onsite', from the card only), source, postedAge, matchScore.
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

  // Optional: where to sign in, when that isn't accountUrl.
  // loginUrl: 'https://www.example.com/login',

  // Optional IN-PAGE: after visiting accountUrl, return true/false (or null if
  // unsure) for "signed in". Use it when the URL alone can't tell.
  // signedIn: () => !!document.querySelector('a[href*="logout"]'),
  // Optional: true when the signed-in account page shows the applicant's name or
  // email. `pw.js session` then reports identity { nameFound, emailFound }, and
  // start.js stops (wrong-person) when neither is found.
  // showsIdentity: false,
  // Optional IN-PAGE, but write one: on the signed-in account page, check the
  // elements this module relies on and return { ok, missing: [selectors] }. Keep it
  // self-contained (no outside variables). `pw.js session` reports it as `layout`;
  // start.js stops with 'layout-changed' (exit 4) when ok is false, so an agent
  // never improvises selectors. Pick stable ids/data-testids from a captured fixture.
  // healthCheck: () => {
  //   const need = ['#search-button', 'nav[aria-label="Account"]'];
  //   const missing = need.filter(sel => !document.querySelector(sel));
  //   return { ok: missing.length === 0, missing };
  // },
  // Optional but recommended: page text of a search with no matching jobs. When
  // extractJobs finds no cards, no wall and no noResultsText match, it stops with
  // 'layout-changed' (exit 4): the card selectors no longer match the page.
  // noResultsText: /no jobs match your search/i,

  // Optional: named actions, run with `pw.js boardAction <id> <name> [args...]`.
  // In-page code (run) for board-specific page tricks that would otherwise need
  // arbitrary JavaScript, or a fixed sequence as data (steps; step types and
  // fields in scripts/lib/boardsteps.js). Steps run once each and stop at the
  // first failure; the registry rejects an invalid step list.
  // actions: {
  //   example: { description: 'what it does', waitForNavigation: true, run: arg => { /* DOM code */ return 'ok'; } },
  //   signIn: { description: 'sign in', steps: [
  //     { type: 'goto', to: 'loginUrl' },
  //     { type: 'fillSecret', label: '^Email', env: 'EXAMPLE_USERNAME' },
  //     { type: 'fillSecret', label: '^Password', env: 'EXAMPLE_PASSWORD' },
  //     { type: 'click', css: '#login' }, { type: 'wait', ms: 3000 },
  //     { type: 'failText', field: 'loginFailedText', stop: 'login-failed' },
  //     { type: 'inPage', fn: 'signedIn', expect: true },
  //   ] },
  // },
  // Optional: a steps action with args ['title', 'location'] that
  // `pw.js search <id> "<title>" "<location>"` runs (form-based boards).
  // searchAction: 'search',

  // Optional: follow-ups every job from this board needs after it is applied to.
  // jobs.js adds them as pending when the job is marked applied, and `jobs.js next`
  // serves them before any new application. The board doc explains each one.
  // A follow-up that saves a form through the submit gate (screenshot + approval)
  // gives a `saveSelector`, used by `pw.js submit <jobId> --followup <id>`.
  // afterApply: [{ id: 'record-on-board', label: 'Record the application on Example (board doc: After applying)', saveSelector: '#save' }],
};
