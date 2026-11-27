// scripts/lib/boardsteps.js: step validation, argument handling and the
// interpreter's control flow (first failure stops, the after-step check, ifEmpty),
// with fake handlers. The real MWEJobs step lists run in test/browser/board-steps.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const BS = require('../scripts/lib/boardsteps');
const Boards = require('../scripts/lib/boards');
const Health = require('../scripts/lib/health');

const board = { id: 'x', loginUrl: 'https://x.example/login', loginFailedText: /wrong password/i, actions: { showAll: { run: () => 'ok' } } };

test('the MWEJobs actions validate, and search is its searchAction', () => {
  const mwe = Boards.get('mwejobs');
  for (const name of ['signIn', 'search', 'recordApplication']) {
    assert.deepEqual(BS.validateAction(mwe.actions[name], mwe), [], name);
  }
  assert.equal(mwe.searchAction, 'search');
  assert.deepEqual(mwe.actions.search.args, ['title', 'location']);
  assert.equal(mwe.actions.recordApplication.followUp, 'mwe-record');
  assert.ok(mwe.actions.applyHere.run, 'applyHere stays an in-page fallback');
  assert.match(mwe.actions.applyHere.description, /unconfirmed/);
  // recordApplication never clicks Save: no step targets the follow-up's saveSelector.
  const save = mwe.afterApply.find(f => f.id === 'mwe-record').saveSelector;
  const flat = mwe.actions.recordApplication.steps.flatMap(s => (s.then ? [s, s.then] : [s]));
  assert.ok(!flat.some(s => s.css === save || /save/i.test(s.text || '')), 'a step clicks Save');
  assert.deepEqual(Health.signInSecrets(mwe), ['MWE_USERNAME', 'MWE_PASSWORD']);
});

test('validateStep rejects bad steps with a reason', () => {
  const bad = [
    [{ type: 'teleport' }, /unknown step type/],
    [{ type: 'goto', to: 'http://plain.example' }, /board URL field name or an https URL/],
    [{ type: 'goto', to: 'searchFormUrl' }, /no URL field "searchFormUrl"/],
    [{ type: 'fill', label: 'A', css: '#a', value: 'x' }, /exactly one of label, css/],
    [{ type: 'fill', label: '(', value: 'x' }, /valid regex/],
    [{ type: 'fill', label: 'A' }, /exactly one of arg, value/],
    [{ type: 'fill', label: 'A', arg: 'nope' }, /not one of the action's args/],
    [{ type: 'fillSecret', label: 'P', env: 'lower' }, /env must be/],
    [{ type: 'select', css: '#s' }, /needs option/],
    [{ type: 'selectRadio', option: 'Yes' }, /needs question/],
    [{ type: 'click' }, /needs css/],
    [{ type: 'wait', ms: 120000 }, /ms must be/],
    [{ type: 'expectText', re: 'x', where: 'head' }, /where must be/],
    [{ type: 'failText', re: 'x', stop: 'whatever' }, /stop must be one of/],
    [{ type: 'failText', field: 'nope', stop: 'wrong-page' }, /is not a RegExp/],
    [{ type: 'inPage', fn: 'extractCards' }, /fn must be one of/],
    [{ type: 'inPage', action: 'missing' }, /no in-page action "missing"/],
    [{ type: 'ifEmpty', near: 'Date' }, /needs then/],
    [{ type: 'ifEmpty', near: 'Date', then: { type: 'ifEmpty', css: '#a', then: { type: 'wait', ms: 1 } } }, /cannot be nested/],
  ];
  for (const [step, re] of bad) {
    const errs = BS.validateStep(step, { args: ['title'], board });
    assert.ok(errs.some(e => re.test(e)), `${JSON.stringify(step)}: ${errs.join('; ')}`);
  }
  const good = [
    { type: 'goto', to: 'loginUrl' }, { type: 'goto', to: 'https://x.example/a' },
    { type: 'fill', label: '^Title', arg: 'title' }, { type: 'fill', css: '#q', value: 'x' },
    { type: 'fillSecret', label: '^Password', env: 'X_PASSWORD' }, { type: 'select', css: '#s', option: 'A' },
    { type: 'selectRadio', question: 'Q', option: 'Yes' }, { type: 'click', css: '#b' }, { type: 'clickText', text: 'Go' },
    { type: 'wait', ms: 10 }, { type: 'expectUrl', re: 'done' }, { type: 'expectText', re: 'Results', where: 'title' },
    { type: 'failText', field: 'loginFailedText', stop: 'login-failed' }, { type: 'inPage', fn: 'signedIn', expect: true },
    { type: 'inPage', action: 'showAll' }, { type: 'ifEmpty', near: 'Date', then: { type: 'click', css: '#today' } },
  ];
  for (const step of good) assert.deepEqual(BS.validateStep(step, { args: ['title'], board }), [], JSON.stringify(step));
});

test('validateAction: steps xor run, args are names, report refs', () => {
  assert.deepEqual(BS.validateAction({ steps: [] }), ['steps must be a non-empty array']);
  assert.match(BS.validateAction({ steps: [{ type: 'wait', ms: 1 }], run: () => 1 })[0], /either steps or run/);
  assert.ok(BS.validateAction({ args: [1], steps: [{ type: 'wait', ms: 1 }] }).some(e => /args must be/.test(e)));
  assert.ok(BS.validateAction({ steps: [{ type: 'wait', ms: 1 }], report: { d: { css: '#a', near: 'b' } } }).some(e => /report\.d/.test(e)));
  assert.match(BS.validateAction({ steps: [{ type: 'click' }] })[0], /^step 1 click: needs css/);
});

test('the board registry refuses a board with an invalid step list', () => {
  const mod = { id: 'bad', name: 'Bad', hosts: ['bad.example'], accountUrl: 'https://bad.example/a', searchFormUrl: 'https://bad.example/s',
    jobUrl: () => null, extractCards: () => [], actions: { go: { steps: [{ type: 'click' }] } } };
  assert.throws(() => Boards.buildRegistry([{ file: 'bad.js', mod }]), /bad\.js: action "go": step 1 click: needs css/);
  const noSteps = { ...mod, actions: {}, searchAction: 'search' };
  assert.throws(() => Boards.buildRegistry([{ file: 'bad.js', mod: noSteps }]), /searchAction "search" is not an action with steps/);
});

test('resolveArgs maps positional arguments and prints usage when one is missing', () => {
  const act = { args: ['title', 'location'], steps: [] };
  assert.deepEqual(BS.resolveArgs('mwejobs', 'search', act, ['Cook', 'Baltimore, MD']), { args: { title: 'Cook', location: 'Baltimore, MD' } });
  assert.deepEqual(BS.resolveArgs('mwejobs', 'search', act, ['Cook']), { error: 'usage: pw.js boardAction mwejobs search "<title>" "<location>"' });
  assert.deepEqual(BS.resolveArgs('mwejobs', 'signIn', { steps: [] }, []), { args: {} });
});

function fakeHandlers(log, overrides = {}) {
  const ok = type => async (step, value) => { log.push(value === undefined ? type : `${type}=${value}`); return { ok: true }; };
  return {
    goto: ok('goto'), fill: ok('fill'), fillSecret: ok('fillSecret'), select: ok('select'), selectRadio: ok('selectRadio'),
    click: ok('click'), clickText: ok('clickText'), expectUrl: ok('expectUrl'), expectText: ok('expectText'),
    failText: ok('failText'), inPage: ok('inPage'),
    wait: async ms => { log.push(`wait ${ms}`); },
    isEmpty: async () => ({ ok: true, empty: true }),
    ...overrides,
  };
}

test('run: steps in order with argument values; the first failure stops with its step number', async () => {
  const act = { args: ['title'], steps: [{ type: 'goto', to: 'loginUrl' }, { type: 'fill', label: 'T', arg: 'title' }, { type: 'wait', ms: 5 }, { type: 'click', css: '#go' }, { type: 'expectText', re: 'R' }] };
  const log = [];
  const r = await BS.run(act, { title: 'Cook' }, fakeHandlers(log));
  assert.equal(r.ok, true);
  assert.equal(r.steps, 5);
  assert.deepEqual(log, ['goto', 'fill=Cook', 'wait 5', 'click', 'expectText']);
  const log2 = [];
  const failed = await BS.run(act, { title: 'Cook' }, fakeHandlers(log2, { click: async () => ({ ok: false, stop: 'layout-changed', error: 'gone' }) }));
  assert.deepEqual(failed, { ok: false, stop: 'layout-changed', error: 'gone', step: 4, stepType: 'click' });
  assert.deepEqual(log2, ['goto', 'fill=Cook', 'wait 5'], 'nothing ran after the failure');
});

test('run: the after-step check (the wall check) stops the run after the step that hit it', async () => {
  const act = { steps: [{ type: 'goto', to: 'loginUrl' }, { type: 'click', css: '#a' }, { type: 'click', css: '#b' }] };
  const log = [];
  let n = 0;
  const r = await BS.run(act, {}, fakeHandlers(log), { afterStep: async () => (++n === 2 ? { ok: false, stop: 'wall', error: 'paused' } : null) });
  assert.deepEqual(r, { ok: false, stop: 'wall', error: 'paused', step: 2, stepType: 'click' });
  assert.deepEqual(log, ['goto', 'click']);
});

test('run: ifEmpty runs its step only on a blank field', async () => {
  const act = { steps: [{ type: 'ifEmpty', near: 'Date', then: { type: 'click', css: '#today' } }] };
  const blank = [];
  assert.equal((await BS.run(act, {}, fakeHandlers(blank))).ok, true);
  assert.deepEqual(blank, ['click']);
  const filled = [];
  const r = await BS.run(act, {}, fakeHandlers(filled, { isEmpty: async () => ({ ok: true, empty: false }) }));
  assert.deepEqual(filled, []);
  assert.equal(r.done[0].info, 'not blank; skipped');
  const missing = await BS.run(act, {}, fakeHandlers([], { isEmpty: async () => ({ ok: false, stop: 'layout-changed', error: 'no field' }) }));
  assert.equal(missing.stop, 'layout-changed');
});

test('dateIn gives YYYY-MM-DD in a time zone', () => {
  const lateUtc = new Date('2026-11-27T03:30:00Z'); // 22:30 on Nov 26 in New York
  assert.equal(BS.dateIn('America/New_York', lateUtc), '2026-11-26');
  assert.equal(BS.dateIn('UTC', lateUtc), '2026-11-27');
});
