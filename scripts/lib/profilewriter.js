/**
 * Edit one value in a profile.js (or private.js) source without touching the rest:
 * comments, key order and layout stay as they are.
 *
 *   setPath(source, 'commute.mode', 'DRIVE')  -> new source text
 *   getSpan(source, 'commute.mode')           -> { start, end } of the value text, or null
 *   evaluate(source)                          -> the object module.exports holds
 *
 * A small tokenizer reads the `module.exports = { ... }` literal: strings, template
 * strings, line and block comments, and brackets. setPath replaces the value span of a
 * dotted path with a JS literal (single-quoted strings; arrays of objects one per line,
 * indented like the parent; comment lines at the top of an array are kept). A plain
 * object value on an existing object is merged key by key, so the object's own comments
 * stay. A missing key is inserted as `key: value,` before the parent's closing brace.
 *
 * Paths split on dots, except that everything after `answers.other.` is one key
 * (recurring questions are worded as the question, dots and all). Pass an array of
 * keys to name any other key that contains a dot.
 */
const vm = require('vm');

const IDENT_RE = /^[A-Za-z_$][\w$]*$/;

function splitPath(p) {
  if (Array.isArray(p)) return p.map(String);
  const s = String(p);
  if (s.startsWith('answers.other.')) return ['answers', 'other', s.slice('answers.other.'.length)];
  return s.split('.');
}

// ── Tokenizer ──────────────────────────────────────────────────────────
function skipString(src, i) {
  const q = src[i];
  i++;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') { i += 2; continue; }
    if (q === '`' && c === '$' && src[i + 1] === '{') { i = skipBalanced(src, i + 1); continue; }
    if (c === q) return i + 1;
    if (q !== '`' && c === '\n') throw new Error(`Unterminated string at ${i}`);
    i++;
  }
  throw new Error('Unterminated string');
}

/** Index after whitespace and comments starting at i. */
function skipTrivia(src, i) {
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { const n = src.indexOf('\n', i); i = n === -1 ? src.length : n + 1; continue; }
    if (c === '/' && src[i + 1] === '*') { const n = src.indexOf('*/', i + 2); if (n === -1) throw new Error('Unterminated comment'); i = n + 2; continue; }
    break;
  }
  return i;
}

const OPEN = { '{': '}', '[': ']', '(': ')' };

/** src[i] is an opening bracket; returns the index after its match. */
function skipBalanced(src, i) {
  const stack = [OPEN[src[i]]];
  i++;
  while (i < src.length) {
    i = skipTrivia(src, i);
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(src, i); continue; }
    if (OPEN[c]) { stack.push(OPEN[c]); i++; continue; }
    if (c === '}' || c === ']' || c === ')') {
      if (stack.pop() !== c) throw new Error(`Unbalanced "${c}" at ${i}`);
      i++;
      if (!stack.length) return i;
      continue;
    }
    i++;
  }
  throw new Error('Unbalanced brackets');
}

/** From a value start, the end of the value text (before a top-level comma or closing bracket, trivia trimmed). */
function valueEnd(src, i) {
  let last = i;
  while (i < src.length) {
    const c = src[i];
    if (c === ',' || c === '}' || c === ']') return last;
    if (c === '"' || c === "'" || c === '`') { i = skipString(src, i); last = i; }
    else if (OPEN[c]) { i = skipBalanced(src, i); last = i; }
    else if (/\s/.test(c) || (c === '/' && (src[i + 1] === '/' || src[i + 1] === '*'))) { i = skipTrivia(src, i); continue; }
    else { i++; last = i; }
    i = skipTrivia(src, i);
  }
  throw new Error('Value runs past the end of the file');
}

/** The text of a quoted key literal. */
function unquote(lit) {
  return lit.slice(1, -1).replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (m, e) => {
    if (e[0] === 'u' && e.length > 1) return String.fromCodePoint(parseInt(e.replace(/[u{}]/g, ''), 16));
    if (e[0] === 'x' && e.length > 1) return String.fromCharCode(parseInt(e.slice(1), 16));
    return ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0', '\n': '' })[e] ?? e;
  });
}

/** Parse the object literal whose '{' is at `open`. */
function parseObject(src, open) {
  const entries = [];
  let i = skipTrivia(src, open + 1);
  while (src[i] !== '}') {
    let key;
    const keyStart = i;
    if (src[i] === '"' || src[i] === "'") { const e = skipString(src, i); key = unquote(src.slice(i, e)); i = e; }
    else {
      const m = /^[A-Za-z_$][\w$]*|^\d+/.exec(src.slice(i, i + 200));
      if (!m) throw new Error(`Can't read a key at ${i}: ${JSON.stringify(src.slice(i, i + 30))}`);
      key = m[0];
      i += m[0].length;
    }
    i = skipTrivia(src, i);
    if (src[i] !== ':') throw new Error(`Expected ":" after key "${key}"`);
    const valueStart = skipTrivia(src, i + 1);
    const vEnd = valueEnd(src, valueStart);
    i = skipTrivia(src, vEnd);
    const comma = src[i] === ',';
    entries.push({ key, keyStart, valueStart, valueEnd: vEnd, comma, commaAt: comma ? i : -1 });
    if (comma) i = skipTrivia(src, i + 1);
    else if (src[i] !== '}') throw new Error(`Expected "," or "}" after "${key}"`);
  }
  return { open, close: i, entries };
}

/** Parse the array literal whose '[' is at `open`: element spans and the comment text before the first one. */
function parseArray(src, open) {
  const elements = [];
  let i = skipTrivia(src, open + 1);
  const leading = src.slice(open + 1, i);
  while (src[i] !== ']') {
    const start = i;
    const end = valueEnd(src, start);
    elements.push({ start, end });
    i = skipTrivia(src, end);
    if (src[i] === ',') i = skipTrivia(src, i + 1);
    else if (src[i] !== ']') throw new Error('Expected "," or "]" in an array');
  }
  return { open, close: i, elements, leading };
}

/** The '{' of `module.exports = {`. */
function rootOpen(src) {
  let i = 0;
  while (i < src.length) {
    i = skipTrivia(src, i);
    if (src.startsWith('module.exports', i)) {
      let j = skipTrivia(src, i + 'module.exports'.length);
      if (src[j] !== '=') throw new Error('Expected "=" after module.exports');
      j = skipTrivia(src, j + 1);
      if (src[j] !== '{') throw new Error('module.exports must be an object literal');
      return j;
    }
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') i = skipString(src, i);
    else i++;
  }
  throw new Error('No module.exports = { ... } found');
}

const lineStart = (src, i) => src.lastIndexOf('\n', i - 1) + 1;
const indentAt = (src, i) => /^[ \t]*/.exec(src.slice(lineStart(src, i)))[0];

/**
 * Walk to a path. -> { found: true, entry, obj } or { found: false, obj, rest } where obj is
 * the deepest existing object on the path and rest the keys still missing.
 */
function locate(src, keys) {
  let obj = parseObject(src, rootOpen(src));
  for (let k = 0; k < keys.length; k++) {
    const entry = obj.entries.find(e => e.key === keys[k]);
    if (!entry) return { found: false, obj, rest: keys.slice(k) };
    if (k === keys.length - 1) return { found: true, entry, obj };
    if (src[entry.valueStart] !== '{') throw new Error(`${keys.slice(0, k + 1).join('.')} is not an object`);
    obj = parseObject(src, entry.valueStart);
  }
  return { found: true, entry: null, obj };
}

function getSpan(src, p) {
  const r = locate(src, splitPath(p));
  return r.found && r.entry ? { start: r.entry.valueStart, end: r.entry.valueEnd } : null;
}

// ── Serializer ─────────────────────────────────────────────────────────
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const quote = s => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}'`;
const keyText = k => IDENT_RE.test(k) ? k : quote(k);
const INLINE_MAX = 100;

/**
 * A JS literal for value. indent = the indentation of the line the value starts on.
 * keepComments = comment lines to put first inside an array. inArray: a flat object
 * that is an array element stays on one line, however long.
 */
function serialize(value, indent = '', keepComments = [], inArray = false) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return quote(value);
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new Error('Numbers must be finite'); return String(value); }
  if (typeof value === 'boolean') return String(value);
  const inner = indent + '  ';
  if (Array.isArray(value)) {
    const primitive = value.every(v => !Array.isArray(v) && !isPlainObject(v));
    if (!keepComments.length) {
      if (!value.length) return '[]';
      if (primitive) {
        const one = `[${value.map(v => serialize(v)).join(', ')}]`;
        if (one.length <= INLINE_MAX) return one;
      }
    }
    const lines = keepComments.map(c => inner + c);
    for (const v of value) lines.push(`${inner}${serialize(v, inner, [], true)},`);
    return `[\n${lines.join('\n')}\n${indent}]`;
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (!entries.length) return '{}';
    const flat = entries.every(([, v]) => !isPlainObject(v) && !(Array.isArray(v) && v.some(x => isPlainObject(x) || Array.isArray(x))));
    if (flat) {
      const one = `{ ${entries.map(([k, v]) => `${keyText(k)}: ${serialize(v)}`).join(', ')} }`;
      if ((inArray || one.length <= INLINE_MAX) && !one.includes('\n')) return one; // array items: one object per line
    }
    return `{\n${entries.map(([k, v]) => `${inner}${keyText(k)}: ${serialize(v, inner)},`).join('\n')}\n${indent}}`;
  }
  throw new Error(`Can't write a ${typeof value} into profile.js`);
}

/** Comment lines at the top of an array's text (trimmed), kept when the array is replaced. */
function leadingComments(leading) {
  return leading.split(/\r?\n/).map(l => l.trim()).filter(l => l.startsWith('//') || l.startsWith('/*') || l.startsWith('*'));
}

// ── Editing ────────────────────────────────────────────────────────────
function replaceSpan(src, start, end, text) {
  return src.slice(0, start) + text + src.slice(end);
}

/** Insert `key: value` into the object obj (parsed from src). */
function insertKey(src, obj, key, value) {
  const closeLineStart = lineStart(src, obj.close);
  const closeOnOwnLine = /^[ \t]*$/.test(src.slice(closeLineStart, obj.close));
  const openIndent = indentAt(src, obj.open);
  if (closeOnOwnLine) {
    const entryIndent = obj.entries.length ? indentAt(src, obj.entries[0].keyStart) : indentAt(src, obj.close) + '  ';
    let out = src;
    let shift = 0;
    const last = obj.entries[obj.entries.length - 1];
    if (last && !last.comma) { out = replaceSpan(out, last.valueEnd, last.valueEnd, ','); shift = 1; }
    const at = closeLineStart + shift;
    return replaceSpan(out, at, at, `${entryIndent}${keyText(key)}: ${serialize(value, entryIndent)},\n`);
  }
  // Inline object, e.g. `{ street: 'x', zip: 'y' }` or `{}`.
  if (!obj.entries.length) {
    const inner = openIndent + '  ';
    const text = `{\n${inner}${keyText(key)}: ${serialize(value, inner)},\n${openIndent}}`;
    return replaceSpan(src, obj.open, obj.close + 1, text);
  }
  const last = obj.entries[obj.entries.length - 1];
  const at = last.comma ? last.commaAt + 1 : last.valueEnd;
  return replaceSpan(src, at, at, `${last.comma ? '' : ','} ${keyText(key)}: ${serialize(value, openIndent)}${last.comma ? ',' : ''}`);
}

/** Nested object for the keys still missing: ['a','b'], v -> { a: { b: v } } (outermost key first). */
function nest(keys, value) {
  return keys.slice(1).reduceRight((v, k) => ({ [k]: v }), value);
}

function setPath(src, p, value) {
  const keys = splitPath(p);
  if (!keys.length || keys.some(k => k === '')) throw new Error(`Bad path "${p}"`);
  const r = locate(src, keys);
  if (!r.found) return insertKey(src, r.obj, r.rest[0], nest(r.rest, value));
  const { entry } = r;
  const current = src[entry.valueStart];
  // An object onto an object: merge key by key, keeping the object's comments.
  if (isPlainObject(value) && current === '{' && Object.keys(value).length) {
    let out = src;
    for (const [k, v] of Object.entries(value)) out = setPath(out, [...keys, k], v);
    return out;
  }
  const indent = indentAt(src, entry.keyStart);
  const keep = current === '[' && Array.isArray(value) ? leadingComments(parseArray(src, entry.valueStart).leading) : [];
  return replaceSpan(src, entry.valueStart, entry.valueEnd, serialize(value, indent, keep));
}

/** Run the source as a CommonJS module in a sandbox and return module.exports. */
function evaluate(src, filename = 'profile.js') {
  const module = { exports: {} };
  vm.runInNewContext(src, { module, exports: module.exports }, { filename, timeout: 1000 });
  return structuredClone(module.exports); // plain objects of this realm, so deepEqual against require() holds
}

/** The value at a path in a plain object (undefined when missing). */
function getIn(obj, p) {
  return splitPath(p).reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

module.exports = { splitPath, setPath, getSpan, evaluate, serialize, getIn, parseObject, rootOpen, skipTrivia };
