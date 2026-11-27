// Tests for screen_jobs.js --skip with the gig filters, run as a real process
// against a throwaway copy of the repo's scripts/ and a temp-dir applicant.
// The real applicants/ folder is never read or written: scripts/lib/applicant.js
// resolves applicants relative to its own location, so the copy gets its own.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');
const GIG_IDS = ['ai-training-gig', 'gig-marketplace', 'recruiter-spam'];
const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];

/** Temp "repo": copy of scripts/, symlinked node_modules, and one applicant "fixture". */
function makeRepo(filters) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gig-skip-'));
  fs.cpSync(path.join(REPO, 'scripts'), path.join(root, 'scripts'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(root, 'node_modules'), 'dir');
  const dir = path.join(root, 'applicants', 'fixture');
  fs.mkdirSync(path.join(dir, 'jobs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'profile.js'),
    `module.exports = { search: { filters: ${JSON.stringify(filters)} } };\n`);
  return {
    root,
    jobsFile: path.join(dir, 'jobs', 'jobs.json'),
    logFile: path.join(dir, 'jobs', 'apply_log.json'),
  };
}

function runSkip(repo, extra = []) {
  const env = { ...process.env };
  delete env.AUTOJOB_APPLICANT;
  const r = spawnSync(process.execPath,
    [path.join(repo.root, 'scripts', 'screen_jobs.js'), '--applicant', 'fixture', ...extra],
    { cwd: repo.root, env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `screen_jobs.js failed: ${r.stderr}\n${r.stdout}`);
  return r;
}

const readJson = (f, fallback) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fallback);

// Card text that no gig filter can flag: no denylisted company, no strong mill phrase.
// Some of it triggers gig wording (unverified); some is clean (clear or unverified).
const COMPANIES = ['Acme Corp', 'Harbor Health', 'Northwind Logistics', 'Blue Ridge Bakery', 'City of Baltimore', ''];
const TITLES = ['Cashier', 'Data Entry Clerk', 'Machine Learning Engineer', 'Warehouse Associate', 'Barista'];
const CARD_TEXT = [
  'Full-time role with benefits and a fixed salary.',
  'Bid on projects that match your skills and set your own schedule.',
  'Sign up as an independent contractor on our freelance marketplace.',
  'Claim tasks whenever you like.',
  'AI training work, paid $20 per task.',
  'Join our talent pool for future openings.',
  'We collect resumes for no specific role.',
  'Contract position, part-time, temporary coverage.',
  'Earn $25 per hour reviewing data.',
  '',
];
const STATUSES = ['new', 'new', 'new', 'shortlisted', 'applied', 'skipped', 'expired', 'failed-abandoned'];

// Feature: gig-and-spam-filter, Property 9: Skip mode never changes status for gig-filter-only clear/unverified jobs
// Validates: Requirements 4.2
test('Property 9: --skip leaves status unchanged when no gig filter flags the job', () => {
  const RUNS = 6;
  const JOBS_PER_RUN = 25; // 150 randomized jobs in total
  let total = 0;
  let sawUnverified = false;
  for (let run = 0; run < RUNS; run++) {
    const filters = GIG_IDS.filter(() => rnd(2));
    if (!filters.length) filters.push(pick(GIG_IDS));
    const repo = makeRepo(filters);
    try {
      const jobs = [];
      for (let n = 0; n < JOBS_PER_RUN; n++) {
        jobs.push({
          jobId: `indeed:r${run}n${n}x${rnd(1e6)}`,
          board: 'indeed',
          title: pick(TITLES),
          company: pick(COMPANIES),
          location: 'Baltimore, MD',
          cardText: pick(CARD_TEXT),
          status: pick(STATUSES),
        });
      }
      fs.writeFileSync(repo.jobsFile, JSON.stringify(jobs, null, 2));

      // --all so jobs of every open status are screened too, not just `new`.
      runSkip(repo, ['--all', '--skip']);

      const after = readJson(repo.jobsFile, []);
      assert.strictEqual(after.length, jobs.length);
      for (const before of jobs) {
        const now = after.find(j => j.jobId === before.jobId);
        assert.ok(now, `${before.jobId} still present`);
        const verdicts = Object.entries(now.screen || {}).filter(([id]) => filters.includes(id)).map(([, v]) => v.verdict);
        if (verdicts.includes('flagged')) continue; // outside this property
        assert.strictEqual(now.status, before.status, `${before.jobId} (${verdicts}) status changed`);
        if (verdicts.includes('unverified')) sawUnverified = true;
        total++;
      }
      assert.deepStrictEqual(readJson(repo.logFile, []), [], 'no status events logged');
    } finally {
      fs.rmSync(repo.root, { recursive: true, force: true });
    }
  }
  assert.ok(total >= 100, `checked ${total} jobs`);
  assert.ok(sawUnverified, 'generator produced at least one unverified verdict');
});

// ---- Task 5.2: integration tests (Requirements 1.2, 1.3, 4.2, 13.6, 13.7, 13.9) ----
const Filters = require('../scripts/lib/filters');

// Per filter: a card that is flagged (denylisted employer or strong mill phrase) and a
// card that is only unverified (gig wording from an unlisted, identifiable employer).
const CASES = {
  'ai-training-gig': {
    flagged: { company: 'DataAnnotation', cardText: 'Help us evaluate AI models.' },
    unverified: { company: 'Harbor Health', cardText: 'AI training work, paid $20 per task.' },
  },
  'gig-marketplace': {
    flagged: { company: 'Twine', cardText: 'Remote freelance work.' },
    unverified: { company: 'Harbor Health', cardText: 'Bid on projects that match your skills.' },
  },
  'recruiter-spam': {
    flagged: { company: 'Acme Corp', cardText: 'Contact us on Line / Telegram to apply.' },
    unverified: { company: 'Harbor Health', cardText: 'Join our talent pool for future openings.' },
  },
};

function fixtureJobs(id, tag) {
  const mk = (kind) => ({
    jobId: `indeed:${tag}-${id}-${kind}`,
    board: 'indeed',
    title: 'Associate',
    location: 'Baltimore, MD',
    status: 'new',
    ...CASES[id][kind],
  });
  return [mk('flagged'), mk('unverified')];
}

for (const id of GIG_IDS) {
  test(`--skip with ${id} alone skips only the flagged job and runs only that filter`, () => {
    const repo = makeRepo([id]);
    try {
      // Filters.enabledFor resolves exactly this one filter for the applicant.
      assert.deepStrictEqual(Filters.enabledFor({ search: { filters: [id] } }).map(f => f.id), [id]);

      const [flagged, unverified] = fixtureJobs(id, 'a');
      fs.writeFileSync(repo.jobsFile, JSON.stringify([flagged, unverified], null, 2));
      runSkip(repo, ['--skip']);

      const after = readJson(repo.jobsFile, []);
      const f = after.find(j => j.jobId === flagged.jobId);
      const u = after.find(j => j.jobId === unverified.jobId);
      assert.strictEqual(f.screen[id].verdict, 'flagged');
      assert.ok(f.screen[id].evidence.length > 0);
      assert.strictEqual(f.status, 'skipped');
      assert.strictEqual(u.screen[id].verdict, 'unverified');
      assert.strictEqual(u.status, 'new');
      // Only the enabled filter ran: no other filter's key was written.
      assert.deepStrictEqual(Object.keys(f.screen), [id]);
      assert.deepStrictEqual(Object.keys(u.screen), [id]);
    } finally {
      fs.rmSync(repo.root, { recursive: true, force: true });
    }
  });
}

test('with all three gig filters enabled, --skip skips only flagged jobs and every filter writes its key', () => {
  const repo = makeRepo(GIG_IDS);
  try {
    assert.deepStrictEqual(Filters.enabledFor({ search: { filters: GIG_IDS } }).map(f => f.id), GIG_IDS);
    // One flagged (ai-training-gig) job and one job that is only unverified under every filter.
    const flagged = { ...fixtureJobs('ai-training-gig', 'b')[0] };
    const unverified = {
      jobId: 'indeed:b-only-unverified', board: 'indeed', title: 'Associate', company: 'Harbor Health',
      location: 'Baltimore, MD', status: 'new',
      cardText: 'Bid on projects. Join our talent pool for future openings. AI training work, paid $20 per task.',
    };
    fs.writeFileSync(repo.jobsFile, JSON.stringify([flagged, unverified], null, 2));
    runSkip(repo, ['--skip']);

    const after = readJson(repo.jobsFile, []);
    const f = after.find(j => j.jobId === flagged.jobId);
    const u = after.find(j => j.jobId === unverified.jobId);
    assert.strictEqual(f.screen['ai-training-gig'].verdict, 'flagged');
    assert.strictEqual(f.status, 'skipped');
    assert.deepStrictEqual(Object.keys(u.screen).sort(), [...GIG_IDS].sort());
    for (const id of GIG_IDS) assert.strictEqual(u.screen[id].verdict, 'unverified', id);
    assert.strictEqual(u.status, 'new');
  } finally {
    fs.rmSync(repo.root, { recursive: true, force: true });
  }
});
