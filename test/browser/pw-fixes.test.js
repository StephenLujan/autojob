// pw.js fixes from the 2026-11-30 Workday / MWEJobs application, on local fixture pages only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

async function setup(t, routes, { profile = {}, privateData } = {}) {
  const repo = await H.makeRepo({
    profile,
    ...(privateData ? { privateData } : {}),
    jobs: [{ jobId: 'indeed:pf1', board: 'indeed', nativeId: 'pf1', title: 'Clerk', company: 'Co', status: 'applying:reached-ats', url: 'about:blank' }],
  });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer(routes);
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const run = (...args) => H.runScript(repo.root, 'pw.js', [...args, '--job', 'indeed:pf1']);
  return { repo, server, run, go: async p => { const r = await run('goto', `${server.origin}${p}`); assert.equal(r.json && r.json.ok, true, r.stdout + r.stderr); } };
}
const val = (scan, id) => (scan.json.fields.find(f => f.id === id) || {}).value || '';

// ── Bug 1 ────────────────────────────────────────────────────────────────────
const PHONE = `<!doctype html><html><body><h1>My Information</h1><form onsubmit="return false">
  <label for="cc">Country Phone Code*</label><input id="cc" name="countryPhoneCode">
  <label for="ph">Phone Number*</label><input id="ph" name="phoneNumber" value="(555) 555-0142">
  <label for="ext">Phone Extension</label><input id="ext" name="phoneExtension">
</form></body></html>`;
test('bug 1: fillKnown leaves country code and extension, and accepts a reformatted phone', { skip }, async (t) => {
  const { run, go } = await setup(t, { '/p': PHONE }, { profile: { phone: '555-555-0142' } });
  await go('/p');
  const r = await run('fillKnown');
  assert.equal(r.json.ok, true, r.stdout + r.stderr);
  const scan = await run('scan');
  assert.equal(val(scan, 'cc'), '', r.stdout);
  assert.equal(val(scan, 'ext'), '', r.stdout);
  assert.equal(val(scan, 'ph'), '(555) 555-0142');
  assert.ok(!r.json.left.some(l => /phone number/i.test(l.field)), r.stdout);
  assert.ok(r.json.filled.some(l => /phone number/i.test(l.field)), r.stdout);
});

// ── Bug 2 and 3 ──────────────────────────────────────────────────────────────
// Workday: a button dropdown backed by an aria-hidden <select>, and a checkbox hidden behind a visible label.
const WD = `<!doctype html><html><body><h1>Application Questions</h1><form onsubmit="return false">
  <div><label id="q1">Are you legally authorized to work in the United States?*</label>
    <button type="button" id="primaryQuestionnaire--abc123" aria-haspopup="listbox" aria-label="Are you legally authorized to work in the United States? Select One Required">Select One</button>
    <select aria-hidden="true" tabindex="-1" style="position:absolute;opacity:0;width:1px;height:1px"><option></option><option>Yes</option></select></div>
  <div><button type="button" id="personalInfoUS--gender" aria-haspopup="listbox" aria-label="Gender Select One Required">Select One</button>
    <select aria-hidden="true" tabindex="-1" style="position:absolute;opacity:0;width:1px;height:1px"><option></option><option>Female</option></select>
    <ul id="lb" role="listbox" hidden>
      <li role="option" id="o1">Female</li><li role="option" id="o2">Male</li></ul></div>
  <div><input type="checkbox" id="terms" style="opacity:0;position:absolute;width:24px;height:24px"><label for="terms">Yes, I have read and consent to the terms and conditions*</label></div>
</form>
<script>
 document.getElementById('personalInfoUS--gender').onclick = () => { document.getElementById('lb').hidden = false; };
 for (const o of document.querySelectorAll('#lb [role=option]')) o.onclick = () => { document.getElementById('personalInfoUS--gender').textContent = o.textContent; document.getElementById('lb').hidden = true; };
</script></body></html>`;
test('bug 2: fillKnown does not flag Workday button dropdowns as honeypots and reports them with their question', { skip }, async (t) => {
  const { run, go } = await setup(t, { '/wd': WD });
  await go('/wd');
  const r = await run('fillKnown');
  assert.equal(r.json.ok, true, r.stdout + r.stderr);
  assert.deepEqual(r.json.honeypots, [], r.stdout);
  assert.ok(r.json.left.some(l => /legally authorized to work/i.test(l.field) && l.id === 'primaryQuestionnaire--abc123'), r.stdout);
  assert.ok(r.json.left.some(l => /^Gender/i.test(l.field) && l.id === 'personalInfoUS--gender'), r.stdout);
  assert.ok(r.json.left.some(l => /terms and conditions/i.test(l.field)), r.stdout);
});
test('bug 3: comboPickReal "Male" chooses Male, not Female', { skip }, async (t) => {
  const { run, go } = await setup(t, { '/wd': WD });
  await go('/wd');
  const r = await run('comboPickReal', '#personalInfoUS--gender', 'Male');
  assert.equal(r.json.ok, true, r.stdout + r.stderr);
  const text = await run('read');
  assert.match(text.json.text, /Male\s*\n?/);
  const chosen = await run('probe', 'Male');
  assert.ok(chosen.json.matches.some(m => m.id === 'personalInfoUS--gender' && m.text === 'Male'), chosen.stdout);
});
const SEL = `<!doctype html><html><body><h1>S</h1>
  <label for="g">Gender</label><select id="g"><option value="">Select</option><option>Female</option><option>Non-binary</option></select>
  <button id="cb" role="combobox" aria-haspopup="listbox">Pick</button>
  <ul id="lb" role="listbox" hidden><li role="option">Female</li><li role="option">Non-binary</li></ul>
  <script>document.getElementById('cb').onclick = () => { document.getElementById('lb').hidden = false; };</script></body></html>`;
test('bug 3: selectOption and comboPick refuse a substring inside another word', { skip }, async (t) => {
  const { run, go } = await setup(t, { '/s': SEL });
  await go('/s');
  const r1 = await run('selectOption', 'Gender', 'Male');
  assert.equal(r1.json.ok, false, r1.stdout);
  const r2 = await run('comboPick', '#cb', 'Male');
  assert.equal(r2.json.ok, false, r2.stdout);
  const r3 = await run('comboPickReal', '#cb', 'Male');
  assert.equal(r3.json.ok, false, r3.stdout);
});

// ── Bug 4 ────────────────────────────────────────────────────────────────────
const HEAR = `<!doctype html><html><body><h1>Hear</h1><div id="grp">
  <button type="button" id="source--source" role="combobox" aria-haspopup="listbox" aria-label="How Did You Hear About Us? Select One Required">Select One</button>
  <input id="srch" style="display:none" aria-label="search">
  <ul id="pills"></ul><ul id="lb" role="listbox" hidden></ul></div>
<script>
 const wrong = location.search.includes('wrong'), typeOnly = location.search.includes('typeonly');
 const lb = document.getElementById('lb'), srch = document.getElementById('srch'), pills = document.getElementById('pills');
 let n = 0;
 const addPill = t => { const li = document.createElement('li'); li.id = 'pill-' + (++n); li.textContent = t; pills.appendChild(li); lb.hidden = true; };
 const show = names => { lb.innerHTML = ''; for (const nm of names) { const o = document.createElement('li'); o.setAttribute('role', 'option'); o.textContent = nm; o.onclick = () => addPill(wrong ? 'Indeed' : nm); lb.appendChild(o); } lb.hidden = false; };
 document.getElementById('source--source').onclick = () => { srch.style.display = 'block'; srch.focus(); if (!typeOnly) show(['Other', 'Indeed']); };
 srch.oninput = () => show(['Indeed']);
 srch.onkeydown = e => { if (e.key === 'Enter') addPill('Indeed'); };
</script></body></html>`;
test('bug 4: comboPickReal typeahead with no match is not ok and does not select an unintended option', { skip }, async (t) => {
  const { run, go } = await setup(t, { '/h': HEAR });
  await go('/h?typeonly=1');
  const r = await run('comboPickReal', '#source--source', 'Maryland');
  assert.equal(r.json.ok, false, r.stdout);
  assert.deepEqual(r.json.selected, [], r.stdout);
  const probe = await run('probe', 'Indeed');
  assert.ok(!probe.json.matches.some(m => /^pill-/.test(m.id)), probe.stdout);
});
test('bug 4: comboPickReal returns the selected pills and fails when the pick is not the requested option', { skip }, async (t) => {
  const good = await setup(t, { '/h': HEAR });
  await good.go('/h');
  const r = await good.run('comboPickReal', '#source--source', 'Other');
  assert.equal(r.json.ok, true, r.stdout);
  assert.deepEqual(r.json.selected, ['Other'], r.stdout);
  const bad = await setup(t, { '/h': HEAR });
  await bad.go('/h?wrong=1');
  const w = await bad.run('comboPickReal', '#source--source', 'Other');
  assert.equal(w.json.ok, false, w.stdout);
  assert.deepEqual(w.json.selected, ['Indeed'], w.stdout);
});

// ── Bug 5 ────────────────────────────────────────────────────────────────────
// A Telerik-style date: the hidden input only updates when the visible one is typed into by a user and blurred.
const RAD = `<!doctype html><html><body><h1>Record</h1>
  <input type="text" id="ctl_txtApplyDate_dateInput" class="riTextBox" name="d" value="11/30/2026" aria-label="Applied date">
  <input type="hidden" id="ctl_txtApplyDate" value="2026-11-30">
  <input type="text" id="other" aria-label="Other">
<script>
 const vis = document.getElementById('ctl_txtApplyDate_dateInput'), hid = document.getElementById('ctl_txtApplyDate');
 let typed = false;
 vis.addEventListener('keydown', e => { if (e.isTrusted) typed = true; });
 vis.addEventListener('blur', () => { const m = /^(\\d\\d)\\/(\\d\\d)\\/(\\d{4})$/.exec(vis.value); if (typed && m) hid.value = m[3] + '-' + m[1] + '-' + m[2]; });
</script></body></html>`;
test('bug 5: fill types like a user so a Telerik date commits, and reports the committed value', { skip }, async (t) => {
  const { run, go } = await setup(t, { '/r': RAD });
  await go('/r');
  const r = await run('fill', '#ctl_txtApplyDate_dateInput', '12/01/2026');
  assert.equal(r.json.ok, true, r.stdout + r.stderr);
  assert.equal(r.json.committed, '2026-12-01', r.stdout);
  assert.equal(r.json.visible, '12/01/2026', r.stdout);
});
test('bug 5: fillPlan types a Telerik date too', { skip }, async (t) => {
  const { repo, server, run, go } = await setup(t, { '/r': RAD });
  await go('/r');
  const scan = await run('scan');
  const dir = path.join(repo.dir, 'jobs', 'plans'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'd.json'), JSON.stringify({ host: new URL(server.origin).host, fingerprint: scan.json.fingerprint,
    fields: [{ field: { id: 'ctl_txtApplyDate_dateInput' }, value: '12/02/2026', source: 'test' }] }));
  const r = await run('fillPlan', 'jobs/plans/d.json');
  assert.equal(r.json.ok, true, r.stdout);
  assert.equal(r.json.committed && r.json.committed['ctl_txtApplyDate_dateInput'], '2026-12-02', r.stdout);
});

// ── Bug 6 ────────────────────────────────────────────────────────────────────
test('bug 6: an unknown flag is an error and nothing is clicked', { skip }, async (t) => {
  const { run, go } = await setup(t, { '/c': `<!doctype html><html><head><title>idle</title></head><body><a id="t" href="#" onclick="document.title='CLICKED';return false">Today</a></body></html>` });
  await go('/c');
  const r = await run('clickSelector', '#t', '--dry-run');
  assert.equal(r.json.ok, false, r.stdout);
  assert.match(r.json.error, /unknown flag.*--dry-run/i);
  assert.notEqual(r.status, 0);
  const u = await run('url');
  assert.equal(u.json.title, 'idle');
});

// ── Bug 7 ────────────────────────────────────────────────────────────────────
const JOBS = `<!doctype html><html><body><h1>Work</h1><form onsubmit="return false">
  <label for="jt1">Job Title*</label><input id="jt1"><label for="jt2">Job Title*</label><input id="jt2"></form></body></html>`;
test('bug 7: fill accepts an #id and fillPlan accepts a path relative to the repo root', { skip }, async (t) => {
  const { repo, server, run, go } = await setup(t, { '/j': JOBS });
  await go('/j');
  const r = await run('fill', '#jt2', 'Analyst');
  assert.equal(r.json.ok, true, r.stdout + r.stderr);
  let scan = await run('scan');
  assert.equal(val(scan, 'jt2'), 'Analyst');
  assert.equal(val(scan, 'jt1'), '');
  const dir = path.join(repo.dir, 'jobs', 'plans'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'x.json'), JSON.stringify({ host: new URL(server.origin).host, fingerprint: scan.json.fingerprint,
    fields: [{ field: { id: 'jt1' }, value: 'Clerk', source: 'test' }] }));
  const p = await run('fillPlan', 'applicants/fixture/jobs/plans/x.json');
  assert.equal(p.json.ok, true, p.stdout);
  scan = await run('scan');
  assert.equal(val(scan, 'jt1'), 'Clerk');
});
