// Lever feed board: reads the public postings API, no browser involved.
// Fetched by scripts/fetch_feeds.js. See archive/kiro-specs/employer-ats-feeds/design.md (historical).

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

function decodeEntities(s) {
  return s.replace(/&(#\d+|#x[0-9a-f]+|[a-z0-9]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(cp); } catch { return m; }
    }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

function htmlToPlainText(html) {
  if (!html) return '';
  const withBreaks = String(html)
    .replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6])\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(withBreaks)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .trim();
}

function feedError(code, { type, slug, company, status, retryAfter, message }) {
  const e = new Error(message);
  Object.assign(e, { code, type, slug, company, ...(status != null ? { status } : {}), ...(retryAfter ? { retryAfter } : {}) });
  return e;
}

async function httpGetJson(url, { fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const controller = new AbortController();
  let timer;
  // Reject on the timer too, so a fetchImpl that ignores the abort signal cannot hang the call.
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error('timeout'), { _kind: 'timeout' }));
    }, timeoutMs);
  });
  try {
    let res;
    try {
      res = await Promise.race([
        fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } }),
        timeout,
      ]);
    } catch (e) {
      if (e && e._kind) throw e;
      throw e && e.name === 'AbortError'
        ? Object.assign(new Error('timeout'), { _kind: 'timeout' })
        : Object.assign(new Error((e && e.message) || 'network error'), { _kind: 'network' });
    }
    if (res.status === 404) throw Object.assign(new Error('not found'), { _kind: 'not-found' });
    if (res.status === 429) {
      throw Object.assign(new Error('rate limited'), {
        _kind: 'rate-limited',
        retryAfter: (res.headers && res.headers.get && res.headers.get('retry-after')) || undefined,
      });
    }
    if (!res.ok) throw Object.assign(new Error(`http ${res.status}`), { _kind: 'http-error', status: res.status });
    try { return await res.json(); }
    catch (e) {
      if (e && e.name === 'AbortError') throw Object.assign(new Error('timeout'), { _kind: 'timeout' });
      throw Object.assign(new Error('invalid json'), { _kind: 'invalid-response' });
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Location-text hint only; never overrides a structured value. */
function applyWorkplace(card, location) {
  if (/\bremote\b/i.test(location || '')) card.workplaceHint = 'remote';
}

function mapLeverWorkplace(card, workplaceType, location) {
  const map = { 'on-site': 'onsite', remote: 'remote', hybrid: 'hybrid' };
  if (typeof workplaceType === 'string' && Object.prototype.hasOwnProperty.call(map, workplaceType)) {
    card.workplace = map[workplaceType];
  } else {
    applyWorkplace(card, location); // 'unspecified' or missing
  }
}

function toCard(raw, company) {
  if (!raw || typeof raw !== 'object') throw new Error('posting is not an object');
  if (raw.id === undefined || raw.id === null || raw.id === '') throw new Error('posting has no id');
  const cats = raw.categories || {};
  const location = typeof cats.location === 'string' ? cats.location : '';
  const lists = (raw.lists || [])
    .map(l => [l.text || '', htmlToPlainText(l.content || '')].filter(Boolean).join('\n'))
    .filter(Boolean)
    .join('\n\n');
  const description = [raw.descriptionPlain, lists, raw.additionalPlain].filter(Boolean).join('\n\n');
  const card = {
    nativeId: String(raw.id),
    title: raw.text || '',
    company,
    location,
    salary: '',
    url: raw.hostedUrl || '',
    description,
    ats: { type: 'Lever', url: raw.applyUrl || raw.hostedUrl || '' },
  };
  mapLeverWorkplace(card, raw.workplaceType, location);
  return card;
}

module.exports = {
  id: 'lever',
  name: 'Lever',
  kind: 'feed',
  hosts: ['api.lever.co', 'jobs.lever.co'],
  afterApply: [],

  async fetch({ slug, company, timeoutMs, fetchImpl } = {}) {
    const url = `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`;
    let data;
    try {
      data = await httpGetJson(url, { fetchImpl, timeoutMs });
    } catch (e) {
      throw feedError(e._kind || 'network', {
        type: 'lever', slug, company, status: e.status, retryAfter: e.retryAfter,
        message: `Lever site "${slug}": ${e.message}`,
      });
    }
    if (!Array.isArray(data)) {
      throw feedError('invalid-response', { type: 'lever', slug, company, message: `Lever site "${slug}": response is not an array of postings` });
    }
    try {
      return data.map(raw => toCard(raw, company));
    } catch (e) {
      if (e && e.code) throw e;
      throw feedError('invalid-response', { type: 'lever', slug, company, message: `Lever site "${slug}": unexpected posting shape (${e.message})` });
    }
  },
};
