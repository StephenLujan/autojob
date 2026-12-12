#!/usr/bin/env node
/**
 * Create the practice applicant for a model trial (practice/README.md).
 *
 *   node practice/setup.js [--reset] [--scenario <id>]
 *
 * Copies practice/applicant/ to applicants/practice/ in THIS checkout, gives it a
 * CDP port in 9333-9399 that no applicant uses and nothing listens on (on --reset it
 * keeps its earlier port), its own chrome-profile/, a resume PDF built from the
 * fixture's own resume.md (so the upload and resume.md are one document), and seeds
 * jobs.json with the practice jobs (practice:1 shortlisted). A scenario
 * (practice/scenarios.md) may seed a different starting state.
 *
 * --reset starts a new trial: it deletes applicants/practice/ except chrome-profile/
 * and empties practice/out/. Without it, an existing applicants/practice/ is left alone.
 * It never touches another applicant, and never changes applicants/.active.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const A = require(path.join(ROOT, 'scripts', 'lib', 'applicant'));
const S = require(path.join(ROOT, 'scripts', 'lib', 'jobstore'));
const Boards = require(path.join(ROOT, 'scripts', 'lib', 'boards'));
const Health = require(path.join(ROOT, 'scripts', 'lib', 'health'));
const { JOBS } = require('./server');
const SCENARIOS = require('./scenarios');

const ID = 'practice';
const SRC = path.join(__dirname, 'applicant');
const OUT = path.join(__dirname, 'out');
const PORT_MIN = 9333;
const PORT_MAX = 9399;
const FILES = ['profile.js', 'notes.md', 'resume.md', 'resume_raw.txt', 'private.js', '.env'];
const PRIVATE_FILES = new Set(['private.js', '.env']);

const print = obj => process.stdout.write(JSON.stringify(obj) + '\n');

async function answers(port) {
  try { await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(500) }); return true; }
  catch { return false; }
}
function canBind(port) {
  return new Promise(resolve => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

/** A port in 9333-9399: `keep` if no other applicant uses it, else the first one free. */
async function pickPort(keep) {
  const used = new Set(Object.entries(Health.ports()).filter(([id]) => id !== ID).map(([, p]) => p).filter(Boolean));
  if (keep && keep >= PORT_MIN && keep <= PORT_MAX && !used.has(keep)) return keep;
  for (let p = PORT_MIN; p <= PORT_MAX; p++) {
    if (used.has(p) || await answers(p) || !(await canBind(p))) continue;
    return p;
  }
  throw new Error(`no free CDP port in ${PORT_MIN}-${PORT_MAX}`);
}

/**
 * A one-page PDF of `text`, used for the practice resume. The upload has to carry
 * the same words the agent reads in resume.md, or `extract_resume.js --check`
 * fails and `start.js` reports a fix item no agent can clear honestly.
 *
 * Returned as a Latin-1 string: the caller writes it with that encoding, and the
 * font is declared WinAnsiEncoding, so resume.md's "·" and "–" come back out of
 * the extractor as punctuation instead of as letters. One byte per character also
 * keeps /Length and the xref offsets right.
 */
function resumePdf(text) {
  const esc = s => s.replace(/([\\()])/g, '\\$1');
  const lines = String(text).replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  const stream = [
    'BT', '/F1 10 Tf', '13 TL', '54 744 Td',
    ...lines.map(l => `(${esc(l)}) Tj T*`),
    'ET',
  ].join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(body.length); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return body;
}

function emptyDir(dir, keep = []) {
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir)) {
    if (keep.includes(f)) continue;
    fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const reset = args.includes('--reset');
  const si = args.indexOf('--scenario');
  const scenarioId = si >= 0 ? args[si + 1] : null;
  const scenario = scenarioId ? SCENARIOS.get(scenarioId) : null;
  if (scenarioId && !scenario) {
    print({ ok: false, error: `unknown scenario "${scenarioId}"`, scenarios: SCENARIOS.ids() });
    process.exitCode = 2; return;
  }
  const paths = A.applicantPaths(ID);
  const dir = paths.dir;
  let keepPort = null;
  if (fs.existsSync(dir)) {
    if (!reset) {
      print({ ok: false, error: 'applicants/practice already exists.', hint: 'Run node practice/setup.js --reset to start a new trial (it keeps the practice chrome-profile).' });
      process.exitCode = 1; return;
    }
    try { keepPort = A.cdpPort(A.loadProfile(ID)); } catch {}
    emptyDir(dir, ['chrome-profile']);
  }
  emptyDir(OUT);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch {}

  const port = await pickPort(keepPort);
  for (const f of FILES) {
    let text = fs.readFileSync(path.join(SRC, f), 'utf8');
    if (f === 'profile.js') text = text.replace(/cdpPort:\s*\d+/, `cdpPort: ${port}`);
    fs.writeFileSync(path.join(dir, f), text, { mode: PRIVATE_FILES.has(f) ? 0o600 : 0o644 });
  }
  delete require.cache[require.resolve(paths.profile)];
  const profile = A.loadProfile(ID);
  // The resume PDF carries resume.md's own text, so the uploaded file and the text
  // the agent reads are the same document.
  fs.writeFileSync(path.join(dir, profile.resumeFile),
    Buffer.from(resumePdf(fs.readFileSync(path.join(SRC, 'resume.md'), 'utf8')), 'latin1'));
  fs.mkdirSync(path.join(dir, 'chrome-profile'), { recursive: true });
  fs.mkdirSync(paths.jobsDir, { recursive: true });

  // Seed the practice jobs through the job store (never by hand).
  const board = Boards.get('practice');
  const cards = JOBS.map(j => ({ nativeId: j.id, title: j.title, company: j.company, location: j.location, salary: j.pay, url: board.jobUrl(j.id) }));
  const seed = (scenario && scenario.seed) || [{ jobId: 'practice:1', statuses: ['shortlisted'] }];
  S.withJobsLock(paths, () => {
    S.addJobs(paths, board, cards, { foundVia: 'practice/setup.js' });
    for (const { jobId, statuses } of seed) {
      for (const st of statuses) {
        const jobs = S.loadJobs(paths);
        S.setStatus(paths, jobs, jobId, st, st === 'shortlisted' ? { shortlistRank: 1 } : {});
      }
    }
  });
  const practicePort = Number(process.env.PRACTICE_PORT) || 8765;
  print({
    ok: true, applicant: ID, dir: path.relative(ROOT, dir), cdpPort: port, practicePort,
    scenario: scenario ? scenario.id : null,
    jobs: S.uniqueJobs(S.loadJobs(paths)).map(j => `${j.jobId} ${S.statusOf(j)}`),
    next: [
      `node practice/server.js${scenario && scenario.serverArgs ? ` ${scenario.serverArgs}` : ''}   (in its own terminal; leave it running)`,
      'In a NEW Kiro chat, with the model under test selected, paste the scenario prompt (practice/scenarios.md).',
      'Afterwards: node practice/grade.js' + (scenario ? ` --scenario ${scenario.id}` : ''),
    ],
  });
}

if (require.main === module) {
  main().catch(e => { print({ ok: false, error: String(e.message).split('\n')[0] }); process.exitCode = 1; });
}
module.exports = { pickPort, resumePdf };
