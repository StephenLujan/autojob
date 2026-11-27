// Ashby feed board: reads the public posting API, no browser involved.
// Helpers are kept inside this file on purpose (one self-contained module per ATS).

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
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function feedError(code, { type, slug, company, status, retryAfter, message }) {
  const e = new Error(message);
  Object.assign(e, { code, type, slug, company });
  if (status != null) e.status = status;
  if (retryAfter) e.retryAfter = retryAfter;
  return e;
}

async function httpGetJson(url, { fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error('timeout'), { _kind: 'timeout' }));
    }, timeoutMs);
  });
  let res;
  try {
    res = await Promise.race([
      fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } }),
      timeout,
    ]);
  } catch (e) {
    if (e && e._kind) throw e;
    if (e && e.name === 'AbortError') throw Object.assign(new Error('timeout'), { _kind: 'timeout' });
    throw Object.assign(new Error((e && e.message) || 'network error'), { _kind: 'network' });
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 404) throw Object.assign(new Error('not found'), { _kind: 'not-found' });
  if (res.status === 429) {
    const ra = res.headers && res.headers.get ? res.headers.get('retry-after') : null;
    throw Object.assign(new Error('rate limited'), { _kind: 'rate-limited', retryAfter: ra || undefined });
  }
  if (!res.ok) throw Object.assign(new Error(`http ${res.status}`), { _kind: 'http-error', status: res.status });
  try {
    return await res.json();
  } catch {
    throw Object.assign(new Error('invalid json'), { _kind: 'invalid-response' });
  }
}

function applyWorkplace(card, location) {
  if (/\bremote\b/i.test(location || '')) card.workplaceHint = 'remote';
}

const WORKPLACE = { OnSite: 'onsite', Remote: 'remote', Hybrid: 'hybrid' };

function mapAshbyWorkplace(card, workplaceType, location) {
  if (typeof workplaceType === 'string' && Object.prototype.hasOwnProperty.call(WORKPLACE, workplaceType)) {
    card.workplace = WORKPLACE[workplaceType];
  } else {
    applyWorkplace(card, location);
  }
}

module.exports = {
  id: 'ashby',
  name: 'Ashby',
  kind: 'feed',
  hosts: ['api.ashbyhq.com', 'jobs.ashbyhq.com'],
  afterApply: [],

  async fetch({ slug, company, timeoutMs, fetchImpl } = {}) {
    const type = 'ashby';
    const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`;
    let data;
    try {
      data = await httpGetJson(url, { fetchImpl, timeoutMs });
    } catch (e) {
      throw feedError(e._kind || 'network', {
        type, slug, company, status: e.status, retryAfter: e.retryAfter,
        message: `Ashby board "${slug}": ${e.message}`,
      });
    }
    const jobs = data && Array.isArray(data.jobs) ? data.jobs : null;
    if (!jobs) {
      throw feedError('invalid-response', { type, slug, company, message: `Ashby board "${slug}": response has no "jobs" array` });
    }
    try {
      return jobs.map(raw => {
        const location = raw.location || '';
        const card = {
          nativeId: String(raw.id),
          title: raw.title || '',
          company,
          location,
          salary: '',
          url: raw.jobUrl || '',
          description: htmlToPlainText(raw.descriptionPlain || raw.descriptionHtml || ''),
          ats: { type: 'Ashby', url: raw.applyUrl || raw.jobUrl || '' },
        };
        mapAshbyWorkplace(card, raw.workplaceType, location);
        return card;
      });
    } catch (e) {
      throw feedError('invalid-response', { type, slug, company, message: `Ashby board "${slug}": unexpected job shape (${e.message})` });
    }
  },
};
