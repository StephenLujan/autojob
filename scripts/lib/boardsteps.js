/**
 * Board actions as data: a fixed sequence of steps a board module declares
 * instead of in-page code (`actions.<name>.steps`), run by
 * `pw.js boardAction <board> <name> [args...]`. Each step is tried once; the
 * first one that fails stops the run with { stop, step, stepType, url, heading }.
 * After every step pw.js checks the board's blockedText (stop 'wall').
 *
 * Action fields:
 *   description  one line for the action list
 *   args         names of the positional arguments, e.g. ['title', 'location']
 *   steps        the step list (below)
 *   followUp     a follow-up id (e.g. 'mwe-record'): the values the steps set are
 *                logged to that follow-up of the --job given, for jobs.js review
 *   report       { name: fieldRef } values read after the last step
 *   timeZone     IANA zone; the output adds todayThere (YYYY-MM-DD in that zone)
 *   hint         printed after a successful run (<jobId> is replaced by --job)
 *
 * A fieldRef is { css } | { label } (a regex for the field's label, name or id) |
 * { near } (text next to the field, e.g. a table cell).
 *
 * Steps:
 *   goto        { to }                 a board URL field ('loginUrl', 'searchFormUrl') or an https URL;
 *                                      paced and budgeted like pw.js goto
 *   fill        { label | css, arg | value }
 *   fillSecret  { label | css, env }   a value from the applicant .env, never printed; refused
 *                                      while the board's sign-in is blocked (login guard)
 *   select      { label | css, option }        a real <select>
 *   selectRadio { question, option }
 *   click       { css }                refuses a final Submit / board save button (submit-like)
 *   clickText   { text }               a button or link by its visible text (same refusal)
 *   wait        { ms }                 at most 60000
 *   expectUrl   { re }                 else stop wrong-page
 *   expectText  { re, where? }         where: 'body' (default) or 'title'; else stop wrong-page
 *   failText    { re | field, stop, error?, hint? }   the page text matches -> that stop
 *                                      (field: a RegExp board field, e.g. 'loginFailedText';
 *                                      stop 'login-failed' records the failed sign-in)
 *   inPage      { fn | action, expect?, stop?, error? }   a board in-page function ('signedIn',
 *                                      'applyType') or another action's run(); with expect, a
 *                                      different result is a stop
 *   ifEmpty     { css | label | near, then: <step> }      run `then` only when the field is blank
 * Any step may carry `name` (how the answers log names the field).
 */
const STOP_CODES = new Set(['wrong-page', 'login-failed', 'layout-changed', 'needs-applicant', 'wall', 'captcha']);
const IN_PAGE_FNS = new Set(['signedIn', 'applyType']);
const MAX_WAIT_MS = 60000;

const str = v => typeof v === 'string' && v.length > 0;
function validRegex(source) {
  if (!str(source)) return false;
  try { new RegExp(source, 'i'); return true; } catch { return false; }
}
const oneOf = (step, keys) => keys.filter(k => step[k] !== undefined).length === 1;

/** Problems with one step (empty when valid). ctx: { args, board, nested } */
function validateStep(step, ctx = {}) {
  const errs = [];
  const args = ctx.args || [];
  const board = ctx.board || {};
  if (!step || typeof step !== 'object') return ['a step must be an object'];
  const need = (ok, what) => { if (!ok) errs.push(`${step.type}: ${what}`); };
  const fieldRef = keys => need(oneOf(step, keys) && keys.some(k => str(step[k])), `needs exactly one of ${keys.join(', ')}`);
  const labelRegex = () => { if (step.label !== undefined) need(validRegex(step.label), 'label must be a valid regex'); };
  switch (step.type) {
    case 'goto':
      need(str(step.to) && (/^https:\/\//.test(step.to) || /^[a-zA-Z]\w*$/.test(step.to)), 'to must be a board URL field name or an https URL');
      if (str(step.to) && !/^https?:/.test(step.to) && Object.keys(board).length) need(typeof board[step.to] === 'string', `the board has no URL field "${step.to}"`);
      break;
    case 'fill':
      fieldRef(['label', 'css']); labelRegex();
      need(oneOf(step, ['arg', 'value']), 'needs exactly one of arg, value');
      if (step.arg !== undefined) need(args.includes(step.arg), `arg "${step.arg}" is not one of the action's args (${args.join(', ') || 'none'})`);
      if (step.value !== undefined) need(typeof step.value === 'string', 'value must be a string');
      break;
    case 'fillSecret':
      fieldRef(['label', 'css']); labelRegex();
      need(/^[A-Z][A-Z0-9_]*$/.test(step.env || ''), 'env must be an .env variable name');
      break;
    case 'select':
      fieldRef(['label', 'css']);
      need(str(step.option), 'needs option');
      break;
    case 'selectRadio':
      need(str(step.question), 'needs question');
      need(str(step.option), 'needs option');
      break;
    case 'click': need(str(step.css), 'needs css'); break;
    case 'clickText': need(str(step.text), 'needs text'); break;
    case 'wait': need(Number.isFinite(step.ms) && step.ms > 0 && step.ms <= MAX_WAIT_MS, `ms must be 1-${MAX_WAIT_MS}`); break;
    case 'expectUrl': need(validRegex(step.re), 're must be a valid regex'); break;
    case 'expectText':
      need(validRegex(step.re), 're must be a valid regex');
      need(step.where === undefined || ['body', 'title'].includes(step.where), "where must be 'body' or 'title'");
      break;
    case 'failText':
      need(oneOf(step, ['re', 'field']), 'needs exactly one of re, field');
      if (step.re !== undefined) need(validRegex(step.re), 're must be a valid regex');
      if (step.field !== undefined && Object.keys(board).length) need(board[step.field] instanceof RegExp, `the board field "${step.field}" is not a RegExp`);
      need(STOP_CODES.has(step.stop), `stop must be one of ${[...STOP_CODES].join(', ')}`);
      break;
    case 'inPage':
      need(oneOf(step, ['fn', 'action']), 'needs exactly one of fn, action');
      if (step.fn !== undefined) need(IN_PAGE_FNS.has(step.fn), `fn must be one of ${[...IN_PAGE_FNS].join(', ')}`);
      if (step.action !== undefined && Object.keys(board).length) {
        const a = (board.actions || {})[step.action];
        need(!!a && typeof a.run === 'function', `the board has no in-page action "${step.action}"`);
      }
      if (step.stop !== undefined) need(STOP_CODES.has(step.stop), `stop must be one of ${[...STOP_CODES].join(', ')}`);
      break;
    case 'ifEmpty':
      fieldRef(['css', 'label', 'near']);
      if (ctx.nested) errs.push('ifEmpty: cannot be nested');
      else if (!step.then) errs.push('ifEmpty: needs then');
      else errs.push(...validateStep(step.then, { ...ctx, nested: true }).map(e => `ifEmpty.then ${e}`));
      if (step.then && step.then.type === 'ifEmpty') errs.push('ifEmpty: cannot be nested');
      break;
    default:
      errs.push(`unknown step type "${step.type}"`);
  }
  return errs;
}

/** Problems with a board action that declares steps (empty when valid). */
function validateAction(action, board = {}) {
  if (!action || !Array.isArray(action.steps) || !action.steps.length) return ['steps must be a non-empty array'];
  if (action.run) return ['an action has either steps or run, not both'];
  const errs = [];
  const args = action.args || [];
  if (!Array.isArray(args) || !args.every(str)) errs.push('args must be an array of names');
  action.steps.forEach((s, i) => errs.push(...validateStep(s, { args, board }).map(e => `step ${i + 1} ${e}`)));
  for (const [k, ref] of Object.entries(action.report || {})) {
    if (!ref || !oneOf(ref, ['css', 'label', 'near'])) errs.push(`report.${k} needs exactly one of css, label, near`);
  }
  return errs;
}

/** Positional arguments -> { args: { name: value } } or { error } (a usage line). */
function resolveArgs(boardId, name, action, list = []) {
  const want = action.args || [];
  if (list.length < want.length) {
    return { error: `usage: pw.js boardAction ${boardId} ${name} ${want.map(a => `"<${a}>"`).join(' ')}`.trim() };
  }
  return { args: Object.fromEntries(want.map((a, i) => [a, String(list[i])])) };
}

/** The value a fill step types: its arg, else its fixed value. */
const valueOf = (step, args) => (step.arg !== undefined ? args[step.arg] : step.value);

/**
 * Run the steps with `handlers` (one async function per step type, plus isEmpty
 * and wait). Each returns { ok: true, info? } or a failure ({ ok: false, ... }).
 * `afterStep()` runs after every step (pw.js: the wall check) and may return a
 * failure. Stops at the first failure: { ...failure, step: <1-based>, stepType }.
 * -> { ok: true, steps, done: [{ step, type, info? }] } on success.
 */
async function run(action, args, handlers, { afterStep } = {}) {
  const done = [];
  const steps = action.steps;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const r = await runOne(step, args, handlers);
    if (!r || r.ok === false) return { ok: false, ...(r || { error: 'the step gave no result' }), step: i + 1, stepType: step.type };
    if (afterStep) {
      const w = await afterStep(step);
      if (w) return { ...w, step: i + 1, stepType: step.type };
    }
    done.push({ step: i + 1, type: step.type, ...(r.info !== undefined ? { info: r.info } : {}) });
  }
  return { ok: true, steps: steps.length, done };
}

async function runOne(step, args, h) {
  if (step.type === 'ifEmpty') {
    const e = await h.isEmpty(step);
    if (!e || e.ok === false) return e;
    if (!e.empty) return { ok: true, info: 'not blank; skipped' };
    return runOne(step.then, args, h);
  }
  if (step.type === 'wait') { await h.wait(step.ms); return { ok: true }; }
  const fn = h[step.type];
  if (typeof fn !== 'function') return { ok: false, error: `no handler for step type ${step.type}` };
  return fn(step, valueOf(step, args));
}

/** YYYY-MM-DD in an IANA time zone. */
function dateIn(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

module.exports = { STOP_CODES, IN_PAGE_FNS, MAX_WAIT_MS, validateStep, validateAction, resolveArgs, valueOf, run, dateIn };
