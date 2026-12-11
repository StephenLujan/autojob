// Shared helpers for browser tests: a throwaway repo copy with a fixture
// applicant, a headless Chromium on a free test port (9333-9399) with its own
// profile, a local HTTP server, and a way to run a script against them.
// Never touches the real applicants/ or the real applicants' Chrome (9222, 9223).
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
const PORT_MIN = 9333;
const PORT_MAX = 9399;

function executablePath() {
  try { return require('playwright').chromium.executablePath(); } catch { return ''; }
}

function chromiumAvailable() {
  const exe = executablePath();
  return !!exe && fs.existsSync(exe);
}

async function answers(port) {
  try {
    await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(500) });
    return true; // any HTTP answer means something is listening there
  } catch { return false; }
}

function canBind(port) {
  return new Promise(resolve => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

const taken = new Set(); // ports handed out in this process

// `node --test test/` runs test files in parallel, one process each, so a port is also
// reserved with a lock file that other test processes see (removed when this process exits).
const LOCK_DIR = path.join(os.tmpdir(), 'autojob-test-cdp-ports');
const held = [];
process.on('exit', () => { for (const f of held) { try { fs.unlinkSync(f); } catch {} } });
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** Reserve `port` across test processes; false when a live process holds it. */
function reserve(port) {
  fs.mkdirSync(LOCK_DIR, { recursive: true });
  const file = path.join(LOCK_DIR, `${port}.lock`);
  for (let tries = 0; tries < 2; tries++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      held.push(file);
      return true;
    } catch (e) { if (e.code !== 'EEXIST') throw e; }
    let owner = 0;
    try { owner = Number(fs.readFileSync(file, 'utf8')); } catch { continue; }
    if (!owner || alive(owner)) return false; // an empty file is a lock being written
    try { fs.unlinkSync(file); } catch {} // left by a test process that was killed
  }
  return false;
}

/**
 * A port in 9333-9399 where nothing answers /json/version, a bind succeeds and no other
 * test process holds it. Searched from the top, because practice/setup.js picks its
 * port from the bottom of the same range.
 */
async function freePort() {
  for (let p = PORT_MAX; p >= PORT_MIN; p--) {
    if (taken.has(p)) continue;
    if (await answers(p)) continue;
    if (!(await canBind(p))) continue;
    if (!reserve(p)) continue;
    taken.add(p);
    return p;
  }
  throw new Error(`no free CDP test port in ${PORT_MIN}-${PORT_MAX}`);
}

/**
 * Temp repo copy with applicant "fixture" made active.
 * profile: merged over a minimal profile (browser.cdpPort is always set explicitly).
 * privateData: object written as private.js. env: object written as the applicant .env.
 * jobs: array written as jobs/jobs.json. boards: { '<id>.js': source } extra board modules.
 */
async function makeRepo({ profile = {}, privateData = {}, env = {}, jobs, boards = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-browser-'));
  fs.cpSync(path.join(REPO, 'scripts'), path.join(root, 'scripts'), { recursive: true });
  fs.cpSync(path.join(REPO, 'applicants', '_template'), path.join(root, 'applicants', '_template'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(root, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir');
  const dir = path.join(root, 'applicants', 'fixture');
  fs.mkdirSync(path.join(dir, 'jobs'), { recursive: true });
  const port = (profile.browser && profile.browser.cdpPort) || await freePort();
  const full = {
    firstName: 'Test', lastName: 'Applicant', email: 'test@example.com', resumeFile: 'resume.pdf',
    commute: { mode: 'OFF' }, search: { boards: [] }, policies: { submit: 'approve-each' },
    ...profile,
    browser: { ...(profile.browser || {}), cdpPort: port },
  };
  fs.writeFileSync(path.join(dir, 'profile.js'), `module.exports = ${JSON.stringify(full, null, 2)};\n`);
  fs.writeFileSync(path.join(dir, 'private.js'), `module.exports = ${JSON.stringify(privateData, null, 2)};\n`);
  fs.writeFileSync(path.join(dir, '.env'),
    Object.entries(env).map(([k, v]) => `${k}='${v}'`).join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'resume.pdf'), '%PDF-1.4\n% dummy resume for tests\n%%EOF\n');
  if (jobs) fs.writeFileSync(path.join(dir, 'jobs', 'jobs.json'), JSON.stringify(jobs, null, 2));
  for (const [name, src] of Object.entries(boards)) {
    fs.writeFileSync(path.join(root, 'scripts', 'boards', name), src);
  }
  fs.writeFileSync(path.join(root, 'applicants', '.active'), 'fixture\n');
  return { root, dir, port };
}

/**
 * Spawn headless Chromium on `port` with a profile inside `root` (or `userDataDir`,
 * e.g. the fixture applicant's chrome-profile). Returns { port, stop }.
 */
async function startChrome(root, port, { userDataDir = path.join(root, 'chrome') } = {}) {
  // Its own process group (not on Windows), so stop() can end Chrome's helper processes
  // too; they otherwise keep writing into the profile after the main process exits.
  const group = process.platform !== 'win32';
  const child = spawn(executablePath(), [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`,
    '--no-first-run', '--no-default-browser-check', 'about:blank',
  ], { stdio: 'ignore', detached: group });
  const exited = new Promise(resolve => child.once('exit', resolve));
  // 30 s: with node --test test/ running test files in parallel, a loaded machine can take over 10 s.
  const deadline = Date.now() + 30000;
  let up = false;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(500) });
      if (r.ok) { up = true; break; }
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  const groupAlive = () => { try { process.kill(-child.pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const stop = async () => {
    if (!group) {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exited;
      return;
    }
    try { process.kill(-child.pid, 'SIGTERM'); } catch {}
    await exited;
    for (const [signal, ms] of [[null, 3000], ['SIGKILL', 2000]]) {
      if (signal && groupAlive()) { try { process.kill(-child.pid, signal); } catch {} }
      const until = Date.now() + ms;
      while (groupAlive() && Date.now() < until) await new Promise(r => setTimeout(r, 50));
    }
  };
  if (!up) { await stop(); throw new Error(`headless Chromium did not answer on port ${port} within 30 s`); }
  return { port, stop };
}

/**
 * Local HTTP server on 127.0.0.1 (random port). routes: { '/path': html | (req, res) => {} }.
 * Every POST body is recorded in `posts` as { path, body }.
 */
async function startServer(routes = {}) {
  const posts = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const handle = () => {
      const route = routes[url.pathname];
      if (route === undefined) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
      if (typeof route === 'function') { route(req, res); return; }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(route);
    };
    if (req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => { posts.push({ path: url.pathname, body }); handle(); });
    } else handle();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const close = () => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()); });
  return { origin, posts, close };
}

/** Env for child scripts: no CDP_URL / AUTOJOB_APPLICANT leaking in, no desktop notifications. */
function safeEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.CDP_URL;
  delete env.AUTOJOB_APPLICANT;
  env.AUTOJOB_NO_NOTIFY = '1';
  return env;
}

/**
 * Run <root>/scripts/<script> with args. Resolves { status, json, stdout, stderr }.
 * Asynchronous on purpose: a spawnSync would block this process's event loop,
 * and with it the startServer() pages the script's Chrome is loading.
 */
function runScript(root, script, args = [], env = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(root, 'scripts', script), ...args],
      { cwd: root, env: safeEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', d => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', d => { stderr += d; });
    const timer = setTimeout(() => child.kill(), 90000);
    child.on('close', status => {
      clearTimeout(timer);
      let json = null;
      try { json = JSON.parse(stdout); } catch {}
      resolve({ status, json, stdout, stderr });
    });
  });
}

/**
 * A captured page made safe to serve locally: a Content-Security-Policy meta tag right
 * after <head> stops Chrome loading its images, styles and fonts from the live sites.
 */
function offline(html) {
  const meta = '<meta http-equiv="Content-Security-Policy" content="default-src \'self\' \'unsafe-inline\' data:">';
  const m = /<head[^>]*>/i.exec(html);
  return m ? html.slice(0, m.index + m[0].length) + meta + html.slice(m.index + m[0].length) : meta + html;
}

function removeRepo(root) {
  // Chrome's helper processes can still write into the profile for a moment after the
  // main process exits (seen as ENOTEMPTY); keep retrying with a growing delay.
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

module.exports = {
  REPO, PORT_MIN, PORT_MAX,
  chromiumAvailable, freePort, makeRepo, startChrome, startServer, safeEnv, runScript, removeRepo, offline,
};
