/**
 * Checks that stop an action before it does something it shouldn't.
 *
 * uploadCheck(file, paths): pw.js upload may only send a document from the
 * applicant's own folder. A page (or an instruction hidden in one) must never
 * get the agent to upload some other local file to an employer site.
 *
 * PATTERNS and the functions below classify form text so pw.js refuses the few
 * things a model must never do on its own: click a final Submit (that is
 * pw.js submit, after the review), tick an "I will not use AI" attestation,
 * answer an EEO question when the applicant's policy is to decline, or type a
 * signature the applicant reserves for themselves. PATTERNS holds regex sources
 * and flags so the same patterns can be rebuilt inside page.evaluate (in-page
 * code must be self-contained); the node functions here are what the unit tests
 * pin.
 */
const fs = require('fs');
const path = require('path');
const { stop } = require('./stops');

// Regex SOURCES and flags (not RegExp objects), so they can be passed into
// page.evaluate and rebuilt in-page. Build a RegExp with rx(PATTERNS.<name>).
const PATTERNS = {
  // A control that sends the application. "Apply", "Apply now", "Next",
  // "Continue", "Review", "Save and Continue" are NOT submit-like; iCIMS
  // "Submit Profile" is (it matches \bsubmit\b).
  submitLike: { source: String.raw`\bsubmit\b|\bsend (?:my |your )?application\b|\bcomplete (?:my |your )?application\b|\b(?:finish|confirm) (?:and|&) (?:submit|apply)\b`, flags: 'i' },
  // AI terms and negations, used together by isAiAttestation (a negation within
  // 60 characters of an AI term). "if you are an AI/a bot/…" matches on its own.
  aiTerm: { source: String.raw`artificial intelligence|\bA\.I\.|\bAI\b|chatgpt|\bgpt\b|generative|\bllm\b|language model|automated (?:tools|assistants|software)|\bbot\b`, flags: 'gi' },
  aiNegation: { source: String.raw`\bnot\b|\bno\b|\bnever\b|\bwon['’]?t\b|\bwill not\b|\bdid not\b|\bdidn['’]?t\b|\bwithout\b|\bprohibit\w*|\bforbidden\b|\bmay not\b|\bnot (?:allowed|permitted)\b`, flags: 'gi' },
  // A bare "no" counts as a negation only when its clause also has one of these
  // verbs ("no AI tools were used"), so the truthful "No" to "Do you have
  // experience with generative AI tools?" is not read as an attestation.
  aiUseVerb: { source: String.raw`\b(?:use[ds]?|using|assist(?:s|ed|ing|ance)?|writ(?:e|es|ten|ing)|wrote|generat(?:e|es|ed|ing)|draft(?:s|ed|ing)?)\b`, flags: 'i' },
  aiIfYouAre: { source: String.raw`if you(?:['’]re| are)\s+(?:an?\s+)?(?:ai|a\.i\.|bot|robot|language model|llm|chatbot|machine|large language model)`, flags: 'i' },
  eeo: { source: String.raw`\b(?:gender|sex|race|racial|ethnicity|ethnic|hispanic|latino|latina|latinx|veteran|disability|disabled|sexual orientation|transgender|pronouns?)\b`, flags: 'i' },
  decline: { source: String.raw`\b(?:decline|prefer not|rather not|(?:do ?n['’]?t|do not) (?:wish|want)|choose not|not to (?:answer|disclose|respond|self[- ]?identify|say|specify)|no answer)\b`, flags: 'i' },
  signature: { source: String.raw`\bsignature\b|sign here|sign below|type (?:your |in your )?full (?:legal )?name|e-?sign\b`, flags: 'i' },
  legalConsent: { source: String.raw`background check|consumer report|credit check|drug (?:test|screen)|arbitration|\bfcra\b|terms of (?:agreement|service)|authoriz\w*[^.]{0,40}(?:obtain|release|verify)`, flags: 'i' },
  acknowledgment: { source: String.raw`i have read|i acknowledge|information (?:i have provided |provided |)is (?:true|accurate|correct)|certify that`, flags: 'i' },
  essayLabel: { source: String.raw`cover letter|why do you want|tell us about|describe a time|in your own words`, flags: 'i' },
  reference: { source: String.raw`\breference\b`, flags: 'i' },
};

/** Build a RegExp from a { source, flags } entry of PATTERNS. */
function rx(p, flagsOverride) { return new RegExp(p.source, flagsOverride === undefined ? p.flags : flagsOverride); }

/** A control whose text sends the application (final Submit). */
function isSubmitLike(text) { return rx(PATTERNS.submitLike, 'i').test(String(text || '')); }

/**
 * A promise not to use AI to complete the application. True when "if you are
 * an AI…" appears, or a negation is within 60 characters of an AI term. A bare
 * "no" is a negation only when its clause (text between . ; ! ? or a line break)
 * has a use verb (PATTERNS.aiUseVerb).
 * Plain disclosures ("AI reviews applications; a human decides") do not match.
 */
function isAiAttestation(text) {
  // "A.I." becomes "AI" so its periods don't split a clause.
  const s = String(text || '').replace(/\bA\.I\./gi, 'AI');
  if (rx(PATTERNS.aiIfYouAre).test(s)) return true;
  const ai = [...s.matchAll(rx(PATTERNS.aiTerm))].map(m => [m.index, m.index + m[0].length]);
  if (!ai.length) return false;
  const clauseAt = i => s.slice(s.slice(0, i).search(/[^.;!?\n]*$/), i) + s.slice(i).match(/^[^.;!?\n]*/)[0];
  const neg = [...s.matchAll(rx(PATTERNS.aiNegation))]
    .filter(m => m[0].toLowerCase() !== 'no' || rx(PATTERNS.aiUseVerb).test(clauseAt(m.index)))
    .map(m => [m.index, m.index + m[0].length]);
  for (const [as, ae] of ai) for (const [ns, ne] of neg) {
    if (Math.max(0, Math.max(as, ns) - Math.min(ae, ne)) <= 60) return true;
  }
  return false;
}

/** An equal-opportunity / self-identification question (gender, race, veteran, disability, …). */
function isEeoQuestion(text) { return rx(PATTERNS.eeo).test(String(text || '')); }

/** A "decline to answer" / "prefer not to say" option. */
function isDeclineOption(text) { return rx(PATTERNS.decline).test(String(text || '')); }

/**
 * What kind of field this is, by its label (and, for essays, a long textarea
 * value): 'legal-consent', 'acknowledgment', 'signature', 'reference', 'essay',
 * or null. Checked in that order (a background-check consent that also says
 * "I have read" is legal-consent, not a plain acknowledgment).
 */
function fieldKind(label, value = '', tag = '') {
  const L = String(label || '');
  const V = String(value || '');
  const t = String(tag || '').toLowerCase();
  if (rx(PATTERNS.legalConsent).test(L)) return 'legal-consent';
  if (rx(PATTERNS.acknowledgment).test(L)) return 'acknowledgment';
  if (rx(PATTERNS.signature).test(L)) return 'signature';
  if (rx(PATTERNS.reference).test(L)) return 'reference';
  if ((t === 'textarea' && V.length > 300) || rx(PATTERNS.essayLabel).test(L)) return 'essay';
  return null;
}

/**
 * For a choice about to be made (ticking a box, picking a radio/select option):
 * null to allow, or a stop to refuse.
 *   ai-attestation  the option/label is an AI-use attestation (always)
 *   eeo-policy      policies.eeo === 'decline', the question is an EEO question,
 *                   and the option is not a decline option
 *   signature       the field is a signature field and policies.typedSignature === 'ask'
 * `question` is the field's own question (a fieldset legend or its label), not
 * the surrounding page text, so an AI or EEO field elsewhere on a small form
 * does not taint an unrelated choice.
 */
function checkChoice({ question = '', option = '', label = '' } = {}, policies = {}) {
  const q = String(question || ''); const o = String(option || ''); const l = String(label || '');
  const choiceText = `${o} ${l}`;
  if (isAiAttestation(choiceText)) {
    return stop('ai-attestation', 'This looks like a promise not to use AI tools to apply. An agent-filled application cannot truthfully agree. Ask the applicant how to answer; do not tick it to get past a required field.');
  }
  if (policies.eeo === 'decline' && isEeoQuestion(q || l) && !isDeclineOption(choiceText)) {
    return stop('eeo-policy', 'policies.eeo is decline: pick the decline option for this question. If there is none, ask the applicant.');
  }
  if (policies.typedSignature === 'ask' && fieldKind(l || q) === 'signature') {
    return stop('signature', 'The applicant signs this themselves in the Chrome window.');
  }
  return null;
}

/**
 * For a click the agent is about to make: null to allow, or a stop.
 *   matchedSubmit  the element's selector is a board submitSelector or an
 *                  afterApply saveSelector (always submit-like).
 *   isChoice       the element is a checkbox/radio/select option (EEO and the
 *                  AI/signature choice checks apply). A plain button or link is
 *                  only checked for submit-like text and an AI attestation in
 *                  its own text; its surrounding question is not consulted.
 *   questionLabel  the choice's own question (fieldset legend or radiogroup label).
 */
function clickRefusal({ text = '', label = '', questionLabel = '', matchedSubmit = false, isChoice = false } = {}, policies = {}) {
  if (matchedSubmit || isSubmitLike(text)) {
    return stop('submit-like', 'This looks like the final Submit. Use pw.js submit <jobId> after the review step (for iCIMS "Submit Profile" that is not the final submit, ask the applicant to click it).');
  }
  if (!isChoice) {
    return isAiAttestation(`${text} ${label}`)
      ? stop('ai-attestation', 'This looks like a promise not to use AI tools to apply. Ask the applicant how to answer; do not click it to get past a required field.')
      : null;
  }
  return checkChoice({ question: questionLabel || label, option: text, label }, policies);
}

/** For a text fill: null to allow, or a stop (a signature typed under policies.typedSignature 'ask'). */
function fillRefusal({ label = '', value = '', tag = '' } = {}, policies = {}) {
  if (policies.typedSignature === 'ask' && fieldKind(label, value, tag) === 'signature') {
    return stop('signature', 'The applicant signs this themselves in the Chrome window.');
  }
  if (isAiAttestation(label)) {
    return stop('ai-attestation', 'This field is about using AI tools to apply. Ask the applicant how to answer.');
  }
  return null;
}

const UPLOAD_EXTENSIONS = ['.pdf', '.doc', '.docx', '.rtf', '.odt', '.txt'];
const UPLOAD_BLOCKED_DIRS = ['chrome-profile', 'jobs', 'guard', 'fixtures-staging'];
const UPLOAD_BLOCKED_NAMES = ['private.js', 'profile.js', 'notes.md'];

/** null when `file` may be uploaded; otherwise a stop result with code upload-outside. */
function uploadCheck(file, paths) {
  const id = path.basename(paths.dir);
  const refuse = reason => stop('upload-outside',
    `Refused to upload ${path.basename(String(file))}: ${reason}. Only documents inside applicants/${id}/ can be uploaded.`,
    { personMustDo: `If this file really should be sent, the applicant copies it into applicants/${id}/ themselves.` });

  let real, dir;
  try { real = fs.realpathSync(file); } catch { return refuse('the file does not exist'); }
  try { dir = fs.realpathSync(paths.dir); } catch { return refuse('the applicant folder does not exist'); }
  const rel = path.relative(dir, real);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return refuse('it is outside the applicant folder');
  const first = rel.split(path.sep)[0].toLowerCase();
  if (UPLOAD_BLOCKED_DIRS.includes(first)) return refuse(`files in ${first}/ are never uploaded`);
  const base = path.basename(real).toLowerCase();
  if (base.startsWith('.env') || UPLOAD_BLOCKED_NAMES.includes(base)) return refuse(`${path.basename(real)} is private`);
  const ext = path.extname(base);
  if (!UPLOAD_EXTENSIONS.includes(ext)) return refuse(`only ${UPLOAD_EXTENSIONS.join(', ')} files can be uploaded`);
  return null;
}

module.exports = {
  UPLOAD_EXTENSIONS, UPLOAD_BLOCKED_DIRS, UPLOAD_BLOCKED_NAMES, uploadCheck,
  PATTERNS, rx,
  isSubmitLike, isAiAttestation, isEeoQuestion, isDeclineOption, fieldKind,
  checkChoice, clickRefusal, fillRefusal,
};
