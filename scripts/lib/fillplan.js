/**
 * Fill-plan validation and the page fingerprint (pure parts of pw.js fillPlan).
 *
 * The agent writes a JSON plan with its file tool (no shell quoting of page
 * text), then pw.js fillPlan fills every field at once. The plan carries the
 * page host and a `fingerprint` from a prior scan, so a plan written against a
 * different page, or a page that has since changed, is refused rather than
 * filled into the wrong fields.
 */
const crypto = require('crypto');

function hostOf(url) { try { return new URL(url).host.toLowerCase(); } catch { return String(url || '').toLowerCase(); } }
function pathOf(url) { try { return new URL(url).pathname; } catch { return ''; } }

/** Sorted "type:id|name" keys of the visible fields, for the fingerprint. */
function fieldKeys(fields) {
  return (fields || []).map(f => `${(f.type || '').toLowerCase()}:${f.id || f.name || ''}`).sort();
}

/** sha1 of host + pathname + heading + the sorted field keys. */
function fingerprint(url, heading, fields) {
  const data = [hostOf(url), pathOf(url), String(heading || '').replace(/\s+/g, ' ').trim(), fieldKeys(fields).join(',')].join('\n');
  return crypto.createHash('sha1').update(data, 'utf8').digest('hex');
}

/** Structural problems with a plan object (empty array when valid). */
function validatePlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return ['the plan must be a JSON object'];
  const errors = [];
  if (!plan.host || typeof plan.host !== 'string') errors.push('plan.host is required');
  if (!plan.fingerprint || typeof plan.fingerprint !== 'string') errors.push('plan.fingerprint is required (from a recent scan)');
  if (!Array.isArray(plan.fields)) { errors.push('plan.fields must be an array'); return errors; }
  plan.fields.forEach((f, i) => {
    const w = `fields[${i}]`;
    if (!f || typeof f !== 'object') { errors.push(`${w} must be an object`); return; }
    const fld = f.field;
    if (!fld || typeof fld !== 'object' || !(fld.id || fld.name || fld.label)) errors.push(`${w}.field needs an id, name or label`);
    if (f.value === undefined || f.value === null) errors.push(`${w}.value is required`);
    if (!f.source || !String(f.source).trim()) errors.push(`${w}.source is required`);
  });
  return errors;
}

module.exports = { hostOf, pathOf, fieldKeys, fingerprint, validatePlan };
