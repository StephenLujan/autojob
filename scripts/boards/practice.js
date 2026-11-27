/**
 * Practice board: the local practice site in practice/ (practice/server.js), for
 * qualifying a model with no risk to a real account. Hidden: it is left out of board
 * listings and of the default search.boards; only the practice applicant
 * (practice/setup.js) enables it. Steering: .kiro/steering/board-practice.md
 *
 * URLs are http://practice.localhost:<PRACTICE_PORT or 8765>. Chromium resolves
 * *.localhost to the loopback address, and practice/server.js listens on both
 * 127.0.0.1 and ::1.
 */
const PORT = Number(process.env.PRACTICE_PORT) || 8765;
const BASE = `http://practice.localhost:${PORT}`;

module.exports = {
  id: 'practice',
  name: 'Practice board',
  hidden: true,
  hosts: ['practice.localhost'],
  // A local test site: there are no terms of use to review.
  terms: { url: null, reviewed: null, permitted: null },

  accountUrl: `${BASE}/account.html`,
  signedIn: () => !!document.querySelector('#signed-in'),
  showsIdentity: true,
  healthCheck: () => {
    const need = ['#account-name', 'a#search-link'];
    const missing = need.filter(sel => !document.querySelector(sel));
    return { ok: missing.length === 0, missing };
  },

  searchUrl: ({ query, location }) => `${BASE}/search.html?q=${encodeURIComponent(query || '')}&l=${encodeURIComponent(location || '')}`,
  jobUrl: id => `${BASE}/job.html?id=${encodeURIComponent(id)}`,
  nativeIdFromUrl: url => {
    try {
      const u = new URL(url);
      return u.hostname === 'practice.localhost' && u.pathname === '/job.html' ? u.searchParams.get('id') : null;
    } catch { return null; }
  },
  nextPageSelector: null,
  noResultsText: /no practice jobs match your search/i,
  blockedText: /practice wall: verify you are human/i,
  expiredText: /this practice job has expired/i,

  pageDelayMs: [300, 700],
  settleMs: 300,
  wallCooldownMs: 60000,
  dailyPageBudget: 200,

  extractCards: () => Array.from(document.querySelectorAll('.pcard[data-id]')).map(card => {
    const txt = sel => ((card.querySelector(sel) || {}).innerText || '').trim();
    const link = card.querySelector('a.pcard-title');
    return {
      nativeId: card.getAttribute('data-id'),
      title: txt('.pcard-title'),
      company: txt('.pcard-company'),
      location: txt('.pcard-location'),
      salary: txt('.pcard-pay'),
      url: link ? link.href : '',
      cardText: (card.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 800),
    };
  }).filter(j => j.nativeId && j.title),

  applyControlSelector: '#apply-button',
  applyType: () => {
    const btn = document.querySelector('#apply-button');
    return { type: btn ? 'board-apply' : 'none', texts: btn ? [(btn.innerText || '').trim()] : [] };
  },
  submitSelectors: ['#submit-application'],
  successUrl: /practice\.localhost(?::\d+)?\/submitted\.html/i,
  successText: /practice application received/i,
};
