// Feature: posting-text-screening, Property 19: A skip note names the triggering filter and its first quote
// Validates: Requirements 10.3
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Screening = require('../scripts/lib/screening');
const S = require('../scripts/lib/jobstore');
const ITER = 150;
const rnd = n => Math.floor(Math.random() * n);
const ALPHA = 'abcdefghijklmnopqrstuvwxyz ABCXYZ0123456789:;,.-_/\\"\'%$()[]é';
const rstr = (min, max) => { let s = ''; for (let i = min + rnd(max - min + 1); i > 0; i--) s += ALPHA[rnd(ALPHA.length)]; return s; };
const word = () => 'w' + rstr(2, 10).trim().replace(/\s+/g, '_');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop19-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  return { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
}

// Stub filter with fixed per-job behaviour: flagged with the given evidence quotes, or a non-flag verdict.
function stubFilter(id, plan) {
  return {
    id,
    classify({ job }) {
      const p = plan.get(job.jobId);
      if (p) return { verdict: 'flagged', evidence: p.map(quote => ({ quote, rule: id })) };
      return { verdict: Math.random() < 0.5 ? 'clear' : 'unverified', evidence: [] };
    },
  };
}

test('Property 19: skip note names a flagging filter and that filter\'s first quote', () => {
  for (let i = 0; i < ITER; i++) {
    const paths = setup();
    try {
      const nJobs = 1 + rnd(6);
      const jobs = [];
      const titles = new Map();
      for (let n = 0; n < nJobs; n++) {
        const jobId = `indeed:j${n}x${rnd(1e6)}`;
        // The title is made of random pieces; quotes are drawn from it so they verify against the card text.
        const title = `${word()} ${word()} ${word()} ${rstr(0, 8)}`.trim();
        titles.set(jobId, title);
        for (let c = 1 + rnd(2); c > 0; c--) {
          const rec = { jobId, board: 'indeed', title, company: 'Co' };
          if (rnd(2)) rec.status = 'new';
          jobs.push(rec);
        }
      }
      const ids = [...titles.keys()];
      const filters = [];
      const plans = []; // per filter: jobId -> quotes
      for (let f = 0; f < 1 + rnd(4); f++) {
        const plan = new Map();
        for (const id of ids) {
          if (rnd(2)) continue;
          const t = titles.get(id);
          const a = rnd(t.length);
          const first = t.slice(a, a + 1 + rnd(t.length - a));
          if (first === '') continue;
          const quotes = [first];
          for (let k = rnd(3); k > 0; k--) quotes.push(rnd(2) ? t.slice(0, 1 + rnd(t.length)) : rstr(1, 12));
          plan.set(id, quotes);
        }
        plans.push(plan);
        filters.push(stubFilter(`f${f}_${rstr(0, 4).replace(/\W/g, '')}`, plan));
      }
      for (const j of S.uniqueJobs(jobs)) Screening.screenJob(paths, jobs, j, filters);
      S.saveJobs(paths, jobs);

      const picks = Screening.applySkips(paths, jobs, jobs, filters, { skip: true });
      let log = [];
      try { log = JSON.parse(fs.readFileSync(paths.applyLog, 'utf8')); } catch { /* no skips */ }

      for (const id of ids) {
        const flaggers = filters.map((f, k) => ({ f, quotes: plans[k].get(id) })).filter(x => x.quotes);
        const recs = jobs.filter(j => j.jobId === id);
        if (!flaggers.length || !recs.every(j => S.statusOf(j) === 'skipped')) continue;
        // Candidate notes: filter id and the first quote of that same filter.
        const candidates = flaggers.map(x => `filter ${x.f.id}: ${x.quotes[0]}`);
        const entries = log.filter(e => e.jobId === id && e.to === 'skipped');
        assert.strictEqual(entries.length, 1, `${id}: one skip log entry`);
        const notes = [entries[0].note, ...recs.map(j => j.statusNote), picks.find(p => p.jobId === id).note];
        for (const note of notes) {
          assert.strictEqual(typeof note, 'string');
          assert.ok(candidates.some(c => note === c || note.includes(c)),
            `${id}: note ${JSON.stringify(note)} matches none of ${JSON.stringify(candidates)}`);
        }
      }
      // Every job that some filter flagged was actually skipped here (all were status new/unset).
      const flaggedIds = ids.filter(id => plans.some(p => p.has(id)));
      for (const id of flaggedIds) {
        const recs = jobs.filter(j => j.jobId === id);
        assert.ok(recs.every(j => S.statusOf(j) === 'skipped'), `${id} should be skipped`);
      }
    } finally {
      fs.rmSync(paths.dir, { recursive: true, force: true });
    }
  }
});
