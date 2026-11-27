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

  searchUrl: null,
  // MWE job URLs come only from a results card ("View Full Details"): there is
  // no URL built from the id alone. The card's link is durable, though (it works
  // in a new session and signed out), and extractCards stores it as job.url.
  jobUrl: () => null,

  nextPageSelector: 'a[id^="nextPage"][id$="_cardList"]',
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

  actions: {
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
      description: 'FALLBACK ONLY (prefer clickReal on #ctl00_Main_content_JAapplybutton). Job detail page: run the Apply postback in THIS tab.',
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
