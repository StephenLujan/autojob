/**
 * A sound and a desktop notification when the agent stops for the applicant
 * (a CAPTCHA, an anti-bot check, a sign-in, a question only they can answer).
 * CAPTCHA tokens expire in about 2 minutes, and the applicant may not be
 * watching the chat.
 *
 *   notify(message, { profile }) -> { sent, via?, reason? }   never throws
 *   notifyCommand(platform, env, has, message) -> { cmd, args, env } | { bell: true }   (pure)
 *
 * Windows: PowerShell plays a system sound and shows a tray balloon; the message
 * reaches it through the AUTOJOB_MSG environment variable, never inside the
 * script text. macOS: osascript, the message as an `on run argv` argument.
 * Linux: notify-send; inside a distrobox/toolbox container without it,
 * distrobox-host-exec notify-send; else the terminal bell on stderr.
 * Nothing is run through a shell. Messages are cut to 200 characters, with
 * control characters removed.
 *
 * Off when AUTOJOB_NO_NOTIFY is set (not '0'), when NODE_TEST_CONTEXT is set
 * (under node --test), or when the applicant's policies.notify is false.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const MAX_CHARS = 200;
const TITLE = 'autojob';
const WIN_SCRIPT = [
  '[System.Media.SystemSounds]::Exclamation.Play()',
  'Add-Type -AssemblyName System.Windows.Forms',
  'Add-Type -AssemblyName System.Drawing',
  '$n = New-Object System.Windows.Forms.NotifyIcon',
  '$n.Icon = [System.Drawing.SystemIcons]::Information',
  '$n.Visible = $true',
  `$n.ShowBalloonTip(10000, '${TITLE}', $env:AUTOJOB_MSG, [System.Windows.Forms.ToolTipIcon]::Warning)`,
  'Start-Sleep -Seconds 10',
  '$n.Dispose()',
].join('; ');
const MAC_SCRIPT = ['on run argv', `display notification (item 1 of argv) with title "${TITLE}" sound name "Glass"`, 'end run'];

/** One line of plain text, at most 200 characters, never starting with "-" (an option to the notifier). */
function sanitize(message) {
  return String(message == null ? '' : message)
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^-+\s*/, '')
    .slice(0, MAX_CHARS)
    .trim();
}

/** The command that shows `message` on this platform (message already sanitized). */
function notifyCommand(platform, env = {}, has = () => false, message = '') {
  if (platform === 'win32') {
    return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', WIN_SCRIPT], env: { ...env, AUTOJOB_MSG: message } };
  }
  if (platform === 'darwin') {
    return { cmd: 'osascript', args: [...MAC_SCRIPT.flatMap(l => ['-e', l]), message], env: { ...env } };
  }
  if (has('notify-send')) return { cmd: 'notify-send', args: [TITLE, message], env: { ...env } };
  if (has('/run/.containerenv') && has('distrobox-host-exec')) {
    return { cmd: 'distrobox-host-exec', args: ['notify-send', TITLE, message], env: { ...env } };
  }
  return { bell: true };
}

/** Why notifications are off, or null. */
function disabledReason(env = {}, profile = null) {
  if (env.AUTOJOB_NO_NOTIFY && env.AUTOJOB_NO_NOTIFY !== '0') return 'AUTOJOB_NO_NOTIFY';
  if (env.NODE_TEST_CONTEXT) return 'test run';
  if (profile && profile.policies && profile.policies.notify === false) return 'policies.notify is false';
  return null;
}

/** A command on PATH, or (for an absolute path) a file that exists. */
function defaultHas(name) {
  if (path.isAbsolute(name)) return fs.existsSync(name);
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of String(process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const file = path.join(dir, name + ext);
      try { fs.accessSync(file, fs.constants.X_OK); return true; } catch {}
    }
  }
  return false;
}

/**
 * Show `message` (sanitized). Spawns the notifier detached, without a shell, and
 * returns at once. opts: { profile, env, platform, has, spawnFn, stderr }.
 */
function notify(message, opts = {}) {
  try {
    const env = opts.env || process.env;
    const reason = disabledReason(env, opts.profile);
    if (reason) return { sent: false, reason };
    const text = sanitize(message);
    if (!text) return { sent: false, reason: 'empty message' };
    const c = notifyCommand(opts.platform || process.platform, env, opts.has || defaultHas, text);
    if (c.bell) { (opts.stderr || process.stderr).write('\x07'); return { sent: true, via: 'bell' }; }
    const child = (opts.spawnFn || spawn)(c.cmd, c.args, { env: c.env, detached: true, stdio: 'ignore', shell: false, windowsHide: true });
    if (child && typeof child.on === 'function') child.on('error', () => {});
    if (child && typeof child.unref === 'function') child.unref();
    return { sent: true, via: c.cmd };
  } catch {
    return { sent: false, reason: 'the notifier could not be started' };
  }
}

module.exports = { MAX_CHARS, sanitize, notifyCommand, disabledReason, defaultHas, notify };
