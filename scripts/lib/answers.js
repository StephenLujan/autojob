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

/** The option label matching `value` (exact, then contains, then by value), or null. */
function matchOption(options, value, { state = false } = {}) {
  const opts = options || [];
  const wants = state ? stateForms(value) : [norm(value)];
  for (const w of wants) {
    const exact = opts.find(o => norm(o.label) === w || norm(o.value) === w);
    if (exact) return exact.label;
  }
  for (const w of wants) {
    const part = opts.find(o => norm(o.label).includes(w) && w.length >= 2);
    if (part) return part.label;
  }
  return null;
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

/** Combine a field's label, name, id and question context into one lowercased string. */
function fieldText(field) {
  return norm([field.label, field.name, field.id, field.context].filter(Boolean).join(' '));
}

/**
 * Classify a field into a known kind, or { kind: null } when the agent must
 * decide. { kind, skill? } — skill is set for the 'years' kind.
 */
function classifyField(field) {
  const t = fieldText(field);
  const labelName = norm([field.label, field.name, field.id].filter(Boolean).join(' '));
  const has = re => re.test(t);
  if (field.honeypot || /leave\b[^.]*\bblank\b|blank if (?:you are )?human|honeypot|bee ?catcher|do not fill|spambot|\bhoney\b/.test(labelName)) return { kind: 'honeypot' };

  // Years of experience: "how many years of <skill>".
  let m = labelName.match(/(?:how many )?years?(?:'| of| experience| in)?\s+(?:of\s+)?(.*?)(?:\s+experience|\?|$)/);
  if (/years?/.test(labelName) && /experience|\byears? of\b|how many years/.test(labelName)) {
    const skill = (m && m[1] && m[1].trim()) ? m[1].trim() : '';
    if (skill && !/experience/.test(skill)) return { kind: 'years', skill };
  }

  // Consent checkboxes first, so "Email me about other jobs" is marketing, not a contact email.
  // Marketing wins over a bundled text-message consent (F3).
  if (/marketing|promotional|contact me about (?:other|future)|email me about|about (?:other|future) (?:job|opportunit)|other (?:job|employment)\b|other (?:job )?opportunities|third.?part|newsletter|subscribe|mailing list/.test(t)) return { kind: 'marketing' };
  if (/text message|\bsms\b|receive texts?|text updates|opt.?in to texts|text (?:you|me|message|updates)|\btext you\b|\btext me\b|via text|by text/.test(t)) return { kind: 'jobTexts' };

  if (/\be-?mail\b/.test(t)) return { kind: 'email' };
  if (/\bphone\b|\bmobile\b|\btelephone\b|\bcell\b/.test(t)) return { kind: 'phone' };
  if (/preferred name|nickname|goes by/.test(t)) return { kind: 'preferredName' };
  if (/first name|given name|forename|\bfname\b/.test(t)) return { kind: 'firstName' };
  if (/last name|surname|family name|\blname\b/.test(t)) return { kind: 'lastName' };
  if (/full (legal )?name|complete name/.test(t) || field.label === 'Name') return { kind: 'fullName' };
  if (/linkedin/.test(t)) return { kind: 'linkedin' };
  if (/website|portfolio|personal site|\bweb site\b/.test(t)) return { kind: 'website' };
  if (/\bzip\b|postal code|post code/.test(t)) return { kind: 'zip' };
  if (/\bcity\b|\btown\b/.test(t)) return { kind: 'city' };
  if (/\bstate\b|\bprovince\b/.test(t) && !/statement/.test(t)) return { kind: 'state' };
  if (/address|street/.test(t) && !/e-?mail/.test(t)) return { kind: 'street' };

  // Sponsorship vs. authorization.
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

  // EEO self-identification.
  if (T.isEeoQuestion(t)) {
    if (/hispanic|latin/.test(t)) return { kind: 'eeo', eeoKind: 'hispanicLatino' };
    if (/veteran/.test(t)) return { kind: 'eeo', eeoKind: 'veteran' };
    if (/disab/.test(t)) return { kind: 'eeo', eeoKind: 'disability' };
    if (/race|ethnic/.test(t)) return { kind: 'eeo', eeoKind: 'race' };
    if (/gender|\bsex\b|pronoun|transgender|sexual orientation/.test(t)) return { kind: 'eeo', eeoKind: 'gender' };
    return { kind: 'eeo', eeoKind: 'race' };
  }

  return { kind: null };
}

// ── Decide ───────────────────────────────────────────────────────────────────

/**
 * Decide how to fill one field. Returns one of:
 *   { honeypot: true }
 *   { left: '<reason>' }                         leave it for the agent
 *   { kind: 'text', value, source }              set a text/textarea value
 *   { kind: 'select'|'radio', optionText, source } pick an option
 *   { kind: 'uncheck'|'check', source }          toggle a checkbox
 * `kindHint` on the decision mirrors the classification, for the caller's output.
 */
function decide(profile, privateData, field) {
  const policies = (profile || {}).policies || {};
  const address = (profile || {}).address || {};
  const answers = (profile || {}).answers || {};
  const c = classifyField(field);
  if (c.kind === 'honeypot') return { honeypot: true };
  if (c.kind == null) return { left: 'the agent decides this field' };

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
  classifyField, decide, matchOption, matchYesNo, matchYearBand, parseBand, stateForms, US_STATES, STATE_ABBRS,
};
