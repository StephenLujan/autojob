// Tests for `applicant.js show` (run as a real process against a throwaway copy
// of scripts/ with a temp applicant, so the real applicants/ is never touched)
// and for validateCommute.
// Validates: Requirements 11.14, 14.4, 14.5
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const A = require('../scripts/lib/applicant');

const REPO = path.resolve(__dirname, '..');

function makeRepo(profile, { catalogueText, onlyFeedBoards } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'applicant-show-'));
  fs.cpSync(path.join(REPO, 'scripts'), path.join(root, 'scripts'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(root, 'node_modules'), 'dir');
  const dir = path.join(root, 'applicants', 'fixture');
  fs.mkdirSync(path.join(dir, 'jobs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'profile.js'),
    `module.exports = ${JSON.stringify({ firstName: 'T', lastName: 'U', resumeFile: 'r.pdf', ...profile })};\n`);
  if (catalogueText !== undefined) {
    fs.mkdirSync(path.join(root, 'scripts', 'lib', 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'scripts', 'lib', 'data', 'employer-catalogue.json'), catalogueText);
  }
  if (onlyFeedBoards) {
    const bdir = path.join(root, 'scripts', 'boards');
    for (const f of fs.readdirSync(bdir)) {
      if (!f.endsWith('.js') || f.startsWith('_')) continue;
      if (require(path.join(REPO, 'scripts', 'boards', f)).kind !== 'feed') fs.rmSync(path.join(bdir, f));
    }
  }
  return root;
}

function show(root, extra = []) {
  const env = { ...process.env };
  delete env.AUTOJOB_APPLICANT;
  const r = spawnSync(process.execPath,
    [path.join(root, 'scripts', 'applicant.js'), 'show', 'fixture', ...extra],
    { cwd: root, env, encoding: 'utf8' });
  assert.ok(r.stdout, `show produced no output (status ${r.status}): ${r.stderr}`);
  return JSON.parse(r.stdout);
}

const has = (problems, re) => problems.some(p => re.test(p));

test('show appends employer and commute problems', () => {
  const root = makeRepo({
    commute: { mode: 'OFF', requireStreetAddress: 'yes' },
    search: { employers: [{ type: 'nonsense', slug: 'x', company: 'X' }] },
  });
  const out = show(root);
  assert.ok(has(out.problems, /requireStreetAddress/), JSON.stringify(out.problems));
  assert.ok(has(out.problems, /search\.employers\[0\]/), JSON.stringify(out.problems));
  assert.strictEqual(out.ok, false);
});

test('show handles a broken catalogue without crashing', () => {
  const root = makeRepo({ commute: { mode: 'OFF' }, search: {} }, { catalogueText: '{not json' });
  const out = show(root);
  assert.ok(has(out.problems, /catalogue is broken/i), JSON.stringify(out.problems));
});

test('show classifies unknown, feed and browser ids in search.boards', () => {
  const browserId = require('../scripts/lib/boards').browserBoards()[0].id;
  const feedId = require('../scripts/lib/boards').feedBoards()[0].id;
  const out = show(makeRepo({
    commute: { mode: 'OFF' },
    search: { boards: ['no-such-board', feedId, browserId] },
  }));
  const unknown = out.problems.filter(p => /unknown board/.test(p));
  assert.strictEqual(unknown.length, 1);
  assert.match(unknown[0], /no-such-board/);
  const listed = unknown[0].match(/unknown board\(s\): (.*?)\. Available/)[1];
  assert.strictEqual(listed, 'no-such-board');
  const feedProblems = out.problems.filter(p => /lists feed board/.test(p));
  assert.strictEqual(feedProblems.length, 1);
  assert.ok(feedProblems[0].includes(feedId));
  assert.ok(!feedProblems[0].includes(browserId));
  assert.ok(!out.problems.some(p => p.includes('lists feed board') && p.includes('no-such-board')));
  assert.deepStrictEqual(out.boards.enabled, [browserId]);
});

test('boards.available and boards.feed split by kind', () => {
  const out = show(makeRepo({ commute: { mode: 'OFF' }, search: {} }));
  const B = require('../scripts/lib/boards');
  assert.deepStrictEqual(out.boards.available.map(s => s.split(' ')[0]), B.browserBoards().map(b => b.id));
  assert.deepStrictEqual(out.boards.feed.map(s => s.split(' ')[0]), B.feedBoards().map(b => b.id));
  assert.ok(out.boards.feed.length > 0 && out.boards.available.length > 0);
});

test('boards.available is empty and boards.feed holds everything when all boards are feed boards', () => {
  const out = show(makeRepo({ commute: { mode: 'OFF' }, search: { boards: ['greenhouse'] } }, { onlyFeedBoards: true }));
  assert.deepStrictEqual(out.boards.available, []);
  assert.deepStrictEqual(out.boards.enabled, []);
  assert.ok(out.boards.feed.length >= 1);
  assert.ok(out.problems.some(p => /lists feed board/.test(p)));
  assert.ok(!out.problems.some(p => /unknown board/.test(p)));
});

test('show prints health only by default; --full adds the profile summary', () => {
  const root = makeRepo({ commute: { mode: 'OFF', origin: '1 Main St' }, search: { titles: ['Cook'] }, policies: { submit: 'approve-each', eeo: 'decline' } });
  const health = show(root);
  for (const k of ['policies', 'commute', 'search', 'folder', 'resume', 'name']) assert.ok(!(k in health), `${k} printed without --full`);
  for (const k of ['ok', 'applicant', 'problems', 'boards', 'secrets', 'cdpPort', 'jobsTracked', 'unknownAskWhenNeeded']) assert.ok(k in health, `${k} missing`);
  const full = show(root, ['--full']);
  assert.deepEqual(full.policies, { submit: 'approve-each', eeo: 'decline' });
  assert.deepEqual(full.search, { titles: ['Cook'] });
  assert.equal(full.commute.mode, 'OFF');
  assert.equal(full.name, 'T U');
  assert.deepEqual(full.problems, health.problems);
});
function writePrivate(root, data) {
  fs.writeFileSync(path.join(root, 'applicants', 'fixture', 'private.js'), `module.exports = ${JSON.stringify(data)};\n`);
}

test('eeo answer: null private.eeoAnswers keys are listed as ask-when-needed', () => {
  const root = makeRepo({ commute: { mode: 'OFF' }, policies: { eeo: 'answer' } });
  writePrivate(root, { eeoAnswers: { gender: 'Female', race: null, hispanicLatino: null, veteran: null, disability: null } });
  const out = show(root);
  assert.ok(out.unknownAskWhenNeeded.includes('private.eeoAnswers.race'), JSON.stringify(out.unknownAskWhenNeeded));
  assert.ok(!out.unknownAskWhenNeeded.includes('private.eeoAnswers.gender'), 'a filled key is not listed');
  assert.ok(!out.problems.some(p => /eeoAnswers/.test(p)), 'no problem when the legacy profile block is absent');
});

test('eeo decline: private.eeoAnswers keys are not listed', () => {
  const root = makeRepo({ commute: { mode: 'OFF' }, policies: { eeo: 'decline' } });
  writePrivate(root, { eeoAnswers: { gender: null, race: null, hispanicLatino: null, veteran: null, disability: null } });
  const out = show(root);
  assert.ok(!out.unknownAskWhenNeeded.some(k => k.startsWith('private.eeoAnswers.')), JSON.stringify(out.unknownAskWhenNeeded));
});

test('legacy policies.eeoAnswers with non-null values is a problem', () => {
  const root = makeRepo({ commute: { mode: 'OFF' }, policies: { eeo: 'decline', eeoAnswers: { gender: 'Female', race: null, hispanicLatino: null, veteran: null, disability: null } } });
  const out = show(root);
  assert.ok(has(out.problems, /Move policies\.eeoAnswers to private\.js/), JSON.stringify(out.problems));
  // The legacy block is never listed as "ask".
  assert.ok(!out.unknownAskWhenNeeded.some(k => k.startsWith('policies.eeoAnswers.')));
});

test('validateCommute: boolean, non-boolean and absent', () => {
  assert.deepStrictEqual(A.validateCommute({ commute: { requireStreetAddress: true } }), []);
  assert.deepStrictEqual(A.validateCommute({ commute: { requireStreetAddress: false } }), []);
  for (const bad of ['true', 1, 0, null, {}, []]) {
    const p = A.validateCommute({ commute: { requireStreetAddress: bad } });
    assert.strictEqual(p.length, 1, `value ${JSON.stringify(bad)}`);
    assert.match(p[0], /commute\.requireStreetAddress/);
  }
  assert.deepStrictEqual(A.validateCommute({ commute: {} }), []);
  assert.deepStrictEqual(A.validateCommute({}), []);
  assert.deepStrictEqual(A.validateCommute(undefined), []);
});
