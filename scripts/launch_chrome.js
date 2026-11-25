/**
 * launch_chrome.js — start the active applicant's dedicated debug Chrome.
 *
 * Each applicant gets their own Chrome user-data dir (applicants/<id>/chrome-profile)
 * and their own remote-debugging port (profile.browser.cdpPort), so two
 * applicants' logins can never mix. The window stays open after this script
 * exits; the agent's scripts attach to it over CDP.
 *
 *   node scripts/launch_chrome.js [--applicant <id>] [--url <start url>] [--dry-run]
 *
 * Opens the account page of the applicant's first job board unless --url is given.
 *
 * Chrome is found at the usual install paths; set CHROME_PATH to override.
 * A dedicated --user-data-dir is REQUIRED: since Chrome 136, Chrome ignores
 * --remote-debugging-port when pointed at the everyday default profile.
 */
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { getContext } = require('./lib/context');
const { cdpPort } = require('./lib/applicant');
const Boards = require('./lib/boards');

const ctx = getContext();
const out = obj => process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
const args = [...ctx.argv];
const dryRun = args.includes('--dry-run');
const urlIdx = args.indexOf('--url');
// Unknown board ids are reported by `applicant.js show`; skip them here.
const firstBoard = Boards.enabledIds(ctx.profile).map(id => Boards.list().find(b => b.id === id)).find(Boolean);
const startUrl = urlIdx !== -1 ? args[urlIdx + 1] : (firstBoard ? firstBoard.accountUrl : 'about:blank');
const port = cdpPort(ctx.profile);

function findChrome() {
  if (process.env.CHROME_PATH) return fs.existsSync(process.env.CHROME_PATH) ? process.env.CHROME_PATH : null;
  const candidates = [];
  if (process.platform === 'win32') {
    for (const base of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean)) {
      candidates.push(path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else {
    for (const bin of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
      try { candidates.push(execFileSync('which', [bin], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch {}
    }
    // Fallback: the Chrome for Testing build that Playwright downloads (newest first).
    // Fine for sites with email/password logins; Google sign-in may refuse it.
    const pw = path.join(require('os').homedir(), '.cache', 'ms-playwright');
    if (fs.existsSync(pw)) {
      for (const d of fs.readdirSync(pw).filter(n => /^chromium-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))) {
        candidates.push(path.join(pw, d, 'chrome-linux64', 'chrome'), path.join(pw, d, 'chrome-linux', 'chrome'));
      }
    }
  }
  return candidates.find(p => p && fs.existsSync(p)) || null;
}

async function probe() {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

async function main() {
  const running = await probe();
  if (running) {
    out({ ok: true, alreadyRunning: true, applicant: ctx.id, port, browser: running.Browser,
      note: `Something is already listening on port ${port}. If it is not ${ctx.id}'s window, close it, or give this applicant a different browser.cdpPort.` });
    return;
  }
  const chrome = findChrome();
  if (!chrome) { out({ ok: false, error: 'Chrome not found. Install Google Chrome, or set CHROME_PATH to chrome.exe.' }); process.exit(1); }

  fs.mkdirSync(ctx.paths.chromeProfile, { recursive: true });
  const chromeArgs = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${ctx.paths.chromeProfile}`,
    '--no-first-run',
    '--no-default-browser-check',
    startUrl,
  ];
  if (dryRun) { out({ ok: true, dryRun: true, chrome, args: chromeArgs }); return; }

  const child = spawn(chrome, chromeArgs, { detached: true, stdio: 'ignore' });
  child.unref();

  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 500));
    const v = await probe();
    if (v) {
      out({ ok: true, launched: true, applicant: ctx.id, port, browser: v.Browser, profileDir: ctx.paths.chromeProfile });
      return;
    }
  }
  out({ ok: false, error: `Chrome started but port ${port} did not answer within 15s. If a Chrome window for this profile was already open WITHOUT remote debugging, close it and run this again.` });
  process.exit(1);
}

main().catch(e => { out({ ok: false, error: e.message }); process.exit(1); });
