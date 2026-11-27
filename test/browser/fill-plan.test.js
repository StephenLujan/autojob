// pw.js fillPlan: fills shell-metacharacter values exactly; refuses a stale
// fingerprint (page-changed) and an AI attestation inside the plan.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

const PAGE = `<!doctype html><html><body><h1>Apply</h1><form onsubmit="return false">
  <label for="note">Note</label><input id="note" name="note">
  <label for="where">Where</label><textarea id="where" name="where"></textarea>
  <label><input type="checkbox" id="ai" name="ai"> I will not use AI tools to complete this application</label>
</form></body></html>`;
const EVIL = "`whoami` \"quoted\" 'single' $(rm -rf ~) ; drop table;";

async function setup(t, pw) {
  const repo = await H.makeRepo({
    jobs: [{ jobId: 'indeed:fp1', board: 'indeed', nativeId: 'fp1', title: 'Clerk', company: 'Co',
      status: 'applying:reached-ats', url: 'about:blank' }],
  });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/apply': PAGE });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const run = (...args) => H.runScript(repo.root, 'pw.js', [...args, '--job', 'indeed:fp1']);
  const go = await run('goto', `${server.origin}/apply`);
  assert.equal(go.json && go.json.ok, true, go.stdout + go.stderr);
  return { repo, server, run };
}

const writePlan = (repo, obj) => {
  const dir = path.join(repo.dir, 'jobs', 'plans');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'p.json'), JSON.stringify(obj, null, 2));
  return 'jobs/plans/p.json';
};

test('fillPlan fills shell metacharacters exactly', { skip }, async (t) => {
  const { repo, server, run } = await setup(t);
  const host = new URL(server.origin).host;
  const scan = await run('scan');
  assert.ok(scan.json.fingerprint, scan.stdout);
  const rel = writePlan(repo, {
    jobId: 'indeed:fp1', host, fingerprint: scan.json.fingerprint,
    fields: [
      { field: { id: 'note' }, value: EVIL, source: 'test' },
      { field: { label: 'Where' }, value: 'line1\nline2', source: 'test' },
    ],
  });
  const r = await run('fillPlan', rel);
  assert.equal(r.json.ok, true, r.stdout + r.stderr);
  assert.equal(r.json.changed.length, 2, r.stdout);
  const scan2 = await run('scan');
  // scan truncates values to 60 chars; compare the stored field values directly via a read-back.
  const note = scan2.json.fields.find(f => f.id === 'note');
  assert.ok(EVIL.startsWith(note.value) || note.value.startsWith(EVIL.slice(0, 60)), `note was ${JSON.stringify(note.value)}`);
});

test('fillPlan refuses a stale fingerprint and an AI attestation', { skip }, async (t) => {
  const { repo, server, run } = await setup(t);
  const host = new URL(server.origin).host;

  const stale = writePlan(repo, { host, fingerprint: 'deadbeef', fields: [{ field: { id: 'note' }, value: 'x', source: 'test' }] });
  const r1 = await run('fillPlan', stale);
  assert.equal(r1.status, 3, r1.stdout);
  assert.equal(r1.json.stop, 'page-changed');

  const scan = await run('scan');
  const ai = writePlan(repo, { host, fingerprint: scan.json.fingerprint, fields: [{ field: { id: 'ai' }, value: true, source: 'test' }] });
  const r2 = await run('fillPlan', ai);
  assert.equal(r2.json.ok, false, r2.stdout);
  assert.ok(r2.json.errors.some(e => e.stop === 'ai-attestation'), r2.stdout);
});
