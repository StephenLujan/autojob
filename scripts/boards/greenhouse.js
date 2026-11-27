// Greenhouse feed board (kind: 'feed'): reads the public Job Board API over HTTP.
// No browser. Fetched by scripts/fetch_feeds.js; see _template-feed.js for the contract.
// Apply flow: .kiro/steering/ats-playbooks.md section G (Greenhouse), starting at ats.url.

const TYPE = 'greenhouse';
const DEFAULT_TIMEOUT_MS = 20000;

/** A Feed_Error: an Error with code, type, slug, company and optional status / retryAfter. */
function feedError(code, { type, slug, company, status, retryAfter, message }) {
  const e = new Error(message);
  Object.assign(e, { code, type, slug, company, isFeedError: true });
  if (status != null) e.status = status;
  if (retryAfter) e.retryAfter = retryAfter;
  return e;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };

function decodeEntities(s) {
  return String(s).replace(/&(#\d+|#x[0-9a-f]+|[a-z0-9]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

/** HTML (possibly entity-escaped HTML, as Greenhouse sends) to plain text. */
function htmlToPlainText(html) {
  if (!html) return '';
  // Greenhouse `content` is HTML escaped once; decode first so the tags become real tags.
  let s = decodeEntities(String(html));
  s = s.replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6]|\/ul|\/ol)\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s.replace(/[ \t\u00a0]+/g, ' ').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Location text only: set workplaceHint to 'remote' when it contains the word "remote". */
function applyWorkplace(card, location) {
  if (/\bremote\b/i.test(location || '')) card.workplaceHint = 'remote';
}

/** One GET, no retry. Rejects with an error tagged `_kind`. */
async function httpGetJson(url, { fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error(`timed out after ${timeoutMs} ms`), { _kind: 'timeout' }));
    }, timeoutMs);
  });
  try {
    const request = (async () => {
      let res;
      try {
        res = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
      } catch (e) {
        if (e && e._kind) throw e;
        if (e && e.name === 'AbortError') throw Object.assign(new Error(`timed out after ${timeoutMs} ms`), { _kind: 'timeout' });
        throw Object.assign(new Error((e && e.message) || 'network error'), { _kind: 'network' });
      }
      if (res.status === 404) throw Object.assign(new Error('HTTP 404; the slug is probably wrong'), { _kind: 'not-found', status: 404 });
      if (res.status === 429) {
        const ra = res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null;
        throw Object.assign(new Error('HTTP 429, rate limited'), { _kind: 'rate-limited', status: 429, retryAfter: ra || undefined });
      }
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { _kind: 'http-error', status: res.status });
      try { return await res.json(); }
      catch { throw Object.assign(new Error('response is not valid JSON'), { _kind: 'invalid-response' }); }
    })();
    request.catch(() => {}); // avoid an unhandled rejection if the timeout wins
    return await Promise.race([request, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  id: TYPE,
  name: 'Greenhouse',
  kind: 'feed',
  hosts: ['boards-api.greenhouse.io', 'boards.greenhouse.io', 'job-boards.greenhouse.io'],
  afterApply: [],

  async fetch({ slug, company, timeoutMs, fetchImpl } = {}) {
    const ctx = { type: TYPE, slug, company };
    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`;
    let data;
    try {
      data = await httpGetJson(url, { fetchImpl, timeoutMs });
    } catch (e) {
      throw feedError(e._kind || 'network', {
        ...ctx, status: e.status, retryAfter: e.retryAfter,
        message: `Greenhouse board "${slug}": ${e.message}`,
      });
    }
    if (!data || !Array.isArray(data.jobs)) {
      throw feedError('invalid-response', { ...ctx, message: `Greenhouse board "${slug}": response has no "jobs" array` });
    }
    try {
      return data.jobs.map(raw => {
        const location = (raw.location && raw.location.name) || '';
        const link = raw.absolute_url || '';
        const card = {
          nativeId: String(raw.id),
          title: raw.title || '',
          company,
          location,
          salary: '',
          url: link,
          description: htmlToPlainText(raw.content || ''),
          ats: { type: 'Greenhouse', url: link },
        };
        applyWorkplace(card, location);
        return card;
      });
    } catch (e) {
      if (e && e.isFeedError) throw e;
      throw feedError('invalid-response', { ...ctx, message: `Greenhouse board "${slug}": could not read postings (${e && e.message})` });
    }
  },
};
