/**
 * TEMPLATE for a FEED board module (kind: 'feed'). Copy to scripts/boards/<id>.js,
 * where <id> is lowercase letters, digits, hyphens (e.g. "greenhouse"). Files
 * starting with "_" are ignored by the registry. For a browser-driven board use
 * _template.js instead. Checklist: .kiro/steering/adding-a-job-board.md
 *
 * A feed board reads an ATS's public posting feed over plain HTTP. It has no
 * browser behavior: no Chrome, no CDP, no in-page functions. It is driven by
 * scripts/fetch_feeds.js from profile.search.employers, never by pw.js
 * (Boards.getBrowser(id) throws for a feed board).
 *
 * Required: kind ('feed'), id, name, hosts, fetch.
 * The registry fills the browser fields (accountUrl, searchUrl, searchFormUrl,
 * extractCards) with null and jobUrl with () => ''. Leave afterApply empty:
 * the posting is on the employer's own ATS.
 */

/**
 * Feed_Card: one normalized posting. fetch() returns an array of these.
 *   nativeId     string  REQUIRED. The id the ATS feed gives the posting.
 *   title        string
 *   company      string  Copy query.company unchanged (it feeds duplicate detection).
 *   location     string  The feed's location text ('' if none).
 *   salary       string  '' when the feed has none.
 *   url          string  Public posting URL.
 *   description  string  Plain text: tags removed, character entities decoded.
 *   workplace    'remote' | 'hybrid' | 'onsite'   Only when the feed gives a structured value.
 *   workplaceHint 'remote'   Only when just the location text contains the word "remote".
 *                            With neither field, leave both unset.
 *   ats          { type, url, reqId? }
 *                  type  'Greenhouse' | 'Lever' | 'Ashby' (ATS names in scripts/lib/ats.js; each has an ats-<id>.md doc)
 *                  url   where the application form opens
 *                  reqId only when the feed provides a requisition identifier
 *
 * Feed_Error: an Error with extra fields, REJECTED (thrown) from fetch().
 *   code     'not-found'        HTTP 404 (the slug is probably wrong)
 *            'rate-limited'     HTTP 429; also set retryAfter from the Retry-After header when present
 *            'http-error'       any other non-2xx; also set status
 *            'network'          the request failed before a response arrived
 *            'timeout'          the request exceeded query.timeoutMs
 *            'invalid-response' body is not valid JSON, lacks the posting list, or mapping failed
 *   type, slug, company   identify the employer
 *   status?, retryAfter?  see above
 *   message               never include request headers or .env values
 *
 * Rules for fetch():
 *   - Send at most one request per call. Never retry.
 *   - Apply query.timeoutMs to the request (AbortController). The 20000 ms
 *     default lives in the caller (fetch_feeds.js), not here.
 *   - Make the request through query.fetchImpl (default globalThis.fetch) so
 *     tests can stub the network.
 *   - Do not apply title/location filtering; fetch_feeds.js does that.
 *   - MAPPING FAILURES MUST REJECT WITH 'invalid-response': wrap the step that
 *     turns raw entries into Feed_Cards in try/catch, and if it throws anything
 *     that is not already a Feed_Error (e.g. a TypeError from an unexpected
 *     vendor shape), rethrow it as a Feed_Error with code 'invalid-response'.
 */
function feedError(code, { type, slug, company, status, retryAfter, message }) {
  const e = new Error(message);
  Object.assign(e, { code, type, slug, company, ...(status != null ? { status } : {}), ...(retryAfter ? { retryAfter } : {}) });
  return e;
}

module.exports = {
  kind: 'feed',
  id: 'examplefeed',                   // must equal the file name without .js
  name: 'Example ATS',
  hosts: ['api.example-ats.com', 'jobs.example-ats.com'],  // identify job URLs via Boards.forUrl
  afterApply: [],

  /**
   * @param {{ slug: string, company: string, timeoutMs: number, fetchImpl?: typeof fetch }} query
   * @returns {Promise<object[]>} Feed_Card[]; rejects with a Feed_Error
   */
  async fetch({ slug, company, timeoutMs, fetchImpl = globalThis.fetch }) {
    const type = 'examplefeed';
    const url = `https://api.example-ats.com/boards/${encodeURIComponent(slug)}/jobs`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    } catch (e) {
      const code = e && e.name === 'AbortError' ? 'timeout' : 'network';
      throw feedError(code, { type, slug, company, message: `${type} "${slug}": ${code}` });
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 404) throw feedError('not-found', { type, slug, company, status: 404, message: `${type} "${slug}": not found (slug is probably wrong)` });
    if (res.status === 429) throw feedError('rate-limited', { type, slug, company, status: 429, retryAfter: res.headers.get('retry-after') || undefined, message: `${type} "${slug}": rate limited` });
    if (!res.ok) throw feedError('http-error', { type, slug, company, status: res.status, message: `${type} "${slug}": http ${res.status}` });

    let data;
    try { data = await res.json(); }
    catch { throw feedError('invalid-response', { type, slug, company, message: `${type} "${slug}": response is not valid JSON` }); }
    if (!data || !Array.isArray(data.jobs)) throw feedError('invalid-response', { type, slug, company, message: `${type} "${slug}": response has no "jobs" array` });

    try {
      return data.jobs.map(raw => ({
        nativeId: String(raw.id),
        title: raw.title || '',
        company,
        location: raw.location || '',
        salary: '',
        url: raw.url || '',
        description: String(raw.description || '').replace(/<[^>]+>/g, ' ').trim(),
        // workplace: 'remote' | 'hybrid' | 'onsite' from a structured feed field, or
        // workplaceHint: 'remote' when only the location text says so.
        ...(/\bremote\b/i.test(raw.location || '') ? { workplaceHint: 'remote' } : {}),
        ats: { type: 'Example', url: raw.applyUrl || raw.url || '' },
      }));
    } catch (e) {
      if (e && e.code) throw e;        // already a Feed_Error
      throw feedError('invalid-response', { type, slug, company, message: `${type} "${slug}": could not map response (${e.message})` });
    }
  },
};
