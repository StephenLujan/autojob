/**
 * applicant.js — manage applicant folders.
 *
 *   node scripts/applicant.js list               all applicants (* = active) with their Chrome ports
 *   node scripts/applicant.js use <id>           make <id> the active applicant
 *   node scripts/applicant.js new <id>           create applicants/<id>/ from the template and make it active
 *   node scripts/applicant.js show [<id>]        summary + what is still TODO / unknown
 *
 * <id> is lowercase letters, digits and hyphens, e.g. "jane-doe".
 */
const fs = require('fs');
const path = require('path');
const A = require('./lib/applicant');
const Boards = require('./lib/boards');
const Resume = require('./lib/resume');

const out = obj => process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
const [cmd, arg] = process.argv.slice(2);

function ports() {
  const map = {};
  for (const id of A.listApplicants()) {
    try { map[id] = A.cdpPort(A.loadProfile(id)); } catch { map[id] = null; }
  }
  return map;
}

function copyTemplate(dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(A.TEMPLATE_DIR)) {
    const target = name === '.env.example' ? '.env' : name === 'private.example.js' ? 'private.js' : name;
    fs.copyFileSync(path.join(A.TEMPLATE_DIR, name), path.join(dest, target));
  }
  fs.mkdirSync(path.join(dest, 'jobs'), { recursive: true });
}

/** Unquoted .env values containing " #" or "#" get cut off by dotenv. Report the keys, never the values. */
function envProblems(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const v = m[2].trim();
    if (/^(['"`]).*\1$/.test(v)) continue;
    if (v.includes('#')) out.push(`${path.relative(A.ROOT, file)}: ${m[1]} contains "#" and is not quoted, so everything after the # is lost. Wrap the value in single quotes: ${m[1]}='...'`);
  }
  return out;
}

function show(id) {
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
  const jobsCount = fs.existsSync(P.jobs) ? JSON.parse(fs.readFileSync(P.jobs, 'utf8') || '[]').length : 0;
  out({
    ok: problems.length === 0,
    applicant: id,
    active: A.readActiveFile() === id,
    name: `${profile.firstName} ${profile.lastName}`,
    folder: P.dir,
    resume: profile.resumeFile,
    cdpPort: port,
    commute: profile.commute,
    search: profile.search,
    boards: { enabled, available: Boards.browserBoards().map(b => `${b.id} (${b.name})`), feed: Boards.feedBoards().map(b => `${b.id} (${b.name})`) },
    policies: profile.policies,
    jobsTracked: jobsCount,
    secrets: {
      GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY ? 'set' : 'missing',
      ATS_USERNAME: process.env.ATS_USERNAME ? 'set' : 'missing',
      ATS_PASSWORD: process.env.ATS_PASSWORD ? 'set' : 'missing',
    },
    problems,
    unknownAskWhenNeeded: g.unknown,
  });
}

switch (cmd) {
  case 'list': {
    const active = A.readActiveFile();
    const map = ports();
    out({ ok: true, active, applicants: A.listApplicants().map(id => ({ id, active: id === active, cdpPort: map[id] })) });
    break;
  }
  case 'use': {
    if (!arg) { out({ ok: false, error: 'usage: applicant.js use <id>' }); process.exit(1); }
    if (!A.listApplicants().includes(arg)) { out({ ok: false, error: `no applicant "${arg}"`, known: A.listApplicants() }); process.exit(1); }
    fs.writeFileSync(A.ACTIVE_FILE, arg + '\n');
    out({ ok: true, active: arg });
    break;
  }
  case 'new': {
    if (!arg || !A.ID_RE.test(arg)) { out({ ok: false, error: 'usage: applicant.js new <id>   (lowercase letters, digits, hyphens; e.g. jane-doe)' }); process.exit(1); }
    const dest = A.applicantPaths(arg).dir;
    if (fs.existsSync(dest)) { out({ ok: false, error: `${dest} already exists` }); process.exit(1); }
    // Ports in use before the copy: the new folder's template port must not count as taken.
    const used = new Set(Object.values(ports()).filter(Boolean));
    copyTemplate(dest);
    A.restrictPermissions(dest);
    let port = A.DEFAULT_CDP_PORT;
    while (used.has(port)) port++;
    const profileFile = A.applicantPaths(arg).profile;
    fs.writeFileSync(profileFile, fs.readFileSync(profileFile, 'utf8').replace(/cdpPort:\s*\d+/, `cdpPort: ${port}`));
    fs.writeFileSync(A.ACTIVE_FILE, arg + '\n');
    out({ ok: true, created: dest, active: arg, cdpPort: port,
      ...(process.platform === 'win32' ? { permissionsNote:
        `Windows: to limit this folder to the current account, run in PowerShell (with the person's OK): icacls "${dest}" /inheritance:r /grant:r "${process.env.USERNAME || '<your Windows user name>'}:(OI)(CI)F"` } : {}),
      next: [
        `Put the resume PDF in ${dest}`,
        'node scripts/extract_resume.js, then structure resume.md and run: node scripts/extract_resume.js --check',
        'Draft profile.js from resume.md, then interview the applicant for the rest (see applicant-setup steering)',
        'node scripts/launch_chrome.js  (the applicant signs in to each job board in that window)',
        'node scripts/applicant.js show',
      ] });
    break;
  }
  case 'show': {
    let id = arg;
    try { id = A.resolveApplicantId(arg); } catch (e) { out({ ok: false, error: e.message }); process.exit(1); }
    show(id);
    break;
  }
  default:
    out({ ok: false, error: `unknown command "${cmd || ''}"`, usage: 'list | use <id> | new <id> | show [<id>]' });
    process.exit(1);
}
