'use strict';
// Tests for the pure answers library: work-auth table, years, version stripping,
// bands, EEO decline/answer, marketing bundling, honeypots, classification.
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../scripts/lib/answers');

const prof = (over = {}) => ({
  firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: '(555) 555-0100',
  address: { street: '1 Main St', city: 'Baltimore', state: 'MD', zip: '21201' },
  linkedin: 'https://linkedin.com/in/jane', website: null,
  highestEducation: 'High School Diploma',
  skills: { paid: [{ name: 'Excel', years: 2.75 }, { name: 'Customer Service', years: 6 }], other: [] },
  languages: [{ language: 'Spanish', type: 'self-assessed', level: 'conversational' }],
  answers: { workAuthStatus: 'authorized', marketingConsent: false, jobRelatedTexts: null, desiredPay: '$18/hr' },
  policies: { eeo: 'decline', eeoAnswers: {} },
  ...over,
});

test('normalizeSkill strips punctuation and trailing version/edition words', () => {
  assert.equal(A.normalizeSkill('Excel 2019'), 'excel');
  assert.equal(A.normalizeSkill('Microsoft Excel'), 'microsoft excel');
  assert.equal(A.normalizeSkill('Photoshop CE'), 'photoshop');
  assert.equal(A.normalizeSkill('Node.js v18'), 'node.js');
  assert.equal(A.normalizeSkill('  QuickBooks   Professional '), 'quickbooks');
  assert.equal(A.normalizeSkill('Excel'), A.normalizeSkill('excel 2016'));
});

test('yearsOf: floor of max matching years, ask for null, null for no match', () => {
  assert.deepEqual(A.yearsOf(prof(), 'Excel'), { years: 2, source: 'skills.paid[0]' });    // 2.75 -> 2
  assert.deepEqual(A.yearsOf(prof(), 'excel 2019'), { years: 2, source: 'skills.paid[0]' }); // version stripped
  assert.equal(A.yearsOf(prof(), 'JavaScript'), null);                                        // synonym not matched
  const p = prof({ skills: { paid: [{ name: 'SQL', years: null }], other: [] } });
  assert.deepEqual(A.yearsOf(p, 'SQL'), { ask: true });
  const p2 = prof({ skills: { paid: [{ name: 'SQL', years: 1 }, { name: 'sql', years: 4.9 }], other: [] } });
  assert.deepEqual(A.yearsOf(p2, 'SQL'), { years: 4, source: 'skills.paid[1]' });
});

test('workAuth: three statuses x four questions, legacy derivation, disagreement', () => {
  const cases = {
    'authorized': { authorizedNow: true, sponsorshipNow: false, sponsorshipFuture: false, sponsorshipAny: false },
    'needs-sponsorship': { authorizedNow: true, sponsorshipNow: false, sponsorshipFuture: true, sponsorshipAny: true },
    'eligible-not-authorized': { authorizedNow: false, sponsorshipNow: true, sponsorshipFuture: true, sponsorshipAny: true },
  };
  for (const [status, exp] of Object.entries(cases)) {
    assert.deepEqual(A.workAuth(prof({ answers: { workAuthStatus: status } })), { status, ...exp });
  }
  // Legacy derivation when status is null.
  assert.equal(A.workAuth(prof({ answers: { workAuthStatus: null, workAuthorized: true, requiresSponsorship: false } })).status, 'authorized');
  assert.equal(A.workAuth(prof({ answers: { workAuthStatus: null, workAuthorized: true, requiresSponsorship: true } })).status, 'needs-sponsorship');
  assert.equal(A.workAuth(prof({ answers: { workAuthStatus: null, workAuthorized: false, requiresSponsorship: true } })).status, 'eligible-not-authorized');
  // Ambiguous / missing legacy pair -> ask.
  assert.deepEqual(A.workAuth(prof({ answers: { workAuthStatus: null, workAuthorized: false, requiresSponsorship: false } })), { ask: true });
  assert.deepEqual(A.workAuth(prof({ answers: { workAuthStatus: null } })), { ask: true });
  // Disagreement between status and a legacy boolean.
  assert.deepEqual(A.workAuth(prof({ answers: { workAuthStatus: 'authorized', requiresSponsorship: true } })), { ask: 'disagree' });
});

test('year bands: parse and match, ambiguous returns null', () => {
  const bands = [{ label: 'Less than 1 year', value: '0' }, { label: '1-2 years', value: '1' }, { label: '3+', value: '3' }];
  assert.equal(A.matchYearBand(bands, 0), 'Less than 1 year');
  assert.equal(A.matchYearBand([{ label: '0-1' }, { label: '2-4' }, { label: '6+' }], 5), null); // 5 in no band
  assert.equal(A.matchYearBand([{ label: '0-2' }, { label: '3-5' }, { label: '6+' }], 4), '3-5');
  assert.equal(A.matchYearBand([{ label: '0-1' }, { label: '1-2' }], 1), null); // ambiguous (overlap)
  assert.equal(A.matchYearBand(bands, 6), '3+');
});

test('matchOption and states', () => {
  const states = [{ label: 'Maryland', value: 'MD' }, { label: 'Virginia', value: 'VA' }];
  assert.equal(A.matchOption(states, 'MD', { state: true }), 'Maryland');
  assert.equal(A.matchOption(states, 'Maryland', { state: true }), 'Maryland');
  assert.equal(A.matchYesNo([{ label: 'Yes' }, { label: 'No' }], true), 'Yes');
  assert.equal(A.matchYesNo([{ label: 'Yes' }, { label: 'No' }], false), 'No');
});

test('classifyField on 30+ sample labels', () => {
  const k = (label, extra = {}) => A.classifyField({ label, control: 'text', ...extra }).kind;
  assert.equal(k('First name'), 'firstName');
  assert.equal(k('Given name'), 'firstName');
  assert.equal(k('Last name'), 'lastName');
  assert.equal(k('Surname'), 'lastName');
  assert.equal(k('Preferred name'), 'preferredName');
  assert.equal(k('Full legal name'), 'fullName');
  assert.equal(k('Email address'), 'email');
  assert.equal(k('Phone number'), 'phone');
  assert.equal(k('Mobile'), 'phone');
  assert.equal(k('Street address'), 'street');
  assert.equal(k('Address line 1'), 'street');
  assert.equal(k('City'), 'city');
  assert.equal(k('State'), 'state');
  assert.equal(k('Zip code'), 'zip');
  assert.equal(k('Postal code'), 'zip');
  assert.equal(k('LinkedIn profile'), 'linkedin');
  assert.equal(k('Personal website'), 'website');
  assert.equal(k('Are you legally authorized to work in the US?'), 'workAuthorized');
  assert.equal(k('Will you now or in the future require sponsorship?'), 'sponsorAny');
  assert.equal(k('Do you require sponsorship now?'), 'sponsorNow');
  assert.equal(k('Will you require sponsorship in the future?'), 'sponsorFuture');
  assert.equal(k('Gender'), 'eeo');
  assert.equal(A.classifyField({ label: 'Hispanic or Latino?', control: 'radio' }).eeoKind, 'hispanicLatino');
  assert.equal(A.classifyField({ label: 'Veteran status', control: 'select' }).eeoKind, 'veteran');
  assert.equal(A.classifyField({ label: 'Disability status', control: 'select' }).eeoKind, 'disability');
  assert.equal(k('How many years of Excel experience do you have?'), 'years');
  assert.equal(A.classifyField({ label: 'Years of Customer Service experience' }).skill, 'customer service');
  assert.equal(k('Contact me about other job opportunities'), 'marketing');
  assert.equal(k('Subscribe to our newsletter'), 'marketing');
  assert.equal(k('May we text you about your application?'), 'jobTexts');
  // Marketing wins when a field bundles texts + marketing.
  assert.equal(k('Receive text messages and marketing offers'), 'marketing');
  // Honeypot.
  assert.equal(k('Leave this field blank'), 'honeypot');
  assert.equal(A.classifyField({ label: 'Website', name: 'beecatcher' }).kind, 'honeypot');
  // Unknown.
  assert.equal(k('Describe a time you solved a problem'), null);
  assert.equal(k('Company name'), null);
});

test('eeo reads private.js first, then the legacy profile block', () => {
  const p = prof({ policies: { eeo: 'answer', eeoAnswers: { gender: 'LegacyGender', race: 'LegacyRace' } } });
  // private.js wins when set.
  assert.equal(A.eeo(p, { eeoAnswers: { gender: 'Female' } }, 'gender'), 'Female');
  // falls back to the legacy profile block when private.js has no value.
  assert.equal(A.eeo(p, { eeoAnswers: { gender: null } }, 'race'), 'LegacyRace');
  // null when neither has it.
  assert.equal(A.eeo(prof({ policies: { eeo: 'answer' } }), {}, 'veteran'), null);
});

test('decide: contact, split sponsorship, EEO decline/answer, marketing, honeypot, prefilled', () => {
  const p = prof();
  // Contact text.
  assert.deepEqual(A.decide(p, {}, { control: 'text', label: 'First name' }), { kind: 'text', value: 'Jane', source: 'profile.firstName', kindHint: 'firstName' });
  // Split sponsorship as radios.
  const yn = [{ label: 'Yes' }, { label: 'No' }];
  assert.equal(A.decide(p, {}, { control: 'radio', label: 'Require sponsorship now?', options: yn }).optionText, 'No');
  assert.equal(A.decide(p, {}, { control: 'radio', label: 'Require sponsorship in the future?', options: yn }).optionText, 'No');
  assert.equal(A.decide(prof({ answers: { workAuthStatus: 'needs-sponsorship' } }), {}, { control: 'radio', label: 'Require sponsorship in the future?', options: yn }).optionText, 'Yes');
  // EEO decline (default policy).
  const eeoOpts = [{ label: 'Male' }, { label: 'Female' }, { label: 'Decline to self-identify' }];
  assert.equal(A.decide(p, {}, { control: 'select', label: 'Gender', options: eeoOpts }).optionText, 'Decline to self-identify');
  // EEO answer from private.js.
  const pa = prof({ policies: { eeo: 'answer' } });
  const dec = A.decide(pa, { eeoAnswers: { gender: 'Female' } }, { control: 'select', label: 'Gender', options: eeoOpts });
  assert.equal(dec.optionText, 'Female');
  assert.equal(dec.eeoAnswer, true);
  // Marketing checkbox -> uncheck; honeypot -> honeypot; prefilled differing -> left.
  assert.deepEqual(A.decide(p, {}, { control: 'checkbox', label: 'Subscribe to marketing emails' }), { kind: 'uncheck', source: 'answers.marketingConsent (default No)', kindHint: 'marketing' });
  assert.deepEqual(A.decide(p, {}, { control: 'text', label: 'Website', honeypot: true }), { honeypot: true });
  assert.ok(A.decide(p, {}, { control: 'text', label: 'Describe your experience' }).left);
  // Years, select band.
  const bandOpts = [{ label: '0-1' }, { label: '2-4' }, { label: '5+' }];
  assert.equal(A.decide(p, {}, { control: 'select', label: 'Years of Excel experience', options: bandOpts }).optionText, '2-4');
});

test('classifyField: contact kinds come from the field itself, not the text around it', () => {
  const c = f => A.classifyField({ control: 'text', ...f }).kind;
  // A compact form: the surrounding text holds every label.
  assert.equal(c({ label: 'City', context: 'Street City Zip code' }), 'city');
  assert.equal(c({ label: 'Zip code', context: 'Street City Zip code' }), 'zip');
  assert.equal(c({ label: 'Phone', context: 'Email Phone' }), 'phone');
  assert.equal(c({ label: 'Will you require sponsorship?', context: 'Questions? Email us at jobs@acme.example' }), 'sponsorAny');
  // "state" as a verb is not the address State.
  assert.equal(c({ label: 'Please state your salary expectations' }), null);
  assert.equal(c({ label: 'If yes, please state the name of your employer' }), null);
  assert.equal(c({ label: 'Are you legally authorized to work in the state of Maryland?' }), 'workAuthorized');
  for (const l of ['State', 'State/Province', 'State or Province', 'Home state', 'State of residence', 'State *', 'Province']) {
    assert.equal(c({ label: l }), 'state', l);
  }
  assert.equal(c({ label: '', name: 'address_state' }), 'state');
  assert.equal(c({ label: 'personalStatement', name: 'personalStatement' }), null);
  // Question-style kinds still read the context (a bare Yes/No radio).
  assert.equal(A.classifyField({ control: 'radio', label: 'Yes', name: 'q1', context: 'Will you require sponsorship in the future? Yes No' }).kind, 'sponsorFuture');
  // A field with no label of its own takes a contact kind from the context only when the context names one kind.
  assert.equal(c({ label: 'q_12', name: 'q_12', context: 'First name' }), 'firstName');
  assert.equal(c({ label: 'q_13', name: 'q_13', context: 'Street City Zip code' }), null);
});

test('decide: the tripwires leave consents, signatures, references and refused answers', () => {
  const p = prof({ answers: { workAuthStatus: 'authorized', marketingConsent: false, jobRelatedTexts: true } });
  // A work-authorization box that also carries a background-check consent.
  assert.match(A.decide(p, {}, { control: 'checkbox', label: 'I am authorized to work in the US and I authorize a background check' }).left, /legal-consent/);
  // A text-message box that also promises not to use AI.
  assert.match(A.decide(p, {}, { control: 'checkbox', label: 'You may text me; I will not use AI tools to apply' }).left, /ai-attestation/);
  // A reference's phone is not the applicant's.
  assert.match(A.decide(p, {}, { control: 'text', label: 'Reference phone number' }).left, /reference/);
  // "Type your full name" is a signature.
  assert.match(A.decide(p, {}, { control: 'text', label: 'Type your full name' }).left, /signature/);
  // Plain boxes and fields still work.
  assert.equal(A.decide(p, {}, { control: 'checkbox', label: 'I am legally authorized to work in the US' }).kind, 'check');
  assert.equal(A.decide(p, {}, { control: 'checkbox', label: 'May we text you about your application?' }).kind, 'check');
  assert.equal(A.decide(p, {}, { control: 'text', label: 'Phone number' }).value, '(555) 555-0100');
});

test('decide: contact fields about someone else, and a second address line, are left', () => {
  const p = prof();
  for (const label of ['Supervisor Phone', 'Employer Phone', 'Emergency contact phone', 'Supervisor Email',
    'Employer Address', 'Previous address (if less than 3 years)', 'School city', 'Manager email',
    'Supervisor first name', 'Former last name', 'Contact person phone', 'Company website']) {
    const d = A.decide(p, {}, { control: 'text', label });
    assert.match(d.left || '', /someone other than the applicant/, `${label}: ${JSON.stringify(d)}`);
  }
  for (const f of [{ label: 'Address Line 2' }, { label: 'Address 2' }, { label: 'Street Address 2' },
    { label: 'Address (Apt/Suite)' }, { label: '', name: 'addressLine2' }]) {
    const d = A.decide(p, {}, { control: 'text', ...f });
    assert.match(d.left || '', /second address line/, `${JSON.stringify(f)}: ${JSON.stringify(d)}`);
  }
  // A field with no label of its own and other-party context is left too.
  assert.match(A.decide(p, {}, { control: 'text', label: 'q_9', name: 'q_9', context: 'Supervisor phone' }).left, /someone other/);
  // The applicant's own fields still fill.
  assert.equal(A.decide(p, {}, { control: 'text', label: 'Address Line 1' }).value, '1 Main St');
  assert.equal(A.decide(p, {}, { control: 'text', label: 'Street address' }).value, '1 Main St');
  assert.equal(A.decide(p, {}, { control: 'text', label: 'Mobile phone' }).value, '(555) 555-0100');
  assert.equal(A.decide(p, {}, { control: 'text', label: 'City' }).value, 'Baltimore');
});
