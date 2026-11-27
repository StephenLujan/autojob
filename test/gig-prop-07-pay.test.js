// Feature: gig-and-spam-filter, Property 7: Clear_Pay_Structure downgrades mill wording, and pairs with Gig_Wording, into `unverified`
// **Validates: Requirements 3.4, 3.5**
const test = require('node:test');
const assert = require('node:assert');
const ITER = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
const FILLER = ['alpha', 'beta', 'gamma', 'delta', 'office', 'team', 'remote', 'build', 'great', 'culture', 'apply', 'today', 'manager', 'report', 'and', 'the', 'with'];
const SPEC = {
  'ai-training-gig': {
    mill: ['unlimited earning potential', 'No prior AI experience required', 'Train the next generation AI', 'no interview, start today'],
    gig: ['AI training work paid per task', 'data annotation, paid per project'],
  },
  'gig-marketplace': {
    mill: ['Expert Opportunity', 'pay per task', 'UNLIMITED earning potential'],
    gig: ['bid on projects', 'Claim available tasks', 'sign up as an independent freelancer', 'freelance marketplace'],
  },
  'recruiter-spam': {
    mill: ['LINE / Telegram', 'line id: abc', 'no interview start today'],
    gig: ['talent pool', 'future openings', 'general resume collection', 'no specific role yet'],
  },
};
const PAY = ['$25/hr', '$20-$30 per hour', '$5 per task', '$500 per project', '$1,200 per project'];
const COMPANIES = ['Acme Widgets', 'Northwind Health', 'Globex LLC', 'Initech Inc', 'Stark Labs'];
const filler = n => Array.from({ length: n }, () => pick(FILLER)).join(' ');

function run(id, company, scannedText) {
  return require(`../scripts/filters/${id}.js`).classify({
    job: { jobId: 'indeed:x', title: 'T', company },
    scannedText, cardOnly: false, truncated: false, options: {},
  });
}
function layout(a, b) {
  const parts = [filler(rnd(5)), a, filler(rnd(4)), b, filler(rnd(5))];
  if (rnd(2)) parts.reverse();
  return parts.join(rnd(2) ? ' ' : '\n');
}
function check(id, v, wording, pay, ruleName, text) {
  assert.strictEqual(v.verdict, 'unverified', `${id}: ${v.verdict} for ${text}`);
  const q = rule => v.evidence.filter(e => e.rule === rule).map(e => e.quote);
  const wq = q(ruleName);
  assert.strictEqual(wq.length, 1, `${id}: missing ${ruleName} evidence for ${text}`);
  assert.ok(text.includes(wq[0]), `${id}: gig/mill quote not in text`);
  const pq = q('clear-pay-structure');
  assert.strictEqual(pq.length, 1, `${id}: missing pay evidence for ${text}`);
  assert.ok(text.includes(pq[0]) && pq[0].includes(pay.replace(/^\$/, '').split(/[ /-]/)[0]));
}

for (const id of Object.keys(SPEC)) {
  test(`Property 7: ${id} mill wording + Clear_Pay_Structure is unverified with mill and pay evidence`, () => {
    for (let i = 0; i < ITER; i++) {
      const mill = pick(SPEC[id].mill);
      const pay = pick(PAY);
      const text = layout(mill, pay);
      const v = run(id, pick(COMPANIES), text);
      check(id, v, mill, pay, 'strong-mill-wording', text);
    }
  });
  test(`Property 7: ${id} gig wording + Clear_Pay_Structure is unverified with gig and pay evidence`, () => {
    for (let i = 0; i < ITER; i++) {
      const gig = pick(SPEC[id].gig);
      const pay = pick(PAY);
      const text = layout(gig, pay);
      const v = run(id, pick(COMPANIES), text);
      check(id, v, gig, pay, `${id}-wording`, text);
    }
  });
}
