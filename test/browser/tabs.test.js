// pw.js with two real tabs: a page-changing action without --tab stops with
// choose-tab (exit 3); read-only actions and --tab work; keepOnly clears it.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

const PAGE_A = `<!doctype html><html><body><h1>Form A</h1>
<a id="open" href="/b" target="_blank">Open B</a>
<button id="go" onclick="document.title='clicked'">Continue</button>
</body></html>`;
const PAGE_B = '<!doctype html><html><body><h1>Page B</h1><button>Continue</button></body></html>';

test('two tabs: click needs --tab; scan does not; keepOnly leaves one tab', { skip }, async t => {
  const repo = await H.makeRepo();
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/a': PAGE_A, '/b': PAGE_B });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const pw = (...args) => H.runScript(repo.root, 'pw.js', args);

  const go = await pw('goto', `${server.origin}/a`);
  assert.equal(go.json && go.json.ok, true, go.stdout + go.stderr);
  const opened = await pw('clickReal', '#open');
  assert.equal(opened.json.ok, true, opened.stdout + opened.stderr);
  assert.ok(opened.json.newTabs && opened.json.newTabs.some(u => u.endsWith('/b')), opened.stdout);

  const refused = await pw('click', 'Continue');
  assert.equal(refused.status, 3, refused.stdout + refused.stderr);
  assert.equal(refused.json.stop, 'choose-tab');
  assert.deepEqual(refused.json.tabs.map(u => new URL(u).pathname).sort(), ['/a', '/b']);

  const scan = await pw('scan');
  assert.equal(scan.json.ok, true, scan.stdout);

  const tabbed = await pw('click', 'Continue', '--tab', '/a');
  assert.equal(tabbed.status, 0, tabbed.stdout + tabbed.stderr);
  assert.equal(tabbed.json.clicked, 'Continue');
  const url = await pw('url', '--tab', '/a');
  assert.equal(url.json.title, 'clicked');

  const kept = await pw('keepOnly', '/a');
  assert.equal(kept.json.ok, true);
  const after = await pw('click', 'Continue');
  assert.equal(after.json.ok, true, after.stdout);
});
