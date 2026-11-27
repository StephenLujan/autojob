/**
 * Compact JSON output for scripts.
 *
 * out(obj) prints obj as JSON on one line, except that an array of more than 3
 * objects prints one element per line. The result is still valid JSON, so
 * callers parse it as before; it is just much shorter than pretty-printing
 * (a 30-field scan went from 6.9 KB to under 3 KB).
 *
 * compactScan(result) trims pw.js scan output: it drops empty name/id/value,
 * `checked` except on checkboxes and radios, and `required` unless true, and
 * caps the button list at 15 (moreButtons: N says how many were cut).
 */
const MAX_BUTTONS = 15;

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function render(v) {
  if (Array.isArray(v)) {
    if (v.length > 3 && v.every(isPlainObject)) return '[\n' + v.map(e => JSON.stringify(e)).join(',\n') + '\n]';
    return '[' + v.map(render).join(',') + ']';
  }
  if (isPlainObject(v)) return '{' + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ':' + render(x)).join(',') + '}';
  return JSON.stringify(v);
}

/** The text out() prints (without the trailing newline). */
function format(obj) {
  const json = JSON.stringify(obj);
  if (json === undefined) return 'null';
  // Round-trip first so toJSON, undefined values and functions behave exactly as in JSON.stringify.
  return render(JSON.parse(json));
}

function out(obj, stream = process.stdout) {
  stream.write(format(obj) + '\n');
}

/** pw.js scan output without the empty and default-valued keys (see the header). */
function compactScan(result) {
  const r = { ...result };
  if (Array.isArray(r.fields)) {
    r.fields = r.fields.map(f => {
      const c = {};
      for (const [k, v] of Object.entries(f)) {
        if ((k === 'name' || k === 'id' || k === 'value') && (v === '' || v == null)) continue;
        if (k === 'checked' && !['checkbox', 'radio'].includes(f.type)) continue;
        if (k === 'required' && v !== true) continue;
        c[k] = v;
      }
      return c;
    });
  }
  if (Array.isArray(r.buttons) && r.buttons.length > MAX_BUTTONS) {
    r.moreButtons = r.buttons.length - MAX_BUTTONS;
    r.buttons = r.buttons.slice(0, MAX_BUTTONS);
  }
  return r;
}

module.exports = { MAX_BUTTONS, format, out, compactScan };
