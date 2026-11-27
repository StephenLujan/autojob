/**
 * Keep secrets out of script output.
 *
 * secretValues() collects the values worth hiding: .env values whose key looks
 * like a secret (PASS, SECRET, TOKEN, KEY) and every value in private.js except
 * the `accounts` subtree (portal user IDs, which are not secret). Values shorter
 * than 4 characters are ignored (they would match too much).
 *
 * redactValue() hides a value that equals a secret, or that contains a secret
 * of 6 or more characters. Shorter secrets (an SSN's last 4, a 5-digit code)
 * are hidden only on an exact match, so ordinary text isn't blanked.
 *
 * A private.js date (YYYY-MM-DD) is also hidden in its other common spellings
 * (05/17/1990, 5/17/1990, 17/05/1990, 19900517, …), because pw.js fillPrivate
 * --format types it that way and the next scan reads it back from the field.
 */
const fs = require('fs');

const SECRET_KEY_RE = /PASS|SECRET|TOKEN|KEY/i;
const MIN_SECRET = 4;
const MIN_CONTAINED = 6;
const REDACTED = '[redacted]';

function leaves(obj, acc, skipAccounts) {
  if (obj === null || obj === undefined) return acc;
  if (typeof obj === 'string' || typeof obj === 'number') { acc.push(String(obj)); return acc; }
  if (typeof obj !== 'object') return acc;
  for (const [k, v] of Object.entries(obj)) {
    if (skipAccounts && k === 'accounts') continue;
    leaves(v, acc, false);
  }
  return acc;
}

/** The other spellings of a YYYY-MM-DD date (month/day/year orders, separators, unpadded); [] for anything else. */
function dateVariants(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  if (!m) return [];
  const [, Y, M, D] = m;
  const mm = String(Number(M)), dd = String(Number(D));
  const out = [];
  for (const sep of ['/', '-', '.', ' ', '']) {
    out.push([M, D, Y].join(sep), [D, M, Y].join(sep), [Y, M, D].join(sep));
    if (sep) out.push([mm, dd, Y].join(sep), [dd, mm, Y].join(sep), [Y, mm, dd].join(sep));
  }
  return out;
}

/** Set of secret strings from the given env files (in order) and private.js. Never throws. */
function secretValues({ envFiles = [], privateFile } = {}) {
  const dotenv = require('dotenv');
  const out = new Set();
  const add = v => { const s = String(v).trim(); if (s.length >= MIN_SECRET) out.add(s); };
  for (const file of envFiles) {
    if (!file || !fs.existsSync(file)) continue;
    let parsed = {};
    try { parsed = dotenv.parse(fs.readFileSync(file)); } catch { continue; }
    for (const [k, v] of Object.entries(parsed)) if (SECRET_KEY_RE.test(k) && v) add(v);
  }
  if (privateFile && fs.existsSync(privateFile)) {
    try {
      delete require.cache[require.resolve(privateFile)];
      for (const v of leaves(require(privateFile), [], true)) { add(v); for (const d of dateVariants(v)) add(d); }
    } catch {}
  }
  return out;
}

/** '[redacted]' when value equals a secret or contains a secret of 6+ characters; else value unchanged. */
function redactValue(value, secrets) {
  if (value === null || value === undefined || !secrets || !secrets.size) return value;
  const s = String(value);
  if (!s) return value;
  for (const secret of secrets) {
    if (s === secret || s.trim() === secret) return REDACTED;
    if (secret.length >= MIN_CONTAINED && s.includes(secret)) return REDACTED;
  }
  return value;
}

/** Copy of scan fields with each value redacted. */
function redactFields(fields, secrets) {
  return (fields || []).map(f => ({ ...f, value: redactValue(f.value, secrets) }));
}

/** Secrets for one applicant: their .env, the repo-root .env, and their private.js. */
function secretsFor(paths, rootEnvFile) {
  return secretValues({ envFiles: [paths.env, rootEnvFile], privateFile: paths.private });
}

module.exports = { SECRET_KEY_RE, REDACTED, dateVariants, secretValues, redactValue, redactFields, secretsFor };
