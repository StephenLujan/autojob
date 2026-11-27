const test = require('node:test');
const assert = require('node:assert/strict');
const Fixture = require('../scripts/lib/fixture.js');

const profile = { firstName: 'Robin', lastName: 'Quill', preferredName: 'TODO', email: 'robin.quill@example.org',
  phone: '(410) 555-0199', address: { street: '12 Fixture Lane', city: 'Laurel' } };
const env = { MWE_USERNAME: 'rquill77', ATS_EMAIL: 'rq.jobs@example.net', PATH: '/usr/bin', MWE_PASSWORD: 'not-scrubbed-here', X_USER: 'ab' };

test('personalValues: profile fields and *_USERNAME/*_USER/*_EMAIL env values only', () => {
  const v = Fixture.personalValues(profile, env);
  assert.deepEqual(v.name, ['Robin', 'Quill']);
  assert.deepEqual(v.email, ['robin.quill@example.org']);
  assert.deepEqual(v.phone, ['(410) 555-0199']);
  assert.deepEqual(v.street, ['12 Fixture Lane']);
  assert.deepEqual(v.username.sort(), ['rq.jobs@example.net', 'rquill77']);
});

test('scrub replaces every personal value and reports zero residuals', () => {
  const html = `<p>Welcome, Robin Quill (ROBIN)</p><a href="mailto:robin.quill@example.org">robin.quill@example.org</a>
    <span>410.555.0199</span><span>(410) 555-0199</span><span>4105550199</span><address>12 Fixture Lane, Laurel</address>
    <div>Signed in as rquill77 / rq.jobs@example.net</div><p>Robinson Quillfeather is not the applicant</p>`;
  const { html: out, residual } = Fixture.scrub(html, profile, env);
  for (const v of ['Robin ', 'Quill ', 'robin.quill', '555-0199', '555.0199', '4105550199', 'Fixture Lane', 'rquill77', 'rq.jobs']) {
    assert.ok(!out.includes(v), `still has ${v}`);
  }
  assert.match(out, /Welcome, Applicant Applicant \(Applicant\)/);
  assert.match(out, /\(555\) 555-0100/);
  assert.match(out, /100 Example St, Laurel/);
  assert.match(out, /Robinson Quillfeather/, 'whole words only for names');
  assert.deepEqual(residual, { name: 0, email: 0, phone: 0, street: 0, username: 0, phoneDigits: 0, otherEmails: 0 });
  assert.equal(Fixture.residualTotal(residual), 0);
});

test('residualIn counts what is left, without values', () => {
  const values = Fixture.personalValues(profile, env);
  const r = Fixture.residualIn('Robin wrote to robin.quill@example.org and hr@acme.example; call 410 555 0199', values);
  assert.equal(r.name, 3, 'Robin, and robin and quill inside the address');
  assert.equal(r.email, 1);
  assert.equal(r.phoneDigits, 1);
  assert.equal(r.otherEmails, 2);
  assert.equal(Fixture.residualTotal(r), 5);
  assert.ok(Object.values(r).every(n => typeof n === 'number'));
});

test('scrub with an empty profile changes nothing', () => {
  const { html, residual } = Fixture.scrub('<p>Hello</p>', {}, {});
  assert.equal(html, '<p>Hello</p>');
  assert.equal(Fixture.residualTotal(residual), 0);
});

test('metaFor drops the query string and hash; NAME_RE allows a-z0-9-', () => {
  const m = Fixture.metaFor({ name: 'x', board: 'indeed', url: 'https://www.indeed.com/viewjob?jk=1&token=secret#top', cards: [1, 2], now: new Date('2026-11-26T12:00:00Z') });
  assert.equal(m.url, 'https://www.indeed.com/viewjob');
  assert.equal(m.cardsParsed, 2);
  assert.equal(m.capturedAt, '2026-11-26T12:00:00.000Z');
  assert.ok(Fixture.NAME_RE.test('indeed-results-2'));
  for (const bad of ['../x', 'Indeed', 'a b', '', '-x']) assert.ok(!Fixture.NAME_RE.test(bad), bad);
});
