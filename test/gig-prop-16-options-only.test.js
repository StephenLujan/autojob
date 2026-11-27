// Feature: gig-and-spam-filter, Property 16: A Gig_Filter's Verdict depends only on its classify input
// **Validates: Requirements 9.7, 11.1, 11.2**
const test = require('node:test');
const assert = require('node:assert');
const Context = require('../scripts/lib/context');
const Applicant = require('../scripts/lib/applicant');
const FILTER_IDS = ['ai-training-gig', 'gig-marketplace', 'recruiter-spam'];
const ITERATIONS = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = arr => arr[rnd(arr.length)];
const FILLER = ['software', 'engineer', 'remote', 'team', 'senior', 'nurse', 'Baltimore', 'benefits', 'reports'];
const SNIPPETS = [
  'AI training work, paid at a rate per task', 'data annotation paid per project',
  'bid on projects', 'claim available tasks', 'sign up as an independent contractor',
  'join our talent pool', 'future openings', 'general resume collection',
  '$25/hr', '$5 per task', 'contract position', 'part-time hours',
  'earn money from home, no experience needed', 'work from home and set your own hours',
  'we are always hiring', 'unlimited earning potential',
];
const COMPANIES = ['Acme Corp', 'Northwind Health', 'Globex LLC', 'Initech Inc', 'Stark Labs', ''];
const words = n => Array.from({ length: n }, () => pick(FILLER)).join(' ');
function makeInput() {
  const parts = [words(1 + rnd(4))];
  for (let i = rnd(4); i > 0; i--) parts.push(pick(SNIPPETS));
  const options = {};
  if (rnd(2)) options.denyCompanies = [pick(COMPANIES.slice(0, 5))];
  if (rnd(2)) options.allowCompanies = [pick(COMPANIES.slice(0, 5))];
  return {
    job: { jobId: `x:${rnd(1e6)}`, title: words(2), company: pick(COMPANIES), location: words(1) },
    scannedText: parts.sort(() => Math.random() - 0.5).join(pick(['. ', ', ', '\n'])),
    cardOnly: rnd(4) === 0,
    truncated: rnd(4) === 0,
    options,
  };
}
const randomProfile = () => ({
  search: {
    employment: Array.from({ length: rnd(4) }, () => pick(['full-time', 'part-time', 'contract', 'gig', 'temp'])),
    avoid: Array.from({ length: rnd(4) }, () => pick(COMPANIES)),
  },
});

for (const id of FILTER_IDS) {
  test(`Property 16: ${id} verdict depends only on its classify input`, () => {
    const filter = require(`../scripts/filters/${id}`);
    const saved = {
      getContext: Context.getContext,
      loadProfile: Applicant.loadProfile,
      resolveApplicantId: Applicant.resolveApplicantId,
      argv: process.argv,
    };
    const boom = () => { throw new Error('context must not be consulted by classify'); };
    try {
      for (let i = 0; i < ITERATIONS; i++) {
        const input = makeInput();
        const baseline = filter.classify({ ...input });
        Context.getContext = boom;
        Applicant.loadProfile = boom;
        Applicant.resolveApplicantId = boom;
        process.argv = ['node', 'x', ...Array.from({ length: rnd(4) }, () => pick(['--applicant', 'nobody', '--skip', 'foo']))];
        let again;
        try {
          again = filter.classify({ ...input, profile: randomProfile() });
        } finally {
          Context.getContext = saved.getContext;
          Applicant.loadProfile = saved.loadProfile;
          Applicant.resolveApplicantId = saved.resolveApplicantId;
          process.argv = saved.argv;
        }
        assert.deepStrictEqual(again, baseline, `${id}: verdict changed with surrounding state`);
      }
    } finally {
      Context.getContext = saved.getContext;
      Applicant.loadProfile = saved.loadProfile;
      Applicant.resolveApplicantId = saved.resolveApplicantId;
      process.argv = saved.argv;
    }
  });
}
