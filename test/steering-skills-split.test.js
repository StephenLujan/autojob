'use strict';
// Steering wording checks for the skills split.
// Validates: Requirements 6.2, 6.8, 7.1, 7.5, 7.8, 7.11, 8.5, 8.7

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '.kiro', 'steering');
// Lowercase and collapse whitespace so line wraps and case do not matter.
const read = (name) => fs.readFileSync(path.join(DIR, name), 'utf8').toLowerCase().replace(/\s+/g, ' ');

// The text of one "**F<n>." section, up to the next "**F<n>." heading.
function section(text, id) {
  const start = text.indexOf(`**${id}.`.toLowerCase());
  assert.ok(start >= 0, `section ${id} not found`);
  const next = text.slice(start + 4).search(/\*\*f\d+\./);
  return next < 0 ? text.slice(start) : text.slice(start, start + 4 + next);
}

test('applicant-setup.md: rounding down, workAuthStatus, languages, no experienceYears instruction', () => {
  const t = read('applicant-setup.md');
  assert.match(t, /round down/);
  assert.match(t, /workauthstatus/);
  assert.match(t, /languages/);
  // Any mention of computing experienceYears must be a prohibition.
  for (const m of t.matchAll(/compute `?experienceyears/g)) {
    assert.match(t.slice(Math.max(0, m.index - 12), m.index), /do not $/);
  }
});

test('job-application.md F3: now/future mappings and stop-and-ask on disagreement', () => {
  const f3 = section(read('job-application.md'), 'F3');
  assert.match(f3, /`authorized` = no and no/);
  assert.match(f3, /`needs-sponsorship` = no \(now\) and yes \(future\)/);
  assert.match(f3, /`eligible-not-authorized` = yes and yes/);
  assert.match(f3, /disagree, stop and ask/);
});

test('job-application.md F6: rounding down and answer 0', () => {
  const f6 = section(read('job-application.md'), 'F6');
  assert.match(f6, /rounded down to a whole number/);
  assert.match(f6, /answer `0`/);
});

test('job-search.md fit step mentions skills.paid', () => {
  assert.match(read('job-search.md'), /`skills\.paid`/);
});

test('ats-playbooks.md points to F3 in job-application.md', () => {
  assert.match(read('ats-playbooks.md'), /f3 in `job-application\.md`/);
});
