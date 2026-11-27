// pw.js upload: files outside the applicant folder and the applicant's .env are
// refused with stop upload-outside (exit 3); the resume uploads.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const H = require('./harness');

const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';
const PAGE = `<!doctype html><html><body><h1>Upload</h1>
<label for="cv">Resume</label><input id="cv" type="file">
</body></html>`;

test('upload refuses outside and private files and uploads the resume', { skip }, async (t) => {
  const repo = await H.makeRepo({ env: { ATS_PASSWORD: 'Upload-Test-Pass-1' } });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/apply': PAGE });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });

  const go = await H.runScript(repo.root, 'pw.js', ['goto', `${server.origin}/apply`]);
  assert.strictEqual(go.json && go.json.ok, true, go.stdout + go.stderr);

  const refused = [
    '../../etc/hostname',
    path.join('applicants', 'fixture', '..', '..', 'scripts', 'pw.js'),
    path.join(repo.dir, '.env'),
    path.join(repo.dir, 'private.js'),
  ];
  for (const file of refused) {
    const r = await H.runScript(repo.root, 'pw.js', ['upload', file]);
    if (file === refused[0] && r.json && /file not found/.test(r.json.error || '')) continue; // no /etc/hostname on this machine
    assert.strictEqual(r.status, 3, `${file}: ${r.stdout}${r.stderr}`);
    assert.strictEqual(r.json.stop, 'upload-outside', `${file}: ${r.stdout}`);
    assert.ok(!r.stdout.includes('Upload-Test-Pass-1'));
  }
  const scanBefore = await H.runScript(repo.root, 'pw.js', ['scan']);
  assert.strictEqual(scanBefore.json.fields.find(f => f.id === 'cv').value || '', '', 'a refused file reached the input');

  const ok = await H.runScript(repo.root, 'pw.js', ['upload']);
  assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
  assert.strictEqual(ok.json.ok, true, ok.stdout);
  assert.strictEqual(ok.json.uploaded, 'resume.pdf');
  const scan = await H.runScript(repo.root, 'pw.js', ['scan']);
  assert.match(scan.json.fields.find(f => f.id === 'cv').value, /resume\.pdf$/);
});
