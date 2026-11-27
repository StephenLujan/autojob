// Wiring test: `applicant.js show` reports the skills/languages/work-auth problems and
// the unknown-years gap. Uses a throwaway applicant folder only.
// Validates: Requirements 1.9, 2.1, 2.3, 3.8, 4.7, 4.10, 5.9, 9.2-9.4
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ID = 'zz-skills-split-test';
const DIR = path.join(ROOT, 'applicants', ID);

function profileSource(skills, extra = {}) {
  return 'module.exports = ' + JSON.stringify({
    firstName: 'Test', lastName: 'Person', email: 'test@example.com',
    resumeFile: 'resume.pdf',
    skills,
    languages: [{ language: 'French', type: 'self-assessed', level: 'expert' }],
    answers: { workAuthorized: true, requiresSponsorship: true, workAuthStatus: 'authorized' },
    commute: { mode: 'OFF' },
    search: { boards: [] },
    browser: { cdpPort: 59871 },
    ...extra,
  }, null, 2) + ';\n';
}

function runShow() {
  const r = spawnSync(process.execPath, ['scripts/applicant.js', 'show', ID], { cwd: ROOT, encoding: 'utf8' });
  const start = r.stdout.indexOf('{');
  assert.ok(start >= 0, `no JSON output: ${r.stdout} ${r.stderr}`);
  return JSON.parse(r.stdout.slice(start));
}

function withApplicant(src, fn) {
  assert.ok(!fs.existsSync(DIR), 'temp applicant folder already exists');
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(path.join(DIR, 'profile.js'), src);
    fn(path.join(DIR, 'profile.js'));
  } finally {
    fs.rmSync(DIR, { recursive: true, force: true });
  }
}

test('show reports bad skill, bad language, work-auth mismatch and unknown years', () => {
  const src = profileSource({
    paid: [
      { name: 'Cashiering', years: null, lastUsed: '2024' },
      { name: 'Baking', years: -3, lastUsed: '2022' },
    ],
    other: [],
  });
  withApplicant(src, () => {
    const res = runShow();
    const all = res.problems.join('\n');
    assert.match(all, /skills\.paid\[1\]\.years must be a non-negative number or null/);
    assert.match(all, /languages\[0\]\.level must be one of: basic, conversational, fluent/);
    assert.match(all, /answers\.workAuthStatus is "authorized", which expects requiresSponsorship: false/);
    assert.ok(res.unknownAskWhenNeeded.includes('skills.paid[0].years'), JSON.stringify(res.unknownAskWhenNeeded));
  });
});

test('show reports exactly one legacy problem for a flat-array profile and leaves profile.js unchanged', () => {
  const src = profileSource(['Customer service', 'Cooking'], { languages: [], answers: {} });
  withApplicant(src, file => {
    const before = fs.readFileSync(file);
    const res = runShow();
    const legacy = res.problems.filter(p => /Legacy skills shape/.test(p));
    assert.equal(legacy.length, 1, JSON.stringify(res.problems));
    assert.deepEqual(fs.readFileSync(file), before);
  });
});

test('temporary applicant folder is removed', () => {
  assert.ok(!fs.existsSync(DIR));
});
