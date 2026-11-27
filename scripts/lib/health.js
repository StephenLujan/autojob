/**
 * Applicant health: what is wrong with or missing from an applicant's set-up,
 * without printing the profile itself. Used by `applicant.js show` (which adds
 * the profile summary only with --full) and `start.js`.
 *
 *   profileHealth(id) -> { problems, notes, unknown, boards, secrets, cdpPort, jobsTracked }
 *     notes: things to know that are not problems, e.g. boards whose terms of use no person has reviewed
 *   identityIn(text, profile) -> { nameFound, emailFound }
 *
 * profileHealth loads the applicant's .env into process.env (as every script does),
 * and reports secrets only as 'set' or 'missing'.
 */
const fs = require('fs');
const path = require('path');
const A = require('./applicant');
const Boards = require('./boards');
const Resume = require('./resume');

/** applicant id -> browser.cdpPort (null when the profile can't be read). */
function ports() {
  const map = {};
  for (const id of A.listApplicants()) {
    try { map[id] = A.cdpPort(A.loadProfile(id)); } catch { map[id] = null; }
  }
  return map;
}

/** Unquoted .env values containing "#" get cut off by dotenv. Report the keys, never the values. */
function envProblems(file) {
  if (!fs.existsSync(file)) return [];
  const found = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const v = m[2].trim();
    if (/^(['"`]).*\1$/.test(v)) continue;
    if (v.includes('#')) found.push(`${path.relative(A.ROOT, file)}: ${m[1]} contains "#" and is not quoted, so everything after the # is lost. Wrap the value in single quotes: ${m[1]}='...'`);
  }
  return found;
}

/** .env names a board's scripted signIn action types with fillSecret (board actions with steps). */
function signInSecrets(board) {
  const act = board && board.actions && board.actions.signIn;
  if (!act || !Array.isArray(act.steps)) return [];
  return act.steps.filter(s => s && s.type === 'fillSecret' && s.env).map(s => s.env);
}

/** One note naming the boards whose terms of use no person has reviewed (board.terms.reviewed). */
function termsNotes(boards) {
  const unreviewed = (boards || []).filter(b => !Boards.termsReviewed(b)).map(b => b.id);
  return unreviewed.length
    ? [`Terms of use not reviewed for: ${unreviewed.join(', ')}. A person reads each board's terms and fills its terms record (scripts/boards/<id>.js, adding-a-job-board.md step 1).`]
    : [];
}

function profileHealth(id) {
  const profile = A.loadProfile(id);
  const P = A.applicantPaths(id);
  A.loadEnv(id);
  const resume = A.resumePath(id, profile);
  const g = A.gaps(profile);
  // EEO answers live in private.js now; never list the legacy profile block as "ask".
  g.unknown = g.unknown.filter(k => !k.startsWith('policies.eeoAnswers.'));
  const portMap = ports();
  const port = A.cdpPort(profile);
  const clash = Object.entries(portMap).filter(([other, p]) => other !== id && p === port).map(([o]) => o);
  const problems = [];
  // EEO answers moved to private.js. A legacy non-null block in profile.js is a problem;
  // under eeo 'answer', list the null private.eeoAnswers keys (names only) as ask-when-needed.
  const legacyEeo = (profile.policies || {}).eeoAnswers || {};
  if (Object.values(legacyEeo).some(v => v != null)) {
    problems.push('Move policies.eeoAnswers to private.js (eeoAnswers); the agent must not read EEO answers from profile.js.');
  }
  if ((profile.policies || {}).eeo === 'answer') {
    let priv = {};
    try { delete require.cache[require.resolve(P.private)]; priv = require(P.private) || {}; } catch {}
    const ea = priv.eeoAnswers || {};
    for (const k of ['gender', 'race', 'hispanicLatino', 'veteran', 'disability']) {
      if (ea[k] == null) g.unknown.push(`private.eeoAnswers.${k}`);
    }
  }
  if (g.todo.length) problems.push(`Fill in: ${g.todo.join(', ')}`);
  if (!resume || !fs.existsSync(resume)) problems.push(`Resume file missing: ${profile.resumeFile}`);
  problems.push(...Resume.resumeProblems(P));
  problems.push(...A.validateSkills(profile));
  problems.push(...A.validateWorkAuth(profile));
  problems.push(...A.validateLanguages(profile));
  problems.push(...A.validateDailyPageBudget(profile));
  if (clash.length) problems.push(`browser.cdpPort ${port} is also used by: ${clash.join(', ')}. Give each applicant its own port.`);
  if ((profile.commute || {}).mode !== 'OFF' && !process.env.GOOGLE_MAPS_API_KEY) problems.push('GOOGLE_MAPS_API_KEY not set (repo-root .env or applicant .env)');
  const enabled = Boards.enabledIds(profile);
  const feedIds = Boards.feedBoards().map(b => b.id);
  const rawBoards = Array.isArray((profile.search || {}).boards) ? profile.search.boards : [];
  const unknownBoards = rawBoards.filter(b => !Boards.ids().includes(b) && !feedIds.includes(b));
  if (unknownBoards.length) problems.push(`search.boards has unknown board(s): ${unknownBoards.join(', ')}. Available: ${Boards.browserBoards().map(b => b.id).join(', ')}${feedIds.length ? `. Feed boards (${feedIds.join(', ')}) are set up with search.employers, not search.boards` : ''}`);
  const feedInBoards = rawBoards.filter(b => feedIds.includes(b));
  if (feedInBoards.length) problems.push(`search.boards lists feed board(s): ${feedInBoards.join(', ')}. Feed boards are driven by search.employers (fetched with scripts/fetch_feeds.js), not search.boards.`);
  let catalogue = [];
  try { catalogue = A.loadEmployerCatalogue(); } catch (e) { problems.push(`Employer catalogue is broken: ${e.message}`); }
  problems.push(...A.validateEmployers(profile, catalogue), ...A.validateCommute(profile));
  problems.push(...A.validateFilterOptions(profile));
  problems.push(...envProblems(P.env), ...envProblems(A.ROOT_ENV_FILE));
  if (!fs.existsSync(P.chromeProfile)) problems.push('No Chrome profile yet (run: node scripts/launch_chrome.js, then sign in to each job board)');
  const jobsTracked = fs.existsSync(P.jobs) ? JSON.parse(fs.readFileSync(P.jobs, 'utf8') || '[]').length : 0;
  const secretNames = ['GOOGLE_MAPS_API_KEY', 'ATS_USERNAME', 'ATS_PASSWORD'];
  for (const b of enabled.map(Boards.get)) for (const name of signInSecrets(b)) if (!secretNames.includes(name)) secretNames.push(name);
  const secrets = Object.fromEntries(secretNames.map(k => [k, process.env[k] ? 'set' : 'missing']));
  const notes = termsNotes(enabled.map(Boards.get));
  return {
    problems,
    notes,
    unknown: g.unknown,
    boards: { enabled, available: Boards.browserBoards().map(b => `${b.id} (${b.name})`), feed: Boards.feedBoards().map(b => `${b.id} (${b.name})`) },
    secrets,
    cdpPort: port,
    jobsTracked,
  };
}

const norm = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasWord = (text, word) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(word)}(?![\\p{L}\\p{N}])`, 'iu').test(text);

/**
 * Does page text show this applicant? nameFound: both the first and the last name
 * appear as whole words (any order, any case); emailFound: the profile email appears.
 */
function identityIn(text, profile = {}) {
  const t = norm(text);
  const first = norm(profile.firstName);
  const last = norm(profile.lastName);
  const email = norm(profile.email);
  const real = v => v && !/^todo$/i.test(v);
  return {
    nameFound: !!(real(first) && real(last) && hasWord(t, first) && hasWord(t, last)),
    emailFound: !!(real(email) && t.includes(email)),
  };
}

module.exports = { ports, envProblems, signInSecrets, termsNotes, profileHealth, identityIn };
