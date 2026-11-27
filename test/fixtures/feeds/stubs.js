// Shared fetchImpl stubs for the feed board tests. Each stub records its calls.
const fs = require('fs');
const path = require('path');

const fixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'));

function makeRes({ status = 200, body, headers = {}, jsonThrows = false } = {}) {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: k => (h[String(k).toLowerCase()] ?? null) },
    json: async () => { if (jsonThrows) throw new SyntaxError('Unexpected token'); return body; },
  };
}

function stub(impl) {
  const calls = [];
  const fn = async (url, opts) => { calls.push({ url, opts }); return impl(url, opts); };
  fn.calls = calls;
  return fn;
}

const respond = (opts) => stub(async () => makeRes(opts));
const throwing = (msg = 'getaddrinfo ENOTFOUND') => stub(async () => { throw new TypeError(msg); });
const neverResolves = () => stub(() => new Promise(() => {}));

module.exports = { fixture, makeRes, stub, respond, throwing, neverResolves };
