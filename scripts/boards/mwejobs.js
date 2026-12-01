/**
 * MWEJobs (Maryland Workforce Exchange, mwejobs.maryland.gov) board module.
 * Interface: scripts/boards/_template.js. Steering: .kiro/steering/board-mwejobs.md
 *
 * MWE is an ASP.NET "VOS" site with a session guard: deep links to search,
 * menu or results pages bounce to a time-out page and log you out. Safe to open
 * directly: the login page, the search FORM (searchFormUrl), and job detail
 * links (jobdetails.aspx?enc=...; durable across sessions, even signed out).
 * So searching is form-based, and paging is client-side JavaScript (the URL
 * doesn't change).
 *
 * Observed 2026-11-25 (results page joblistsplit.aspx):
 *   card  = div.JCard#JCard_<MWE job id> (also in onclick selectJobCard(this, <id>, ...))
 *   title = .JCardHeader2, employer = .JCardEmployer, salary = .Salary,
 *   "<occupation> - <City, ST>" = .JCardOccArea, "<source type> - <age>" = .JCardSrcPst,
 *   snippet = .JCardDescription, "View Full Details" = a[href*="jobdetails.aspx"] inside the card,
 *   "Expressed Interest" badge = .JCardApplied .badge (visibility hidden when not applied)
 */
module.exports = {
  id: 'mwejobs',
  name: 'MWEJobs',
  hosts: ['mwejobs.maryland.gov'],
  // Filled in by a person who read the terms (adding-a-job-board.md step 1); not reviewed yet.
  terms: { url: null, reviewed: null, permitted: null },

  loginUrl: 'https://mwejobs.maryland.gov/vosnet/LoginIntro2.aspx',
  accountUrl: 'https://mwejobs.maryland.gov/vosnet/jobbanks/jobsearchcriteriaquick.aspx',
  searchFormUrl: 'https://mwejobs.maryland.gov/vosnet/jobbanks/jobsearchcriteriaquick.aspx',
  signedOutUrl: /LoginIntro2\.aspx|timeout|sessionexpired/i,
  // Guests see a "Sign In" item in the top menu. (A dropped session can still
  // show "Sign Out", so that link proves nothing.)
  signedIn: () => !Array.from(document.querySelectorAll('a, button')).some(a => /^sign in$/i.test((a.innerText || '').trim())),
  // Signed-in pages show the applicant's name and email/username (2026-11-26 fixtures),
  // so `pw.js session` reports identity { nameFound, emailFound } and start.js checks it.
  showsIdentity: true,
  // `pw.js session mwejobs --here` reports this for the open page. On a job page the
  // "Track your application status" link shows that the session is live and interest is
  // registered (2026-11-30: a dropped session still showed "Sign Out" and no "Sign In", so
  // `signedIn` alone said true).
  pageState: () => ({
    jobPage: /jobdetails\.aspx/i.test(location.href),
    // Same elements and text test as the clickText step recordApplication uses.
    trackLink: Array.from(document.querySelectorAll('a, button, [role="button"]'))
      .filter(e => e.offsetParent !== null || e.getClientRects().length)
      .some(e => /track your application status/i.test((e.innerText || e.textContent || '').replace(/\s+/g, ' '))),
  }),

  searchUrl: null,
  // MWE job URLs come only from a results card ("View Full Details"): there is
  // no URL built from the id alone. The card's link is NOT durable (2026-11-30): it
  // stops working later, so extractCards stores it as job.url only as a hint; re-find
  // a job by searching its exact title and city (board-mwejobs.md).
  jobUrl: () => null,

  nextPageSelector: 'a[id^="nextPage"][id$="_cardList"]',
  // The account page is the search form; the search action needs these (both 2026-11-26 captures).
  healthCheck: () => {
    const need = ['#ctl00_Main_content_btnSearch', '#ctl00_Main_content_ddlWithin'];
    const missing = need.filter(sel => !document.querySelector(sel));
    return { ok: missing.length === 0, missing };
  },
  // Wording of an empty results page (synthetic fixture; not confirmed on the live site).
  // Not "No records found": job pages show that in an empty table.
  noResultsText: /no jobs were found|no (?:jobs|results) found|did not (?:return|match) any jobs|there are no jobs matching/i,
  blockedText: /session (?:has )?(?:timed out|expired)|your session timed out/i,
  expiredText: /no longer available|job order (?:is |has been )?closed|has been filled|this job has expired/i,
  pageDelayMs: [3000, 6000],
  settleMs: 2500,
  // blockedText above is a session time-out, and signing in again fixes it, so
  // the pause after one is a flat 2 minutes (no doubling).
  wallCooldownMs: 120000,
  wallCooldownMaxMs: 120000,
  dailyPageBudget: 300,
  // Text of the failed sign-in page (board-mwejobs.md, 2026-11-25).
  loginFailedText: /your login information is incorrect/i,

  extractCards: () => Array.from(document.querySelectorAll('.JCard[id^="JCard_"]')).map(card => {
    const txt = sel => ((card.querySelector(sel) || {}).innerText || '').replace(/\s+/g, ' ').trim();
    const occ = txt('.JCardOccArea');
    const dash = occ.lastIndexOf(' - ');
    const src = txt('.JCardSrcPst');
    const sdash = src.lastIndexOf(' - ');
    const link = card.querySelector('a[href*="jobdetails.aspx"]');
    const badge = card.querySelector('.JCardApplied .badge');
    const match = (card.innerText.match(/You match (\d+)% of the Skills Required/) || [])[1];
    return {
      nativeId: card.id.replace('JCard_', ''),
      title: txt('.JCardHeader2'),
      company: txt('.JCardEmployer'),
      location: dash > -1 ? occ.slice(dash + 3) : occ,
      occupation: dash > -1 ? occ.slice(0, dash) : '',
      salary: /not available/i.test(txt('.Salary')) ? '' : txt('.Salary'),
      url: link ? link.href : '',
      source: sdash > -1 ? src.slice(0, sdash) : src,
      postedAge: sdash > -1 ? src.slice(sdash + 3) : '',
      cardText: txt('.JCardDescription').replace(/\\n/g, ' ').slice(0, 800),
      expressedInterest: !!badge && getComputedStyle(badge).visibility !== 'hidden',
      ...(match ? { matchScore: Number(match) } : {}),
    };
  }).filter(j => j.nativeId && j.title),

  applyControlSelector: '#ctl00_Main_content_JAapplybutton',
  // MWE's Apply always hands off to the source site (employer ATS or another board).
  applyType: () => {
    const btn = document.querySelector('#ctl00_Main_content_JAapplybutton');
    const texts = Array.from(document.querySelectorAll('input[type="submit"], button, a')).map(e => (e.value || e.innerText || '').trim()).filter(t => /apply/i.test(t));
    return { type: btn ? 'company-site' : texts.length ? 'unclear' : 'none', texts: [...new Set(texts)].slice(0, 8) };
  },

  // `pw.js search mwejobs "<title>" "<location>"` runs the search action below.
  searchAction: 'search',
  // Fixed sequences as data (scripts/lib/boardsteps.js), run with
  // `pw.js boardAction mwejobs <name> [args]`. Scripted from the 2026-11-25 notes
  // (board-mwejobs.md); not yet run on the live site.
  actions: {
    signIn: {
      description: 'Sign in with MWE_USERNAME / MWE_PASSWORD from the applicant .env. One attempt: a failure blocks automatic sign-in for 24 h.',
      steps: [
        { type: 'goto', to: 'loginUrl' },
        { type: 'fillSecret', label: '^User Name', env: 'MWE_USERNAME' },
        { type: 'fillSecret', label: '^Password', env: 'MWE_PASSWORD' },
        { type: 'click', css: '#ctl00_Main_content_cmdLoginButt' },
        { type: 'wait', ms: 4000 },
        { type: 'failText', field: 'loginFailedText', stop: 'login-failed' },
        { type: 'inPage', fn: 'signedIn', expect: true, stop: 'wrong-page',
          error: 'MWEJobs still shows "Sign In" after the sign-in steps. Check the page with scan and screenshot; do not retry the sign-in.' },
      ],
    },
    search: {
      description: 'Fill and submit the Standard search form (title; location as "City, ST"; last 30 days), then show 100 cards per page.',
      args: ['title', 'location'],
      steps: [
        { type: 'goto', to: 'searchFormUrl' },
        { type: 'fill', label: '^Job Title, Company', arg: 'title' },
        { type: 'fill', label: '^City, State, County', arg: 'location' },
        { type: 'select', css: '#ctl00_Main_content_ddlWithin', option: 'Last 30 days' },
        { type: 'click', css: '#ctl00_Main_content_btnSearch' },
        { type: 'wait', ms: 6000 },
        { type: 'failText', re: 'Refine Location Search', stop: 'wrong-page',
          error: 'MWEJobs asks to refine the location.',
          hint: 'Search again with the state, e.g. "Baltimore, MD". Or click the button named exactly the city (pw.js clickExact "Baltimore, MD"), then pw.js boardAction mwejobs showAll.' },
        { type: 'expectText', where: 'title', re: 'Job Search Results', error: 'The search results page did not open. Check the page with scan and screenshot.' },
        { type: 'inPage', action: 'showAll' },
        { type: 'wait', ms: 4000 },
      ],
    },
    recordApplication: {
      description: 'Job page, signed in: open "Track your application status" and fill the record form. Never saves; Save is pw.js submit <jobId> --followup mwe-record. Needs --job <jobId>.',
      args: ['note'],
      followUp: 'mwe-record',
      timeZone: 'America/New_York',
      steps: [
        { type: 'clickText', text: 'Track your application status' },
        { type: 'wait', ms: 4000 },
        { type: 'expectUrl', re: 'applicationsx\\.aspx',
          error: '"Track your application status" did not open the record form (applicationsx.aspx). If the link is missing, interest never registered (board-mwejobs.md, After applying).' },
        { type: 'selectRadio', question: 'Did you contact', option: 'Yes', name: 'Did you contact this employer?' },
        { type: 'wait', ms: 2000 },
        { type: 'select', label: 'Initial Contact Method', option: 'Using MWE Website' },
        // Click "Today" only on a blank date: on a filled one it clears it.
        { type: 'ifEmpty', near: 'First Contacted Employer Representative',
          then: { type: 'click', css: '#ctl00_Main_content_ucOnlineApplication_lnkToday1', name: 'First Contacted Employer Representative' } },
        { type: 'fill', label: 'Notes', arg: 'note', name: 'Notes' },
      ],
      report: { appliedForJobDate: { near: 'Applied for Job' } },
      hint: 'Nothing was saved. appliedForJobDate must be the date the application was sent, in Eastern time (todayThere is today in Eastern time); ' +
        'if it is wrong, fill it as MM/DD/YYYY. Then: pw.js screenshot --review <jobId> --followup mwe-record; ' +
        'jobs.js review <jobId> --followup mwe-record (show it word for word); jobs.js approve <jobId> --followup mwe-record --note "<what the applicant said>"; ' +
        'pw.js submit <jobId> --followup mwe-record.',
    },
    showAll: {
      description: 'Results page: show 100 cards per page (fewer pages to read).',
      waitForNavigation: false,
      run: () => {
        const item = document.querySelector('a.dropdown-item[onclick*="pageLen(100)"]');
        if (!item) return 'no page-size menu on this page';
        item.click();
        return 'page size set to 100';
      },
    },
    applyHere: {
      // 2026-11-25: did nothing. Prefer: pw.js clickReal "#ctl00_Main_content_JAapplybutton" (opens a new tab).
      description: 'FALLBACK ONLY, unconfirmed (on 2026-11-25 it sent the postback and nothing happened; prefer clickReal on #ctl00_Main_content_JAapplybutton). Job detail page: run the Apply postback in THIS tab.',
      waitForNavigation: true,
      run: () => {
        if (typeof window.__doPostBack !== 'function' || !document.querySelector('#ctl00_Main_content_JAapplybutton')) {
          return 'not an MWE job detail page with an Apply button';
        }
        if (window.theForm) window.theForm.target = '_self';
        window.PostToNewWindow = function () { if (window.theForm) window.theForm.target = '_self'; };
        window.ConfirmRegistration = function () { return true; };
        setTimeout(() => window.__doPostBack('ctl00$Main_content$JAapplybutton', ''), 50);
        return 'apply postback sent';
      },
    },
  },

  // The record form's Save button, used by `pw.js submit <jobId> --followup mwe-record`
  // (a screenshot and the applicant's approval are required, like a Submit).
  afterApply: [
    { id: 'mwe-record', label: 'Record the application in MWEJobs (board-mwejobs.md, "After applying")',
      saveSelector: '#ctl00_Main_content_ucOnlineApplication_btnSave' },
  ],
  successText: /application (?:has been )?(?:recorded|saved|submitted)/i,
};
