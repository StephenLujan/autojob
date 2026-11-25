/**
 * Security-clearance screening filter (port of the MWEJobs triage.py).
 * For applicants WITHOUT an active clearance who are searching around the
 * DC–Baltimore defense corridor, where most software listings need one.
 * Steering: .kiro/steering/filter-clearance.md
 *
 * Pre-filter, not a verdict: KEEP/GOOD_EMP only mean "no clearance signal in
 * the card text". Always read the posting's clearance line before shortlisting.
 */

// NOTE: the bare word "clearance" is deliberately NOT a standalone trigger: it also
// appears in finance ("trade clearance", "Clearance and Collateral Management") and
// logistics. Require it to co-occur with a security context, or match specific phrases.

// Unambiguous security-clearance phrases (strong signal anywhere in title or body).
const CLEAR_STRONG = new RegExp(
  'TS/SCI|top secret|\\bsecret\\b|\\bpolygraph\\b|\\bpoly\\b|w/\\s*poly|with poly|' +
  'security clearance|active clearance|clearance required|requires? (?:a )?clearance|' +
  'must (?:have|possess|hold|maintain|be able to obtain).{0,40}clearance|' +
  'current(?:ly)?.{0,20}clearance|\\bcleared\\b|public trust|\\bDoD\\b (?:secret|clearance)|' +
  '\\bTS\\b|\\bSCI\\b|interim secret|full[- ]scope poly|counterintelligence poly|\\bCI poly\\b', 'i');

// "Clearance" in a SECURITY context, so "government clearance" counts but a bare
// "trade clearance" (finance) does not.
const CLEAR_CONTEXT = new RegExp(
  '(?:security|government|federal|DoD|DoE|agency|facility|personnel|eligib\\w+|obtain|' +
  'maintain|active|interim|secret|clearable)\\W{0,20}clearance|' +
  'clearance\\W{0,20}(?:required|eligib\\w+|level|holder|active|secret|verification|investigation)', 'i');

// "Able to obtain" / sponsor-a-clearance language (eligible, low odds, not day one).
const OBTAIN_PAT = new RegExp(
  'able to obtain|must obtain and maintain|obtain a .{0,20}clearance|' +
  'willing(?:ness)? to (?:obtain|undergo).{0,20}(?:clearance|investigation)|' +
  'eligible to obtain|ability to obtain a? ?(?:security )?clearance', 'i');

// Active / day-one required: the hard skip.
const ACTIVE_PAT = new RegExp(
  'active.{0,20}(?:secret|clearance|ts/sci|poly)|current.{0,20}(?:secret|clearance|ts/sci|poly)|' +
  'required to start|day one|day-one|upon hire|at time of hire|at the time of hire|' +
  'existing clearance|must currently (?:hold|possess)|' +
  'clearance is required|requires? an active|' +
  'ts/sci(?:\\W{0,20}(?:with|w/)\\s*poly)?|top secret.{0,20}(?:with|w/)\\s*poly|' +
  '\\bTS/SCI\\b|clearance required: ', 'i');

// Phrases that LOOK like "clearance" but are not security clearance.
const NON_SECURITY_CLEAR = new RegExp(
  'clearance and collateral|trade clearance|customs clearance|clearance center|' +
  'clearance sale|price clearance|inventory clearance|security\\s+clearance\\s+rack', 'gi');

// Title-level clearance cues (titles are terse).
const TITLE_CLEAR = new RegExp(
  'TS/SCI|top secret|\\bsecret\\b|w/\\s*poly|with poly|\\bpolygraph\\b|\\bpoly\\b|\\bts\\b|' +
  '\\bcleared\\b|clearance|public trust|\\bTS/?SCI\\b', 'i');

// Defense / cleared-work corridor around Fort Meade, NSA and BWI.
const CORRIDOR = new RegExp(
  'annapolis junction|fort (george g )?meade|ft\\.? meade|hanover, ?md|laurel, ?md|jessup|' +
  'linthicum|elkridge|columbia, ?md|fort belvoir|ft\\.? belvoir|quantico|aberdeen proving|' +
  'ridgecrest|chantilly, ?va|herndon, ?va', 'i');

// Commercial / academic / healthcare employers worth surfacing regardless.
const GOOD_EMP = new RegExp('johns hopkins university|cvs health|oceaneering|university of maryland|' +
  '\\bt\\. rowe price|mckesson|medstar|merck|gsk|novartis|pfizer|' +
  'university|hospital|health system', 'i');

module.exports = {
  id: 'clearance',
  name: 'Security clearance',
  description: 'Sorts jobs by security-clearance signals for applicants without an active clearance.',

  buckets: {
    GOOD_EMP: { skip: false, meaning: 'known commercial/academic/health employer, no clearance signal' },
    KEEP: { skip: false, meaning: 'no clearance signal found' },
    OBTAIN: { skip: false, meaning: '"able to obtain" language, no day-one signal: eligible, low odds' },
    REVIEW: { skip: false, meaning: 'clearance-ish signal, not clearly active/day-one: open and read the clearance line' },
    ACTIVE: { skip: true, meaning: 'active / day-one clearance required' },
    CORRIDOR: { skip: true, meaning: 'defense-corridor location, no explicit signal: likely cleared' },
    CJ_UNKNOWN: { skip: true, meaning: 'ClearanceJobs source, no explicit signal: likely cleared' },
  },

  classify: job => {
    const title = String(job.title || '');
    const body = [job.cardText, job.snippet].filter(Boolean).join(' ');
    const source = [job.source, job.sourceSite].filter(Boolean).join(' ');
    const emp = String(job.company || '');
    const loc = String(job.location || '');
    const cj = /clearancejobs/i.test(source) || /clearancejobs/i.test(body);

    const ts = title.replace(NON_SECURITY_CLEAR, ' ');
    const ss = body.replace(NON_SECURITY_CLEAR, ' ');
    const hit = (re, label, list) => { if (re.test(ts) || re.test(ss)) list.push(label); };
    const signals = [];
    const sig = CLEAR_STRONG.test(ts) || CLEAR_STRONG.test(ss) || CLEAR_CONTEXT.test(ts) || CLEAR_CONTEXT.test(ss) || TITLE_CLEAR.test(ts);
    const active = ACTIVE_PAT.test(ts) || ACTIVE_PAT.test(ss);
    const obtain = OBTAIN_PAT.test(ts) || OBTAIN_PAT.test(ss);
    if (sig) hit(CLEAR_STRONG, 'clearance phrase', signals);
    if (active) signals.push('active/day-one');
    if (obtain) signals.push('able-to-obtain');
    const good = GOOD_EMP.test(emp) && !/applied physics/i.test(emp);

    if (active) return { bucket: 'ACTIVE', signals };
    if (obtain && !sig) return { bucket: 'OBTAIN', signals };
    if (sig || obtain) return { bucket: 'REVIEW', signals };
    if (good) return { bucket: 'GOOD_EMP', signals: ['known employer'] };
    if (cj) return { bucket: 'CJ_UNKNOWN', signals: ['ClearanceJobs source'] };
    if (CORRIDOR.test(loc)) return { bucket: 'CORRIDOR', signals: [`corridor location: ${loc}`] };
    return { bucket: 'KEEP', signals: [] };
  },
};
