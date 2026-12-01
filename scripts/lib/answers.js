/**
 * Pure lookups that turn a form field plus the applicant's profile/private data
 * into a value the agent can fill without judgement. Used by pw.js fillKnown.
 * No fs, no network, no DOM: every function takes plain objects and returns
 * plain objects, so the unit tests pin the behaviour.
 *
 * The agent still decides anything that needs judgement (synonyms, "does this
 * job title count"); those fields are left for it, not guessed here.
 */
const T = require('./tripwires');

// ── Skills and years ────────────────────────────────────────────────────────

/** Normalise a skill name: lowercase, no punctuation, trailing version/edition words dropped. */
function normalizeSkill(name) {
  let s = String(name || '').toLowerCase().replace(/[^a-z0-9+#.\s]/g, ' ').replace(/\s+/g, ' ').trim();
  // Drop trailing version/edition tokens (years, version numbers, "edition", "version", editions).
  const trailing = /\s+(?:v?\d+(?:\.\d+)*|\d{4}|edition|version|professional|enterprise|community|ce|ee|se)$/;
  while (trailing.test(s)) s = s.replace(trailing, '').trim();
  return s;
}

/**
 * Years of experience for `skill` from skills.paid.
 *   { years, source }  floor of the max years of entries whose normalised name matches
 *   { ask: true }      a matching entry exists but its years is null (ask the applicant)
 *   null               no matching paid skill (the agent decides from work history)
 */
function yearsOf(profile, skill) {
  const paid = (((profile || {}).skills || {}).paid) || [];
  const want = normalizeSkill(skill);
  if (!want) return null;
  const matches = paid.map((e, i) => ({ e, i })).filter(({ e }) => normalizeSkill(e.name) === want);
  if (!matches.length) return null;
  const numeric = matches.filter(({ e }) => typeof e.years === 'number' && Number.isFinite(e.years));
  if (!numeric.length) return { ask: true };
  let best = numeric[0];
  for (const m of numeric) if (m.e.years > best.e.years) best = m;
  return { years: Math.floor(best.e.years), source: `skills.paid[${best.i}]` };
}

// ── Work authorization (one field: answers.workAuthStatus) ───────────────────

const WORKAUTH_MAP = {
  'authorized':              { authorizedNow: true,  sponsorshipNow: false, sponsorshipFuture: false, sponsorshipAny: false },
  'needs-sponsorship':       { authorizedNow: true,  sponsorshipNow: false, sponsorshipFuture: true,  sponsorshipAny: true },
  'eligible-not-authorized': { authorizedNow: false, sponsorshipNow: true,  sponsorshipFuture: true,  sponsorshipAny: true },
};
// Legacy (workAuthorized, requiresSponsorship) pair -> status, when unambiguous.
const LEGACY_TO_STATUS = {
  'true,false': 'authorized',
  'true,true': 'needs-sponsorship',
  'false,true': 'eligible-not-authorized',
};

/**
 * Resolved work authorization answers, or a reason to ask.
 *   { status, authorizedNow, sponsorshipNow, sponsorshipFuture, sponsorshipAny }
 *   { ask: 'disagree' }   workAuthStatus set but a legacy boolean contradicts it
 *   { ask: true }         no status and the legacy pair is missing or ambiguous
 */
function workAuth(profile) {
  const a = ((profile || {}).answers) || {};
  const status = a.workAuthStatus;
  if (status && WORKAUTH_MAP[status]) {
    const expected = WORKAUTH_MAP[status];
    const legacyAuthorized = status === 'eligible-not-authorized' ? false : true;
    const legacySponsor = status === 'authorized' ? false : true;
    if ((a.workAuthorized != null && a.workAuthorized !== legacyAuthorized) ||
        (a.requiresSponsorship != null && a.requiresSponsorship !== legacySponsor)) {
      return { ask: 'disagree' };
    }
    return { status, ...expected };
  }
  if (status != null) return { ask: true }; // an unknown status string
  // Derive from the legacy pair only when both are set and unambiguous.
  if (a.workAuthorized == null || a.requiresSponsorship == null) return { ask: true };
  const derived = LEGACY_TO_STATUS[`${a.workAuthorized},${a.requiresSponsorship}`];
  return derived ? { status: derived, ...WORKAUTH_MAP[derived] } : { ask: true };
}

// ── Language, education, EEO, pay ────────────────────────────────────────────

/** The matching languages entry, { ask: true } for a null type, or null when there is no entry. */
function language(profile, name) {
  const list = ((profile || {}).languages) || [];
  const want = String(name || '').toLowerCase().trim();
  const entry = list.find(l => String(l.language || '').toLowerCase().trim() === want);
  if (!entry) return null;
  if (entry.type == null) return { ask: true };
  return { language: entry.language, type: entry.type, level: entry.level, certificate: entry.certificate || null };
}

/** The applicant's highest completed credential, or null. */
function education(profile) {
  const h = (profile || {}).highestEducation;
  return h && h !== 'TODO' ? h : null;
}

const EEO_KINDS = ['gender', 'race', 'hispanicLatino', 'veteran', 'disability'];
/** The stored EEO answer for `kind` from private.js eeoAnswers, falling back to a legacy profile block. */
function eeo(profile, privateData, kind) {
  const fromPrivate = ((privateData || {}).eeoAnswers) || {};
  if (fromPrivate[kind] != null) return fromPrivate[kind];
  const legacy = (((profile || {}).policies) || {}).eeoAnswers || {};
  return legacy[kind] != null ? legacy[kind] : null;
}

/** The applicant's desired pay string, or null. */
function pay(profile) {
  const p = (((profile || {}).answers) || {}).desiredPay;
  return p == null || p === '' ? null : p;
}

// ── US states ────────────────────────────────────────────────────────────────

const US_STATES = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO',
  connecticut: 'CT', delaware: 'DE', 'district of columbia': 'DC', florida: 'FL', georgia: 'GA',
  hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY',
  louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN',
  mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH',
  'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND',
  ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC',
  'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA',
  washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
};
const STATE_ABBRS = new Set(Object.values(US_STATES));
/** Both the name and the abbreviation for a state value, lowercased, for option matching. */
function stateForms(value) {
  const v = String(value || '').toLowerCase().trim();
  const forms = new Set([v]);
  if (US_STATES[v]) forms.add(US_STATES[v].toLowerCase());
  for (const [name, abbr] of Object.entries(US_STATES)) if (abbr.toLowerCase() === v) forms.add(name);
  return [...forms];
}

// ── Option / year-band matching ──────────────────────────────────────────────

const norm = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

/** True when `text` contains `want` as whole words (not inside another word: "male" is not in "female"). */
function containsWord(text, want) {
  if (!want) return false;
  const esc = want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?:^|[^a-z0-9])' + esc + '(?:$|[^a-z0-9])').test(text);
}

/**
 * The index of the option text that best matches `want`: an exact match (case and
 * space normalised), else the first that contains it as whole words, else -1.
 * A substring inside another word never matches ("Male" is not "Female").
 */
function bestOptionIndex(texts, want) {
  const w = norm(want);
  if (!w) return -1;
  const list = (texts || []).map(norm);
  const exact = list.indexOf(w);
  if (exact !== -1) return exact;
  return list.findIndex(t => containsWord(t, w));
}

/** The option label matching `value` (exact, then whole-word contains, then by value), or null. */
function matchOption(options, value, { state = false } = {}) {
  const opts = options || [];
  const wants = state ? stateForms(value) : [norm(value)];
  for (const w of wants) {
    const exact = opts.find(o => norm(o.label) === w || norm(o.value) === w);
    if (exact) return exact.label;
  }
  for (const w of wants) {
    const part = opts.find(o => w.length >= 2 && containsWord(norm(o.label), w));
    if (part) return part.label;
  }
  return null;
}

/** True when two phone numbers are the same digits, ignoring format and a leading US 1. */
function samePhone(a, b) {
  const d = s => { const x = String(s || '').replace(/\D/g, ''); return x.length === 11 && x[0] === '1' ? x.slice(1) : x; };
  return !!d(a) && d(a) === d(b);
}

/** The Yes/No option label for a boolean, or null. */
function matchYesNo(options, bool) {
  const opts = options || [];
  const yes = /^(yes|y|true|i am|i have)\b/;
  const no = /^(no|n|false)\b/;
  const re = bool ? yes : no;
  const hit = opts.find(o => re.test(norm(o.label)) || re.test(norm(o.value)));
  return hit ? hit.label : null;
}

/** Parse a year-band option label into [min, max], or null when it is not a band. */
function parseBand(text) {
  const t = norm(text);
  if (/less than (a |one |1 )|under (a |one |1 )/.test(t)) return [0, 0.999];
  if (/no experience|none|^0$/.test(t)) return [0, 0];
  let m;
  if ((m = t.match(/(\d+)\s*(?:\+|or more|or greater|and (?:up|above|over)|plus)/))) return [Number(m[1]), Infinity];
  if ((m = t.match(/(\d+)\s*(?:-|–|—|to)\s*(\d+)/))) return [Number(m[1]), Number(m[2])];
  if ((m = t.match(/^(\d+)\s*(?:years?)?$/))) return [Number(m[1]), Number(m[1])];
  return null;
}

/** The year-band option label containing `years`, or null when none or more than one matches (ambiguous). */
function matchYearBand(options, years) {
  const hits = (options || []).map(o => ({ o, band: parseBand(o.label) }))
    .filter(x => x.band && years >= x.band[0] && years <= x.band[1]);
  return hits.length === 1 ? hits[0].o.label : null;
}

// ── Field classification ─────────────────────────────────────────────────────

/** A short address-state label: "State", "State/Province", "Home state", "State of residence". Not "Please state …". */
function isStateLabel(s) {
  const t = norm(s).replace(/[\s*:]+$/, '');
  return /^(?:(?:select|choose)\s+(?:a\s+|your\s+)?)?(?:(?:home|current|mailing|residence|residential|address|your)\s+)?(?:state|province)(?:\s*(?:\/|or|&)\s*(?:province|state|region|territory))*(?:\s+of\s+residence)?$/.test(t);
}

/** True when the field has a label of its own (not just its name or id standing in for one). */
function hasOwnLabel(field) {
  const l = String(field.label || '').trim();
  return !!norm(l) && l !== field.name && l !== field.id;
}

/** An address State field: its label is a state label, or (with no label) its name or id is "state". */
function isStateField(field) {
  if (hasOwnLabel(field)) return isStateLabel(field.label);
  return [field.name, field.id].some(v => isStateLabel(v || '') || /(?:^|[_\-.[])(?:state|province)(?:$|[_\-.\]])|[a-z](?:State|Province)$/.test(String(v || '')));
}

// Consent checkboxes come before contact kinds, so "Email me about other jobs" is
// marketing, not a contact email. Marketing wins over a bundled text-message consent (F3).
function consentKind(t) {
  if (/marketing|promotional|contact me about (?:other|future)|email me about|about (?:other|future) (?:job|opportunit)|other (?:job|employment)\b|other (?:job )?opportunities|third.?part|newsletter|subscribe|mailing list/.test(t)) return 'marketing';
  if (/text message|\bsms\b|receive texts?|text updates|opt.?in to texts|text (?:you|me|message|updates)|\btext you\b|\btext me\b|via text|by text/.test(t)) return 'jobTexts';
  return null;
}

// Contact and address kinds, in the order they are tested. `state` is tested on
// the field (isStateField), or on context text with isStateLabel.
const CONTACT_KINDS = [
  ['email', t => /\be-?mail\b/.test(t)],
  ['phone', t => /\bphone\b|\bmobile\b|\btelephone\b|\bcell\b/.test(t)],
  ['preferredName', t => /preferred name|nickname|goes by/.test(t)],
  ['firstName', t => /first name|given name|forename|\bfname\b/.test(t)],
  ['lastName', t => /last name|surname|family name|\blname\b/.test(t)],
  ['fullName', (t, f) => /full (legal )?name|complete name/.test(t) || (!!f && f.label === 'Name')],
  ['linkedin', t => /linkedin/.test(t)],
  ['website', t => /website|portfolio|personal site|\bweb site\b/.test(t)],
  ['zip', t => /\bzip\b|postal code|post code/.test(t)],
  ['city', t => /\bcity\b|\btown\b/.test(t)],
  ['state', (t, f) => (f ? isStateField(f) : isStateLabel(t))],
  ['street', t => /address|street/.test(t) && !/e-?mail/.test(t)],
];

// Phone-related fields that are not the number itself: "Country Phone Code", "Phone Extension", "Phone Device Type".
const PHONE_AUX = /\b(?:country|dial(?:ing)?|international|phone|mobile|telephone|cell)\s+(?:country\s+)?code\b|\bextension\b|\bext\b|\b(?:phone|device|mobile)\s+(?:device\s+)?type\b/;

// A contact-kind label about someone else ("Supervisor Phone", "Employer Address",
// "Emergency contact phone", "Previous last name") or a second address line
// ("Address Line 2", "Apt/Suite"): the applicant's own value would be wrong there.
const OTHER_PARTY = /\b(employer|supervisor|manager|reference|referr(?:er|al|ed by)|emergency|contact person|school|college|university|previous|prior|former|maiden|company|business|spouse|parent|guardian|relative|landlord)/;
const SECOND_LINE = /(?:line|address|addr|street)[\s_.-]*2(?!\d)|\bapt\b|apartment|\bsuite\b|\bunit\b/;
/** Why a field with contact kind `kind` and label text `t` is left, or null when it is the applicant's own. */
function notOwnContact(t, kind) {
  const m = t.match(OTHER_PARTY);
  if (m) return `the label names someone other than the applicant ("${m[1]}"); the agent decides this field`;
  if (kind === 'street' && SECOND_LINE.test(t)) return 'a second address line; the agent decides this field';
  return null;
}

/** Sponsorship, work authorization and EEO kinds: questions whose wording may sit next to the field. */
function questionKind(t) {
  if (/sponsor/.test(t)) {
    const hasNow = /\bnow\b|current|presently|at this time/.test(t);
    const hasFuture = /future|later|down the road/.test(t);
    if (hasNow && hasFuture) return { kind: 'sponsorAny' };   // "now or in the future"
    if (hasFuture) return { kind: 'sponsorFuture' };
    if (hasNow) return { kind: 'sponsorNow' };
    return { kind: 'sponsorAny' };
  }
  if (/authoriz(e|ed|ation) to work|legally authorized|work authorization|eligible to work|right to work|legally entitled to work/.test(t)) {
    return { kind: 'workAuthorized' };
  }
  if (T.isEeoQuestion(t)) {
    if (/hispanic|latin/.test(t)) return { kind: 'eeo', eeoKind: 'hispanicLatino' };
    if (/veteran/.test(t)) return { kind: 'eeo', eeoKind: 'veteran' };
    if (/disab/.test(t)) return { kind: 'eeo', eeoKind: 'disability' };
    if (/race|ethnic/.test(t)) return { kind: 'eeo', eeoKind: 'race' };
    if (/gender|\bsex\b|pronoun|transgender|sexual orientation/.test(t)) return { kind: 'eeo', eeoKind: 'gender' };
    return { kind: 'eeo', eeoKind: 'race' };
  }
  return null;
}

/**
 * Classify a field into a known kind, or { kind: null } when the agent must
 * decide. { kind, skill? } — skill is set for the 'years' kind.
 *
 * Contact, address and consent kinds come from the field's OWN label, name and
 * id: on a compact form the surrounding text (field.context) holds every
 * label, so "Street City Zip code" around the City box must not make it a zip.
 * The context is read for question-style kinds (sponsorship, work
 * authorization, EEO), whose wording often sits next to a bare Yes/No, and for
 * a field with no label of its own when the context names exactly one kind.
 * A contact-kind label that names another party (employer, supervisor,
 * emergency contact, previous …) or a second address line is { kind: null,
 * reason }: the applicant's own phone, email or street does not belong there.
 */
function classifyField(field) {
  const labelName = norm([field.label, field.name, field.id].filter(Boolean).join(' '));
  const ctx = norm(field.context);
  if (field.honeypot || /leave\b[^.]*\bblank\b|blank if (?:you are )?human|honeypot|bee ?catcher|do not fill|spambot|\bhoney\b/.test(labelName)) return { kind: 'honeypot' };

  // Years of experience: "how many years of <skill>".
  let m = labelName.match(/(?:how many )?years?(?:'| of| experience| in)?\s+(?:of\s+)?(.*?)(?:\s+experience|\?|$)/);
  if (/years?/.test(labelName) && /experience|\byears? of\b|how many years/.test(labelName)) {
    const skill = (m && m[1] && m[1].trim()) ? m[1].trim() : '';
    if (skill && !/experience/.test(skill)) return { kind: 'years', skill };
  }

  const consent = consentKind(labelName);
  if (consent) return { kind: consent };
  if (PHONE_AUX.test(labelName)) return { kind: null, reason: 'a phone country code, extension or type, not the phone number; the agent decides this field' };
  const contact = CONTACT_KINDS.find(([, test]) => test(labelName, field));
  if (contact) {
    const why = notOwnContact(labelName, contact[0]);
    return why ? { kind: null, reason: why } : { kind: contact[0] };
  }
  const own = questionKind(labelName);
  if (own) return own;
  if (!ctx) return { kind: null };

  const q = questionKind(norm(`${labelName} ${ctx}`));
  if (q) return q;
  if (!hasOwnLabel(field)) {
    const c = consentKind(ctx);
    if (c) return { kind: c };
    const hits = CONTACT_KINDS.filter(([, test]) => test(ctx, null));
    if (hits.length === 1) {
      const why = notOwnContact(ctx, hits[0][0]);
      return why ? { kind: null, reason: why } : { kind: hits[0][0] };
    }
  }
  return { kind: null };
}

// ── Decide ───────────────────────────────────────────────────────────────────

// Field kinds (tripwires.fieldKind) that fillKnown never answers: the applicant
// gives a consent or a signature, and a reference or an essay is about someone
// else or in their own words, even when the label also names a known kind.
const LEAVE_FIELD_KINDS = new Set(['legal-consent', 'signature', 'reference', 'essay']);

/**
 * Decide how to fill one field. Returns one of:
 *   { honeypot: true }
 *   { left: '<reason>' }                         leave it for the agent
 *   { kind: 'text', value, source }              set a text/textarea value
 *   { kind: 'select'|'radio', optionText, source } pick an option
 *   { kind: 'uncheck'|'check', source }          toggle a checkbox
 * `kindHint` on the decision mirrors the classification, for the caller's output.
 * The tripwires decide too: a field whose label is a legal consent, signature,
 * reference or essay is left, and so is any answer the tripwires would refuse
 * (an AI-use attestation, an EEO non-decline choice under decline, a signature
 * under ask).
 */
function decide(profile, privateData, field) {
  const d = decideFromSources(profile, privateData, field);
  if (d.honeypot || d.left) return d;
  const policies = (profile || {}).policies || {};
  const label = field.label || '';
  const tag = field.control === 'text' ? (field.type === 'textarea' ? 'textarea' : 'input') : field.control;
  const fk = T.fieldKind(label, '', tag);
  if (LEAVE_FIELD_KINDS.has(fk)) return { left: `needs the applicant (${fk})`, kindHint: d.kindHint };
  const refusal = d.kind === 'text'
    ? T.fillRefusal({ label, value: d.value, tag }, policies)
    : T.checkChoice({ question: label, option: d.optionText || '', label }, policies);
  if (refusal) return { left: `refused (${refusal.stop}): ${refusal.error}`, kindHint: d.kindHint };
  return d;
}

/** decide() before the tripwire check: the answer the profile and private.js give. */
function decideFromSources(profile, privateData, field) {
  const policies = (profile || {}).policies || {};
  const address = (profile || {}).address || {};
  const answers = (profile || {}).answers || {};
  const c = classifyField(field);
  if (c.kind === 'honeypot') return { honeypot: true };
  if (c.kind == null) return { left: c.reason || 'the agent decides this field' };

  const control = field.control; // 'text' | 'select' | 'radio' | 'checkbox'
  const text = (value, source) => {
    if (value == null || value === '' || value === 'TODO') return { left: `no ${c.kind} in the profile`, kindHint: c.kind };
    if (control === 'select' || control === 'radio') {
      const opt = matchOption(field.options, value, { state: c.kind === 'state' });
      return opt ? { kind: control, optionText: opt, source, kindHint: c.kind } : { left: `no option matching "${value}"`, kindHint: c.kind };
    }
    if (control === 'checkbox') return { left: 'text value on a checkbox', kindHint: c.kind };
    return { kind: 'text', value: String(value), source, kindHint: c.kind };
  };
  const bool = (b, source) => {
    if (b == null) return { left: 'ask the applicant', kindHint: c.kind };
    if (control === 'checkbox') return { kind: b ? 'check' : 'uncheck', source, kindHint: c.kind };
    const opt = matchYesNo(field.options, b);
    return opt ? { kind: control, optionText: opt, source, kindHint: c.kind } : { left: `no ${b ? 'yes' : 'no'} option`, kindHint: c.kind };
  };

  switch (c.kind) {
    case 'firstName': return text(profile.firstName, 'profile.firstName');
    case 'lastName': return text(profile.lastName, 'profile.lastName');
    case 'fullName': return text([profile.firstName, profile.lastName].filter(Boolean).join(' '), 'profile.firstName + lastName');
    case 'preferredName': return text(profile.preferredName, 'profile.preferredName');
    case 'email': return text(profile.email, 'profile.email');
    case 'phone': return text(profile.phone, 'profile.phone');
    case 'street': return text(address.street, 'profile.address.street');
    case 'city': return text(address.city, 'profile.address.city');
    case 'state': return text(address.state, 'profile.address.state');
    case 'zip': return text(address.zip, 'profile.address.zip');
    case 'linkedin': return text(profile.linkedin, 'profile.linkedin');
    case 'website': return text(profile.website, 'profile.website');
    case 'workAuthorized': { const w = workAuth(profile); return w.ask ? { left: w.ask === 'disagree' ? 'workAuthStatus disagrees with the legacy booleans' : 'ask the applicant about work authorization', kindHint: c.kind } : bool(w.authorizedNow, 'answers.workAuthStatus'); }
    case 'sponsorNow': { const w = workAuth(profile); return w.ask ? { left: 'ask the applicant about work authorization', kindHint: c.kind } : bool(w.sponsorshipNow, 'answers.workAuthStatus'); }
    case 'sponsorFuture': { const w = workAuth(profile); return w.ask ? { left: 'ask the applicant about work authorization', kindHint: c.kind } : bool(w.sponsorshipFuture, 'answers.workAuthStatus'); }
    case 'sponsorAny': { const w = workAuth(profile); return w.ask ? { left: 'ask the applicant about work authorization', kindHint: c.kind } : bool(w.sponsorshipAny, 'answers.workAuthStatus'); }
    case 'marketing': return control === 'checkbox'
      ? { kind: 'uncheck', source: 'answers.marketingConsent (default No)', kindHint: c.kind }
      : bool(!!answers.marketingConsent, 'answers.marketingConsent');
    case 'jobTexts': return answers.jobRelatedTexts == null
      ? { left: 'ask the applicant about text messages', kindHint: c.kind }
      : bool(!!answers.jobRelatedTexts, 'answers.jobRelatedTexts');
    case 'years': {
      const y = yearsOf(profile, c.skill);
      if (!y) return { left: `no paid skill matching "${c.skill}" (the agent decides from work history)`, kindHint: c.kind };
      if (y.ask) return { left: `years for "${c.skill}" is null; ask the applicant`, kindHint: c.kind };
      if (control === 'select' || control === 'radio') {
        const band = matchYearBand(field.options, y.years);
        return band ? { kind: control, optionText: band, source: y.source, kindHint: c.kind } : { left: 'no unambiguous year band', kindHint: c.kind };
      }
      return { kind: 'text', value: String(y.years), source: y.source, kindHint: c.kind };
    }
    case 'eeo': {
      if (policies.eeo === 'answer') {
        const ans = eeo(profile, privateData, c.eeoKind);
        if (ans == null) return { left: `no saved EEO answer for ${c.eeoKind}`, kindHint: `eeo:${c.eeoKind}` };
        if (control === 'select' || control === 'radio') {
          const opt = matchOption(field.options, ans);
          return opt ? { kind: control, optionText: opt, source: `eeoAnswers.${c.eeoKind}`, kindHint: `eeo:${c.eeoKind}`, eeoAnswer: true } : { left: `no option matching the saved EEO answer`, kindHint: `eeo:${c.eeoKind}` };
        }
        return { left: 'EEO answer on a non-choice field', kindHint: `eeo:${c.eeoKind}` };
      }
      // decline (default): pick the decline option.
      if (control === 'select' || control === 'radio') {
        const opt = (field.options || []).find(o => T.isDeclineOption(o.label));
        return opt ? { kind: control, optionText: opt.label, source: 'policies.eeo decline', kindHint: `eeo:${c.eeoKind}` } : { left: 'no decline option; ask the applicant', kindHint: `eeo:${c.eeoKind}` };
      }
      return { left: 'EEO on a non-choice field', kindHint: `eeo:${c.eeoKind}` };
    }
    default: return { left: 'the agent decides this field' };
  }
}

module.exports = {
  normalizeSkill, yearsOf, workAuth, WORKAUTH_MAP, language, education, eeo, EEO_KINDS, pay,
  classifyField, decide, matchOption, bestOptionIndex, containsWord, samePhone, matchYesNo, matchYearBand, parseBand, stateForms, US_STATES, STATE_ABBRS,
};
