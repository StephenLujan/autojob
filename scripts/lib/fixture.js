/**
 * Board fixtures: a copy of the current page, cleaned and scrubbed of the applicant's
 * personal data, for parser tests (test/fixtures/boards/). Used by `pw.js saveFixture`,
 * which writes only to applicants/<id>/fixtures-staging/. A person reviews a staged
 * fixture before it is copied into test/fixtures/boards/ and committed.
 *
 *   cleanPage            IN-PAGE: clone the document without scripts, iframes, styles,
 *                        inline handlers, form values and token metas; returns HTML
 *   personalValues(profile, env)   { name, email, phone, street, username } value lists
 *   scrub(html, profile, env)      -> { html, residual }: values replaced by placeholders,
 *                        residual = how many of each are still there (counts only)
 *   metaFor({ name, board, url, cards, now })   the .meta.json record (URL without query)
 */
const PLACEHOLDER = { email: 'applicant@example.com', street: '100 Example St', phone: '(555) 555-0100', name: 'Applicant' };

/** IN-PAGE (self-contained): the page as cleaned HTML. */
function cleanPage() {
  const doc = document.documentElement.cloneNode(true);
  doc.querySelectorAll('script, noscript, iframe, style, link[rel="preload"], link[rel="prefetch"], template, svg use').forEach(e => e.remove());
  doc.querySelectorAll('meta').forEach(m => {
    const n = (m.getAttribute('name') || m.getAttribute('property') || '').toLowerCase();
    if (/csrf|token|nonce|user|email/.test(n)) m.remove();
  });
  doc.querySelectorAll('*').forEach(el => {
    for (const a of Array.from(el.attributes)) {
      if (/^on/i.test(a.name) || a.name === 'nonce' || a.name === 'integrity') el.removeAttribute(a.name);
    }
  });
  doc.querySelectorAll('input').forEach(i => {
    const t = (i.getAttribute('type') || 'text').toLowerCase();
    if (!['radio', 'checkbox', 'submit', 'button', 'image', 'reset'].includes(t)) i.setAttribute('value', '');
  });
  doc.querySelectorAll('textarea').forEach(t => { t.textContent = ''; });
  return '<!DOCTYPE html>\n' + doc.outerHTML;
}

const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const real = v => v !== undefined && v !== null && v !== 'TODO' && String(v).trim().length > 1;

/** The applicant's personal values to scrub. env: the applicant's environment (process.env after getContext). */
function personalValues(profile = {}, env = {}) {
  const p = profile || {};
  const addr = p.address || {};
  return {
    name: [p.firstName, p.lastName, p.preferredName].filter(real).map(String),
    email: [p.email].filter(real).map(String),
    phone: [p.phone].filter(real).map(String),
    street: [addr.street].filter(real).map(String),
    username: Object.keys(env || {}).filter(k => /_(USERNAME|USER|EMAIL)$/.test(k))
      .map(k => env[k]).filter(v => v && String(v).length > 2).map(String),
  };
}

function phoneDigitsOf(values) {
  return values.phone.map(ph => ph.replace(/\D/g, '')).filter(d => d.length >= 10).map(d => d.slice(-10));
}

function replacementsFor(values) {
  const out = [];
  for (const v of [...values.email, ...values.username]) out.push([new RegExp(esc(v), 'gi'), PLACEHOLDER.email]);
  for (const v of values.street) out.push([new RegExp(esc(v), 'gi'), PLACEHOLDER.street]);
  for (const d of phoneDigitsOf(values)) {
    out.push([new RegExp(`\\(?${d.slice(0, 3)}\\)?[\\s.-]*${d.slice(3, 6)}[\\s.-]*${d.slice(6)}`, 'g'), PLACEHOLDER.phone]);
  }
  for (const v of values.name) out.push([new RegExp(`\\b${esc(v)}\\b`, 'gi'), PLACEHOLDER.name]);
  return out;
}

/** Counts (never values) of personal data still in `text`. */
function residualIn(text, values) {
  const residual = {};
  for (const [k, list] of Object.entries(values)) {
    const re = v => new RegExp(k === 'name' ? `\\b${esc(v)}\\b` : esc(v), 'gi');
    residual[k] = list.reduce((n, v) => n + (text.match(re(v)) || []).length, 0);
  }
  const digits = text.replace(/\D/g, '');
  residual.phoneDigits = phoneDigitsOf(values).reduce((n, d) => n + digits.split(d).length - 1, 0);
  residual.otherEmails = (text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [])
    .filter(e => e.toLowerCase() !== PLACEHOLDER.email).length;
  return residual;
}

/** Replace the applicant's name, email, phone, street and usernames; report what is left (counts). */
function scrub(html, profile, env) {
  const values = personalValues(profile, env);
  let text = String(html);
  for (const [re, rep] of replacementsFor(values)) text = text.replace(re, rep);
  return { html: text, residual: residualIn(text, values) };
}

/** Sum of the residual counts that are personal data (otherEmails may be an employer's address). */
const residualTotal = r => ['name', 'email', 'phone', 'street', 'username', 'phoneDigits'].reduce((n, k) => n + (r[k] || 0), 0);

function metaFor({ name, board = null, url = '', cards = null, now = new Date() }) {
  let clean = String(url);
  try { const u = new URL(url); clean = `${u.origin}${u.pathname}`; } catch { clean = clean.split(/[?#]/)[0]; }
  return {
    name, board, url: clean, capturedAt: now.toISOString(),
    note: 'captured from a live page with pw.js saveFixture, scrubbed (scripts, styles, form values, applicant name/email/phone/street/usernames removed); a person must review it before it is committed',
    cardsParsed: cards ? cards.length : null,
  };
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

module.exports = { PLACEHOLDER, NAME_RE, cleanPage, personalValues, scrub, residualIn, residualTotal, metaFor };
