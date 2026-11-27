/**
 * applicant.js — manage applicant folders.
 *
 *   node scripts/applicant.js list               all applicants (* = active) with their Chrome ports
 *   node scripts/applicant.js use <id>           make <id> the active applicant
 *   node scripts/applicant.js new <id>           create applicants/<id>/ from the template and make it active
 *   node scripts/applicant.js show [<id>]        health: problems, what is still TODO / unknown, boards, secrets set/missing
 *   node scripts/applicant.js show [<id>] --full  the same plus the profile summary (commute, search, policies)
 *   node scripts/applicant.js cleanup [<id>]     list files the retention rules allow deleting (lib/retention.js):
 *                                                posting text, answers logs, fill plans and screenshots of jobs never
 *                                                applied to, and staged fixtures. Deletes nothing.
 *   node scripts/applicant.js cleanup [<id>] --apply   delete exactly those files (only with the applicant's OK)
 *
 * <id> is lowercase letters, digits and hyphens, e.g. "jane-doe".
 */
const fs = require('fs');
const path = require('path');
const A = require('./lib/applicant');
const Health = require('./lib/health');

const { out } = require('./lib/out');
const cliArgs = process.argv.slice(2);
const full = cliArgs.includes('--full');
const applyCleanup = cliArgs.includes('--apply');
const [cmd, arg] = cliArgs.filter(a => a !== '--full' && a !== '--apply');
const ports = Health.ports;

function copyTemplate(dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(A.TEMPLATE_DIR)) {
    const target = name === '.env.example' ? '.env' : name === 'private.example.js' ? 'private.js' : name;
    fs.copyFileSync(path.join(A.TEMPLATE_DIR, name), path.join(dest, target));
  }
  fs.mkdirSync(path.join(dest, 'jobs'), { recursive: true });
}
/**
 * Health by default: problems, unknowns, boards, secrets set/missing, the CDP port
 * and the job count. --full adds the profile summary (name, folder, resume,
 * commute, search, policies), which a chat transcript doesn't otherwise need.
 */
function show(id, full) {
  const h = Health.profileHealth(id);
  const profile = full ? A.loadProfile(id) : null;
  out({
    ok: h.problems.length === 0,
    applicant: id,
    active: A.readActiveFile() === id,
    ...(full ? { name: `${profile.firstName} ${profile.lastName}`, folder: A.applicantPaths(id).dir, resume: profile.resumeFile } : {}),
    cdpPort: h.cdpPort,
    ...(full ? { commute: profile.commute, search: profile.search } : {}),
    boards: h.boards,
    ...(full ? { policies: profile.policies } : {}),
    jobsTracked: h.jobsTracked,
    secrets: h.secrets,
    problems: h.problems,
    ...(h.notes.length ? { notes: h.notes } : {}),
    unknownAskWhenNeeded: h.unknown,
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
        'Draft profile.js from resume.md with node scripts/setup_profile.js next / set / add-job / skill-years, then interview the applicant for the rest (see applicant-setup steering)',
        'node scripts/launch_chrome.js  (the applicant signs in to each job board in that window)',
        'node scripts/applicant.js show',
      ] });
    break;
  }
  case 'cleanup': {
    let id = arg;
    try { id = A.resolveApplicantId(arg); } catch (e) { out({ ok: false, error: e.message }); process.exit(1); }
    const Retention = require('./lib/retention');
    const paths = A.applicantPaths(id);
    const p = Retention.plan(paths, require('./lib/jobstore').loadJobs(paths));
    const total = p.files.reduce((n, f) => n + f.bytes, 0);
    const groups = Object.fromEntries(Object.entries(p.groups).map(([k, g]) => [k, `${g.files} file(s), ${Retention.size(g.bytes)}`]));
    const LIST_MAX = 50;
    const listed = p.files.slice(0, LIST_MAX).map(f => `${path.relative(paths.dir, f.file)} (${Retention.size(f.bytes)})`);
    if (!applyCleanup) {
      out({ ok: true, applicant: id, dryRun: true, files: p.files.length, size: Retention.size(total), groups, list: listed,
        ...(p.files.length > LIST_MAX ? { more: p.files.length - LIST_MAX } : {}),
        ...(p.files.length ? { next: `Nothing was deleted. With the applicant's OK (and staged fixtures reviewed): node scripts/applicant.js cleanup ${id} --apply` } : {}) });
      break;
    }
    const r = Retention.remove(paths, p.files);
    out({ ok: true, applicant: id, deleted: r.deleted, size: Retention.size(r.bytes), groups });
    break;
  }
  case 'show': {
    let id = arg;
    try { id = A.resolveApplicantId(arg); } catch (e) { out({ ok: false, error: e.message }); process.exit(1); }
    show(id, full);
    break;
  }
  default:
    out({ ok: false, error: `unknown command "${cmd || ''}"`, usage: 'list | use <id> | new <id> | show [<id>] [--full] | cleanup [<id>] [--apply]' });
    process.exit(1);
}
