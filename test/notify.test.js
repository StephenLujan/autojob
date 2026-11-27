// scripts/lib/notify.js: the command for each platform, message sanitizing, and
// when notifications are off. No notifier is ever spawned: notify() gets a fake
// spawnFn that only records the call.
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../scripts/lib/notify');

const MSG = 'Solve the CAPTCHA in the Chrome window';
const has = names => name => names.includes(name);

test('sanitize: one line, no control characters, at most 200 characters, no leading dash', () => {
  assert.equal(N.sanitize('a\nb\tc\u0007d\u001b[31m'), 'a b c d [31m');
  assert.equal(N.sanitize('--help me'), 'help me');
  assert.equal(N.sanitize(' - x'), 'x');
  assert.equal(N.sanitize('x'.repeat(500)).length, N.MAX_CHARS);
  assert.equal(N.sanitize(null), '');
  assert.equal(N.sanitize(`$(rm -rf ~); \`id\` "quoted" 'single'`), `$(rm -rf ~); \`id\` "quoted" 'single'`, 'kept as plain text; never run by a shell');
});

test('win32: PowerShell with the message only in AUTOJOB_MSG', () => {
  const evil = "x'); Remove-Item C:\\ -Recurse; ('";
  const c = N.notifyCommand('win32', { PATH: 'C:\\Windows' }, has([]), evil);
  assert.equal(c.cmd, 'powershell.exe');
  assert.deepEqual(c.args.slice(0, 5), ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command']);
  const script = c.args[5];
  assert.ok(!script.includes(evil), 'the message is never part of the script');
  assert.match(script, /\$env:AUTOJOB_MSG/);
  assert.match(script, /SystemSounds\]::Exclamation\.Play\(\)/);
  assert.match(script, /ShowBalloonTip/);
  assert.equal(c.env.AUTOJOB_MSG, evil);
  assert.equal(c.env.PATH, 'C:\\Windows');
});

test('darwin: osascript with the message as an on run argv argument', () => {
  const c = N.notifyCommand('darwin', {}, has([]), MSG);
  assert.equal(c.cmd, 'osascript');
  assert.deepEqual(c.args.slice(0, 6), ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "autojob" sound name "Glass"', '-e', 'end run']);
  assert.equal(c.args[6], MSG);
  assert.equal(c.args.length, 7);
});

test('linux: notify-send, else distrobox-host-exec in a container, else the bell', () => {
  assert.deepEqual(N.notifyCommand('linux', {}, has(['notify-send']), MSG), { cmd: 'notify-send', args: ['autojob', MSG], env: {} });
  assert.deepEqual(N.notifyCommand('linux', {}, has(['/run/.containerenv', 'distrobox-host-exec']), MSG),
    { cmd: 'distrobox-host-exec', args: ['notify-send', 'autojob', MSG], env: {} });
  assert.deepEqual(N.notifyCommand('linux', {}, has(['distrobox-host-exec']), MSG), { bell: true }, 'not in a container');
  assert.deepEqual(N.notifyCommand('linux', {}, has([]), MSG), { bell: true });
});

test('off under AUTOJOB_NO_NOTIFY, NODE_TEST_CONTEXT and policies.notify false', () => {
  assert.equal(N.disabledReason({ AUTOJOB_NO_NOTIFY: '1' }), 'AUTOJOB_NO_NOTIFY');
  assert.equal(N.disabledReason({ AUTOJOB_NO_NOTIFY: '0' }), null);
  assert.equal(N.disabledReason({ NODE_TEST_CONTEXT: 'child-v8' }), 'test run');
  assert.equal(N.disabledReason({}, { policies: { notify: false } }), 'policies.notify is false');
  assert.equal(N.disabledReason({}, { policies: { notify: true } }), null);
  assert.equal(N.disabledReason({}, {}), null);
  // This very test runs under node --test, so the real environment is off too.
  assert.equal(N.disabledReason(process.env), process.env.AUTOJOB_NO_NOTIFY ? 'AUTOJOB_NO_NOTIFY' : 'test run');
});

test('notify spawns detached without a shell, and does nothing when off', () => {
  const calls = [];
  const spawnFn = (cmd, args, o) => { calls.push({ cmd, args, o }); return { on() {}, unref() {} }; };
  const r = N.notify(`  ${MSG}\n`, { env: {}, platform: 'linux', has: has(['notify-send']), spawnFn });
  assert.deepEqual(r, { sent: true, via: 'notify-send' });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['autojob', MSG]);
  assert.equal(calls[0].o.shell, false);
  assert.equal(calls[0].o.detached, true);
  assert.equal(calls[0].o.stdio, 'ignore');
  assert.deepEqual(N.notify(MSG, { env: { AUTOJOB_NO_NOTIFY: '1' }, platform: 'linux', has: has(['notify-send']), spawnFn }), { sent: false, reason: 'AUTOJOB_NO_NOTIFY' });
  assert.deepEqual(N.notify(MSG, { env: {}, profile: { policies: { notify: false } }, platform: 'linux', has: has(['notify-send']), spawnFn }), { sent: false, reason: 'policies.notify is false' });
  assert.deepEqual(N.notify('\n\t', { env: {}, platform: 'linux', has: has(['notify-send']), spawnFn }), { sent: false, reason: 'empty message' });
  assert.equal(calls.length, 1, 'nothing more was spawned');
});

test('notify never throws, and rings the bell without a notifier', () => {
  const thrower = () => { throw new Error('ENOENT'); };
  assert.deepEqual(N.notify(MSG, { env: {}, platform: 'darwin', has: has([]), spawnFn: thrower }), { sent: false, reason: 'the notifier could not be started' });
  let bell = '';
  assert.deepEqual(N.notify(MSG, { env: {}, platform: 'linux', has: has([]), stderr: { write: s => { bell += s; } } }), { sent: true, via: 'bell' });
  assert.equal(bell, '\x07');
});
