// The browser harness itself: headless Chromium on a test port, a local page,
// and pw.js goto + read against them.
const test = require('node:test');
const assert = require('node:assert');
const H = require('./harness');

const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

test('pw.js goto and read work against a local page', { skip }, async (t) => {
  const repo = await H.makeRepo();
  assert.ok(repo.port >= H.PORT_MIN && repo.port <= H.PORT_MAX, `port ${repo.port} outside the test range`);
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/': '<html><body><h1>Harness page</h1><p>Hello from the test server.</p></body></html>' });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });

  const go = await H.runScript(repo.root, 'pw.js', ['goto', `${server.origin}/`]);
  assert.strictEqual(go.status, 0, go.stdout + go.stderr);
  assert.strictEqual(go.json.ok, true);
  assert.strictEqual(go.json.url, `${server.origin}/`);

  const read = await H.runScript(repo.root, 'pw.js', ['read']);
  assert.strictEqual(read.status, 0, read.stdout + read.stderr);
  assert.match(read.json.text, /Harness page/);
  assert.match(read.json.text, /Hello from the test server\./);
});
