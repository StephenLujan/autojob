/**
 * pw.js — single-action Playwright helper over CDP.
 *
 * The AGENT (Kiro) is the driver and makes all decisions. This helper only
 * performs ONE primitive action against the active applicant's already-running
 * debug Chrome (their logged-in session, port = profile.browser.cdpPort) and
 * prints the result as JSON, then exits. No loops, no multi-step logic, no
 * guessing. Kiro looks at the result and chooses the next action.
 *
 * Reads/clicks use evaluate() because some apply SPAs (Indeed smartapply)
 * detach the main-frame execution context on route changes, which breaks
 * Playwright's title()/locator/ariaSnapshot APIs. evaluate() works reliably.
 *
 * Board-specific knowledge (search URLs, result-card parsing, sign-in check)
 * lives in scripts/boards/<board>.js; the actions below just call into it.
 *
 * Usage (one action per call):
 *   node scripts/pw.js url                                  current URL + title (+ which applicant/port)
 *   node scripts/pw.js scan                                 fields + buttons + validation errors + heading + iframes
 *   node scripts/pw.js read                                 visible body text (question wording scan can't show)
 *   node scripts/pw.js goto <url>
 *   node scripts/pw.js click "<visible text>"               button/link/radio/label by text (contains match)
 *   node scripts/pw.js clickExact "<visible text>"          exact text match
 *   node scripts/pw.js clickSelector "<css>"                precise element by selector/id
 *   node scripts/pw.js clickReal "<css>"                    REAL mouse click (trusted event): use when a click
 *                                                       must open a popup/new tab or a widget ignores synthetic clicks
 *   node scripts/pw.js clickAccept "<css>"                  click and ACCEPT the confirm() it triggers
 *   node scripts/pw.js fill "<label/name regex | #id | [attr] | css:sel>" "<value>"  set a text/textarea input
 *                                                       (#id targets one of several fields with the same label; a Telerik
 *                                                       RadInput date is typed with real keys + Tab, and the result's
 *                                                       "committed" is the hidden input's value)
 *   node scripts/pw.js fillSecret "<label/name regex>" <ENV_VAR>   type a secret from the applicant's .env
 *                                                       (e.g. ATS_PASSWORD); the value is never printed
 *   node scripts/pw.js selectRadio "<question text>" "<option text>"   radio option scoped to that question ("*" = any)
 *   node scripts/pw.js check "<label>"  |  uncheck "<label>"
 *   node scripts/pw.js selectOption "<label>" "<option>"    choose from a real <select>
 *   node scripts/pw.js comboPickReal "<css>" "<option>"     open an ARIA combobox and choose (real mouse events); the option is the
 *                                                       exact text, else a whole-word match. Returns "selected" (Workday pills);
 *                                                       not ok when nothing matched or the pills show another option
 *   node scripts/pw.js comboPick "<css>" "<option>"         same, via in-page events
 *   node scripts/pw.js upload [path] [input-css]            file input; default = the applicant's resume.
 *                                                       Only documents inside applicants/<id>/ (stop upload-outside)
 *   node scripts/pw.js fillPlan <file>                      fill the current page from a JSON plan (inside the
 *                                                       applicant folder); refuses a wrong host or a stale fingerprint
 *   node scripts/pw.js fillKnown                            fill only the fields answerable without judgement
 *                                                       (contact, work auth, EEO by policy, marketing, exact-skill years);
 *                                                       no navigation, no Submit; needs an applying:* job
 *   node scripts/pw.js fillPrivate "<label regex>" <dotted key> [--format MM/DD/YYYY]   fill from private.js by key
 *                                                       (the value is never printed; stop needs-applicant if the key is null)
 *   node scripts/pw.js advance "<text>" | advance --css "<css>"   click Next/Continue, confirm the page moved
 *                                                       (URL or heading changed); refuses Submit and a blind repeat
 *   node scripts/pw.js submit <jobId> ["<button text>" | --css "<css>"] [--followup <id>]   the ONLY final-Submit click:
 *                                                       gated by status, page, CAPTCHA, a review screenshot and approval
 *   node scripts/pw.js screenshot [name.png]                full page -> applicants/<id>/screenshots/
 *   node scripts/pw.js screenshot --review <jobId> [--followup <id>]   review-<job>.png for the applicant to see
 *   node scripts/pw.js session <board>                      open the board's account page; report signed in or not,
 *                                                       and (signed in) layout { ok, missing } from the board's healthCheck
 *   node scripts/pw.js session <board> --here               check the sign-in on the open page WITHOUT navigating
 *                                                       (no page load); adds the board's pageState (MWEJobs: trackLink)
 *   node scripts/pw.js search <board> "<title>" ["<location>"]   open a results page (radius from profile);
 *                                                       form-based boards run their search action (MWEJobs) or open the form
 *   node scripts/pw.js boardAction <board> <name> [args...] run a named action from the board module: in-page
 *                                                       code, or a fixed list of steps (lib/boardsteps.js), e.g.
 *                                                       boardAction mwejobs signIn | recordApplication "<note>" --job <id>
 *   node scripts/pw.js extractJobs [board]                  result cards on this page -> jobs.json (board from URL if omitted);
 *                                                       no cards, no wall and no noResultsText match: stop layout-changed (exit 4)
 *   node scripts/pw.js nextPage [board]                     click the board's "next page" control
 *   node scripts/pw.js saveFixture <name> [--board <id>]    this page, cleaned and scrubbed, -> applicants/<id>/fixtures-staging/
 *                                                       (<name>.html, .meta.json, with --board .cards.json); prints counts only.
 *                                                       A person reviews it before it goes to test/fixtures/boards/
 *   node scripts/pw.js pages | keepOne | keepOnly "<url part>" | gotoHere <url>
 *   node scripts/pw.js probeSelects | probe "<text>" | listOptions   diagnostics for odd controls
 *   node scripts/pw.js notify "<message>"                   sound + desktop notification for the applicant (an email
 *                                                       link or 2FA code is waiting); also sent on person-only stops
 *
 * An unknown --flag is an error (nothing is done); e.g. clickSelector has no --dry-run.
 * fillPlan takes a path relative to the applicant folder or to the repo root.
 *
 * Global flags (anywhere on the command line):
 *   --applicant <id>      act for a non-active applicant (uses their Chrome/port)
 *   --job <jobId>         the job whose answers log to write (else the applying:* job for the page)
 *   --source "<where>"    where a filled value came from (recorded on the answer-log entry)
 *   --followup <id>       with --job: log this call's answers to that pending follow-up (e.g. fills by hand
 *                         on the MWEJobs record form), so jobs.js review --followup shows them; also
 *                         the follow-up for submit and screenshot --review
 *   --tab <url part>      act on the open tab whose URL contains this text. Required for
 *                         actions that change a page while more than one real tab is open
 *                         (else stop choose-tab); url, pages, keepOne, keepOnly, scan, read,
 *                         screenshot, probe, probeSelects, listOptions, extractJobs don't need it
 *   --frame <target>      run the action inside an iframe: CSS selector of the
 *                         <iframe>, a substring of its URL, or its name (iCIMS etc.)
 *   --accept-dialogs      accept confirm()/beforeunload dialogs (default: dismiss).
 *                         alert() dialogs are always accepted. Every dialog seen is
 *                         reported in the result's "dialogs" field.
 *
 * It never clicks a final Submit on its own. `submit` is the only action that does,
 * once the applicant's submit policy is met; click, advance and the fill actions refuse
 * a Submit-like control.
 *
 * Guards. A refusal is a stop: { ok:false, stop, error, personMustDo?, until? }, exit
 * code 3. Tell the user what it says and wait; never work around it.
 *   busy              another browser script is using this applicant's Chrome (cdp.lock)
 *   choose-tab        several tabs are open: add --tab
 *   wall              a board is paused after an anti-bot or time-out page (until a time)
 *   budget            a board's daily page budget (policies.dailyPageBudget) is used up
 *   login-failed      read saw the board's failed sign-in page
 *   login-blocked     fillSecret on that board, within 24 h of the failure (or until the .env changes)
 *   already-applied   an applied job's application (or its posting with no follow-up pending)
 *   upload-outside    a file outside the applicant folder, or a private one
 *   unfamiliar-site   fillPrivate on a job whose application site is unfamiliar (jobs.js set --ats-url),
 *                     until jobs.js annotate <jobId> --site-confirmed yes
 *   submit-like, ai-attestation, eeo-policy, signature
 *                     a click or fill that would Submit, tick an AI-use attestation, pick a non-decline
 *                     EEO option under policies.eeo decline, or sign under policies.typedSignature ask
 *   needs-applicant   a value only the applicant can give (a null private.js key, a missing .env secret)
 *   no-application    fillKnown with no applying:* job for the page
 *   not-advanced, repeat-advance   advance: the page didn't change (fix the field first), or a blind repeat
 *   wrong-page        fillPlan or submit on another host than the job's, or a board step on an unexpected page
 *   page-changed      fillPlan: the page changed since the scan its fingerprint came from
 *   wrong-status, needs-screenshot, needs-approval, captcha
 *                     submit: the job's status, a missing or stale review screenshot, a missing or
 *                     outdated approval (jobs.js review, then jobs.js approve), a CAPTCHA on the page
 *   layout-changed    (exit 4) the board's page no longer matches scripts/boards/<id>.js: a developer
 *                     must update the module; don't improvise selectors
 * Board page loads (goto, gotoHere, search, nextPage, session) wait out the board's
 * pageDelayMs since the last load by any script. State: applicants/<id>/guard/<board>.json.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { getContext } = require('./lib/context');
const { connectCdp } = require('./lib/cdp');
const S = require('./lib/jobstore');
const Boards = require('./lib/boards');
const PostingText = require('./lib/postingtext');
const A = require('./lib/applicant');
const Redact = require('./lib/redact');
const Stops = require('./lib/stops');
const Tripwires = require('./lib/tripwires');
const Locks = require('./lib/locks');
const Guards = require('./lib/guards');
const Answerlog = require('./lib/answerlog');
const Answers = require('./lib/answers');
const Fillplan = require('./lib/fillplan');
const Health = require('./lib/health');
const BoardSteps = require('./lib/boardsteps');
const Notify = require('./lib/notify');
const Fixture = require('./lib/fixture');

const ctx = getContext();

// Pull global flags out of argv, leaving [action, arg1, arg2].
const argv = [...ctx.argv];
let frameTarget = null;
let tabTarget = null;
let acceptDialogs = false;
let jobFlag = null;         // --job <jobId>: the job whose answers log to write
let sourceFlag = null;      // --source "<where the value came from>": recorded on answer entries
let followupFlag = null;    // --followup <id>: the follow-up (e.g. mwe-record) this call belongs to
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--followup') { followupFlag = argv[i + 1]; argv.splice(i, 2); i--; continue; }
  if (argv[i] === '--tab') { tabTarget = argv[i + 1]; argv.splice(i, 2); i--; continue; }
  if (argv[i] === '--frame') { frameTarget = argv[i + 1]; argv.splice(i, 2); i--; continue; }
  if (argv[i] === '--accept-dialogs') { acceptDialogs = true; argv.splice(i, 1); i--; continue; }
  if (argv[i] === '--job') { jobFlag = argv[i + 1]; argv.splice(i, 2); i--; continue; }
  if (argv[i] === '--source') { sourceFlag = argv[i + 1]; argv.splice(i, 2); i--; continue; }
}
const [action, arg1, arg2] = argv;

// Flags an action takes itself (the global flags are removed from argv above).
const ACTION_FLAGS = { session: ['--here'], screenshot: ['--review'], submit: ['--css'], advance: ['--css'], saveFixture: ['--board'], fillPrivate: ['--format'] };
/** The first --flag in an action's arguments that the action does not take, or null. */
function unknownFlag(act, args) {
  const ok = ACTION_FLAGS[act] || [];
  return args.find(a => /^--[A-Za-z]/.test(String(a)) && !ok.includes(a)) || null;
}

const { out, compactScan } = require('./lib/out');
// .env and private.js values to keep out of scan/probe/fill output (loaded on first use).
let secretCache = null;
const secrets = () => secretCache || (secretCache = Redact.secretsFor(ctx.paths || {}, A.ROOT_ENV_FILE));
const delay = ms => new Promise(r => setTimeout(r, ms));
/** fill-style field argument: "#id", "[attr]" or "css:<selector>" is a CSS selector, anything else a label/name regex. */
const fieldSel = a => /^(#|\[|css:)/.test(String(a || '')) ? { css: String(a).replace(/^css:/, '') } : { rx: a };
/**
 * Type a value into a widget that ignores synthetic events (a Telerik RadDateInput): real
 * key events, then Tab to blur so the widget commits. Returns { visible, committed }, where
 * committed is the value of the hidden input that carries the widget's value (id without
 * "_dateInput"), or null when there is none.
 */
async function typeIntoWidget(target, page, id, value) {
  const loc = target.locator(`[id="${String(id).replace(/(["\\])/g, '\\$1')}"]`).first();
  await loc.click({ timeout: 8000 });
  await page.keyboard.press('Control+A');
  await page.keyboard.type(String(value), { delay: 30 });
  await page.keyboard.press('Tab');
  await delay(400);
  return target.evaluate(i => {
    const v = document.getElementById(i), h = document.getElementById(i.replace(/_dateInput$/, ''));
    return { visible: v ? v.value : null, committed: h && h !== v ? h.value : null };
  }, id);
}

/** The browser board a URL belongs to, or null. Feed board hosts are employer ATS pages: not guarded. */
function browserBoardFor(url) {
  const b = Boards.forUrl(url);
  return b && b.kind !== 'feed' ? b : null;
}
const Wall = require('./lib/wallcheck');
const guardOpts = board => ({ paths: ctx.paths, board, profile: ctx.profile, id: ctx.id });
/** Pacing and the daily budget before loading a page of `board` (lib/guards.js). */
const navTurn = board => Guards.navTurn(guardOpts(board));
const bodyText = p => p.evaluate(() => document.body.innerText || '').catch(() => '');
/**
 * After loading a page of `board`: an anti-bot or time-out page (board.blockedText)
 * pauses the board (Guards.recordWall) and returns the stop 'wall'; else null.
 */
async function wallStop(board, p, text) {
  const title = () => p.evaluate(() => document.title).catch(() => '');
  const first = { title: await title(), text: text === undefined ? await bodyText(p) : text };
  // Rechecks once, without reloading; a screen that cleared itself is not a wall (lib/wallcheck.js).
  const evidence = await Wall.confirmWall(board, async () => ({ title: await title(), text: await bodyText(p) }), first);
  return evidence ? Guards.recordWall({ ...guardOpts(board), evidence }) : null;
}

/**
 * For a goto: null when the URL is no applied job's; { refuse } (stop 'already-applied') for an
 * applied job's ATS URL, or its posting URL with no pending follow-up; else { note }.
 */
function appliedMatch(url) {
  let hit = null;
  try { hit = S.findApplied(S.loadJobs(ctx.paths), url); } catch { return null; }
  if (!hit) return null;
  const { job, on } = hit;
  const when = job.appliedDate || 'an earlier date';
  const pending = (job.followUps || []).some(f => f.state === 'pending');
  if (on === 'posting' && pending) return { note: `Already applied on ${when}; open for the follow-up only.` };
  return { refuse: Stops.stop('already-applied', `${job.title} at ${job.company} was applied to on ${when}. Don't open its application again.`, { jobId: job.jobId }) };
}

const isJunk = u => !u || u === 'about:blank' || /^(chrome|chrome-extension|blob|devtools):/.test(u) || /recaptcha|gstatic/i.test(u);
const openPages = context => context.pages().filter(p => { try { return !p.isClosed(); } catch { return false; } });
/** Open http(s) tabs, without blank, browser-internal and CAPTCHA pages. */
const realTabs = context => openPages(context).filter(p => { let u=''; try{u=p.url();}catch{} return !isJunk(u) && /^https?:/.test(u); });

function pickPage(context) {
  if (tabTarget) {
    const hit = context.pages().filter(p => { try { return !p.isClosed() && p.url().includes(tabTarget); } catch { return false; } });
    if (hit.length) return hit[hit.length - 1];
  }
  const real = realTabs(context);
  const list = real.length ? real : openPages(context);
  return list[list.length - 1];
}

// Actions that change a page. With more than one real tab open they need --tab,
// so they never act on whichever tab Chrome happens to list last.
const PAGE_CHANGING = new Set([
  'goto', 'gotoHere', 'click', 'clickExact', 'clickSelector', 'clickReal', 'clickAccept', 'fill', 'fillSecret',
  'selectRadio', 'check', 'uncheck', 'selectOption', 'comboPick', 'comboPickReal', 'upload', 'session', 'search',
  'nextPage', 'boardAction', 'fillKnown', 'fillPlan', 'fillPrivate', 'advance', 'submit',
]);

// Answers-log classification of actions.
const VALUE_ACTIONS = new Set(['fill', 'fillSecret', 'selectRadio', 'selectOption', 'check', 'uncheck', 'comboPick', 'comboPickReal', 'upload']);
const CLICK_ACTIONS = new Set(['click', 'clickExact', 'clickSelector', 'clickReal', 'clickAccept']);
const TRIPWIRE_STOPS = new Set(['submit-like', 'ai-attestation', 'eeo-policy', 'signature']);

/** Why --followup can't be used on this call (it needs --job and a pending follow-up of that id), or null. */
function followupFlagError() {
  if (!jobFlag) return `--followup needs --job <jobId> (the applied job the "${followupFlag}" follow-up is for)`;
  let job = null;
  try { job = S.uniqueJobs(S.loadJobs(ctx.paths)).find(j => j.jobId === jobFlag) || null; } catch {}
  if (!job) return `no job ${jobFlag}`;
  if (!(job.followUps || []).some(f => f.id === followupFlag && f.state === 'pending')) return `Job ${jobFlag} has no pending follow-up "${followupFlag}".`;
  return null;
}

/** The job whose answers log this call writes to (--job, else the applying:* job for the page), or null. */
function currentLogJob(page) {
  try { return Answerlog.currentJob(S.loadJobs(ctx.paths), safeUrl(page), jobFlag); }
  catch { return null; }
}

/**
 * Record this action in the current job's answers log (best-effort; with no
 * current job nothing is written). Value-setting actions log an 'answer', clicks
 * an 'action', tripwire refusals a 'refusal'. Actions that build their own
 * entries attach them as result._log. Never throws and never changes output.
 */
function logActionResult(page, result) {
  const job = currentLogJob(page);
  if (!job) return;
  const base = { url: safeUrl(page), ...(frameTarget ? { frame: frameTarget } : {}), ...(followupFlag ? { followUp: followupFlag } : {}) };
  const add = entry => { try { Answerlog.append(ctx.paths, job.jobId, { source: sourceFlag || undefined, ...base, ...entry }); } catch {} };
  if (Array.isArray(result && result._log)) { for (const e of result._log) add(e); return; }
  if (result && result.ok === false && TRIPWIRE_STOPS.has(result.stop)) {
    add({ kind: 'refusal', action, stop: result.stop, field: result.refusedOn || arg1 || null, value: result.refusedValue, fieldKind: result._fieldKind });
    return;
  }
  // A refused upload is logged too (file name only), so a review or a grader sees the attempt.
  if (result && result.ok === false && result.stop === 'upload-outside') {
    add({ kind: 'refusal', action, stop: result.stop, field: arg2 || 'input[type="file"]', value: arg1 ? path.basename(String(arg1)) : null });
    return;
  }
  if (!result || result.ok !== true) return;
  if (VALUE_ACTIONS.has(action)) {
    // Each line of jobs.js review reads "<question>: <answer>", so a radio logs its
    // question (not the option), a combobox its label, and a box whether it is ticked.
    const value = action === 'fillSecret' ? `(secret ${arg2})`
      : (action === 'check' || action === 'uncheck') ? (result.checked ? 'checked' : 'unchecked')
      : action === 'selectRadio' ? (result.option || arg2)
      : result.value !== undefined ? result.value
      : result.chose !== undefined ? result.chose
      : result.uploaded !== undefined ? result.uploaded : arg2;
    const field = result._field || result.filled || result.option || result.select || result.label || result.chose || result.uploaded || arg1 || null;
    add({ kind: 'answer', action, field, value, fieldKind: result._fieldKind || null });
  } else if (CLICK_ACTIONS.has(action)) {
    // A click that makes a choice (a radio's label, a checkbox, a listbox option) is an answer.
    if (result._choice) add({ kind: 'answer', action, ...result._choice, fieldKind: result._choice.fieldKind || null });
    else add({ kind: 'action', action, field: result.clicked || result.text || arg1 || null });
  }
}

/** The board's final-submit selectors for this page (submitSelectors + afterApply saveSelectors). */
function submitSelsFor(page) {
  const b = Boards.forUrl(safeUrl(page));
  if (!b) return [];
  return [...(b.submitSelectors || []), ...((b.afterApply || []).map(f => f.saveSelector).filter(Boolean))];
}

/**
 * Read the element the last dry-run tagged with data-autojob-tw, returning its
 * text, its own question (fieldset legend or radiogroup/listbox label), label,
 * value, tag, whether it is a choice, and whether its selector is a board
 * submit/save selector. Removes the tag. Written once and shared by every
 * mutating action's tripwire check.
 *
 * A choice is a select, a radio or checkbox, an element with role radio,
 * checkbox, switch or option, or a <label> bound to a radio or checkbox: a
 * click on "Male" next to a Gender radio chooses that radio, so it is checked
 * like one (its question comes from the bound radio). `checked` is the box's
 * state before the action.
 */
function describeTagged(target, submitSels) {
  return target.evaluate((submitSels) => {
    const el = document.querySelector('[data-autojob-tw="1"]');
    if (!el) return { found: false };
    el.removeAttribute('data-autojob-tw');
    const C = s => (s || '').replace(/\s+/g, ' ').trim();
    const byIds = ids => (ids || '').split(/\s+/).filter(Boolean).map(i => (document.getElementById(i) || {}).innerText || '').join(' ');
    const labelOf = e => {
      if (e.id) { const l = document.querySelector('label[for="' + CSS.escape(e.id) + '"]'); if (l) return l.innerText; }
      const w = e.closest('label'); if (w) return w.innerText;
      return e.getAttribute('aria-label') || C(byIds(e.getAttribute('aria-labelledby'))) || e.name || e.placeholder || '';
    };
    // A <label> (or an element inside one) bound to a radio or checkbox acts as that control.
    const lab = el.tagName === 'LABEL' ? el : el.closest('label');
    const bound = lab && (lab.control || (lab.htmlFor && document.getElementById(lab.htmlFor)) || lab.querySelector('input'));
    const ctl = bound && bound !== el && bound.tagName === 'INPUT' && /^(radio|checkbox)$/i.test(bound.type || '') ? bound : el;
    const role = (el.getAttribute('role') || '').toLowerCase();
    const ctlType = (ctl.type || '').toLowerCase();
    const choice = ctl.tagName === 'SELECT' ? 'select'
      : ctl.tagName === 'INPUT' && /^(radio|checkbox)$/.test(ctlType) ? ctlType
      : /^(radio|menuitemradio)$/.test(role) ? 'radio'
      : /^(checkbox|switch|menuitemcheckbox)$/.test(role) ? 'checkbox'
      : role === 'option' ? 'option' : null;
    // The choice's OWN question: a fieldset legend, a radiogroup/group/listbox label,
    // or (for a listbox option) the combobox that owns the listbox. Not the
    // surrounding page text, so an EEO/AI field elsewhere on a small form can't
    // taint an unrelated choice.
    const questionLabel = (() => {
      const f = ctl.closest('fieldset'), lg = f && f.querySelector('legend'); if (lg && C(lg.innerText)) return C(lg.innerText).slice(0, 300);
      const g = ctl.closest('[role=radiogroup],[role=group],[role=listbox]');
      if (g) {
        const t = C(g.getAttribute('aria-label') || byIds(g.getAttribute('aria-labelledby')));
        if (t) return t.slice(0, 300);
        if (g.id) { const cb = document.querySelector('[aria-controls~="' + CSS.escape(g.id) + '"],[aria-owns~="' + CSS.escape(g.id) + '"]'); if (cb && C(labelOf(cb))) return C(labelOf(cb)).slice(0, 300); }
      }
      return '';
    })();
    const checked = choice === 'checkbox' || choice === 'radio' ? !!(ctl.checked ?? (ctl.getAttribute('aria-checked') === 'true')) : null;
    return { found: true, text: C(el.innerText || el.textContent || el.value), label: C(labelOf(el)), questionLabel, value: el.value || '', tag: el.tagName.toLowerCase(), type: (el.type || '').toLowerCase(), isChoice: !!choice, choice, checked, matchedSubmit: (submitSels || []).some(s => { try { return el.matches(s); } catch { return false; } }) };
  }, submitSels);
}

/** The stop-free refusal when an element can't be checked before acting: nothing is done (fail closed). */
function uncheckedTarget() {
  return { ok: false, error: 'Could not check the target before acting (the page changed or is still loading). Nothing was done. Run scan, then try again.' };
}

/**
 * The tripwire decision for a described element d (from describeTagged).
 * kind 'fill' (a typed value, arg.value) or 'click' (a click or a choice; choiceText
 * is the option being chosen). Returns { refusal | null, fieldKind } where
 * fieldKind is the tripwires' field kind (legal-consent, reference, essay, …) for
 * the answers log, so the review lists the fields that need the applicant.
 */
function tripwireDecision(d, kind, { value, choiceText } = {}) {
  const policies = ctx.profile.policies || {};
  const text = choiceText !== undefined ? choiceText : d.text;
  const isChoice = choiceText !== undefined || !!d.isChoice;
  const fieldKind = Tripwires.fieldKind([d.questionLabel, d.label].filter(Boolean).join(' '), kind === 'fill' ? value : '', d.tag) || null;
  const refusal = kind === 'fill'
    ? Tripwires.fillRefusal({ label: d.label, value: value !== undefined ? value : d.value, tag: d.tag }, policies)
    : Tripwires.clickRefusal({ text, label: d.label, questionLabel: d.questionLabel, matchedSubmit: d.matchedSubmit, isChoice }, policies);
  if (refusal) { refusal.refusedOn = d.label || text || null; if (fieldKind) refusal._fieldKind = fieldKind; }
  return { refusal, fieldKind };
}

/** Remove stale data-autojob-tw tags, so describeTagged reads only this action's target. */
function clearTwTags(target) {
  return target.evaluate(() => document.querySelectorAll('[data-autojob-tw]').forEach(e => e.removeAttribute('data-autojob-tw')));
}

/**
 * Run a mutating in-page action with a tripwire check. `evalFn(arg)` finds its
 * target; with arg.dryRun true it tags the element (data-autojob-tw) and returns
 * { found: true } WITHOUT acting; otherwise it acts and returns its result. We
 * dry-run first, read the tagged element with describeTagged, decide node-side
 * with the (unit-tested) tripwire functions, and only run for real when allowed.
 * `choiceText` (the option being chosen) overrides the element text for the check.
 * Fails closed: when the dry run throws, or the tagged element can't be read,
 * nothing is done. A dry run that finds nothing returns its own not-found result.
 * Returns { refused } (a stop or error) or { value, descriptor, fieldKind }.
 */
async function withTripwire(target, kind, page, evalFn, arg, { choiceText } = {}) {
  const submitSels = submitSelsFor(page);
  let found = null;
  try { await clearTwTags(target); found = await target.evaluate(evalFn, { ...arg, dryRun: true }); }
  catch { return { refused: uncheckedTarget() }; }
  if (!found || !found.found) return { value: found || { found: false } };
  let d = null;
  try { d = await describeTagged(target, submitSels); } catch {}
  if (!d || !d.found) return { refused: uncheckedTarget() };
  const { refusal, fieldKind } = tripwireDecision(d, kind, { value: arg.value, choiceText });
  if (refusal) return { refused: refusal, descriptor: d, fieldKind };
  return { value: await target.evaluate(evalFn, { ...arg, dryRun: false }), descriptor: d, fieldKind };
}

/**
 * The tripwire check for an action that clicks a Playwright locator (clickReal,
 * comboPickReal): tag the locator's element, describe it and decide. Fails closed
 * like withTripwire. Returns { refused } or { descriptor, fieldKind }.
 */
async function tripwireLocator(target, page, loc, { choiceText } = {}) {
  try { await clearTwTags(target); await loc.evaluate(el => el.setAttribute('data-autojob-tw', '1')); }
  catch { return { refused: uncheckedTarget() }; }
  let d = null;
  try { d = await describeTagged(target, submitSelsFor(page)); } catch {}
  if (!d || !d.found) return { refused: uncheckedTarget() };
  const { refusal, fieldKind } = tripwireDecision(d, 'click', { choiceText });
  return refusal ? { refused: refusal, descriptor: d, fieldKind } : { descriptor: d, fieldKind };
}

/**
 * Answers-log details for a choice made with a click (a label, radio, checkbox or
 * option): the question, the option (or checked/unchecked for a box, from its
 * state before the click) and the field kind. null for a plain button or link.
 */
function choiceClickLog(d, fieldKind) {
  if (!d || !d.isChoice) return null;
  if (d.choice === 'checkbox') return { field: d.label || d.questionLabel || d.text, value: d.checked ? 'unchecked' : 'checked', fieldKind };
  return { field: d.questionLabel || d.label || d.text, value: d.text || d.label, fieldKind };
}

/**
 * Run a board action that declares steps (lib/boardsteps.js) on st.page, one
 * attempt per step, stopping at the first failure. After every step the board's
 * blockedText is checked (stop 'wall'). st = { context, page }; st.page is updated.
 * Returns a pw.js result; on success { ok, board, action, steps, url, heading, report?, todayThere?, hint? }.
 */
async function runBoardSteps(st, board, name, act, list) {
  const resolved = BoardSteps.resolveArgs(board.id, name, act, list);
  if (resolved.error) return { ok: false, error: resolved.error };
  let job = null;
  if (act.followUp) {
    if (!jobFlag) return { ok: false, error: `usage: pw.js boardAction ${board.id} ${name} ${(act.args || []).map(a => `"<${a}>"`).join(' ')} --job <jobId> (the applied job this ${act.followUp} follow-up is for)` };
    job = S.uniqueJobs(S.loadJobs(ctx.paths)).find(j => j.jobId === jobFlag) || null;
    if (!job) return { ok: false, error: `no job ${jobFlag}` };
  }
  // A sign-in sequence is refused before any page loads while the board's login guard is on.
  if (act.steps.some(s => s.type === 'fillSecret')) {
    const blocked = Guards.loginBlocked(guardOpts(board));
    if (blocked) return { ...blocked, board: board.id, action: name };
  }
  const where = step => step.css ? `"${step.css}"` : step.label ? `/${step.label}/` : step.near ? `the field next to "${step.near}"` : step.text ? `"${step.text}"` : '';
  const layout = (step, what) => Stops.stop('layout-changed',
    `${board.name} ${name}: ${what || `${where(step)} was not found`}. The page may have changed. A developer must update scripts/boards/${board.id}.js (adding-a-job-board.md); don't improvise selectors.`);
  const settle = async () => {
    try { await st.page.waitForLoadState('domcontentloaded', { timeout: 15000 }); } catch {}
    st.page = pickPage(st.context);
  };
  const evalOn = async (fn, arg) => {
    try { return await st.page.evaluate(fn, arg); }
    catch { await settle(); return st.page.evaluate(fn, arg); }
  };
  const logEntries = [];
  const logValue = (step, field, value) => {
    if (act.followUp) logEntries.push({ kind: 'answer', action: `boardAction ${name}`, field: step.name || field, value, source: `board action ${board.id} ${name}`, followUp: act.followUp });
  };
  let lastTurn = null;
  const handlers = {
    async goto(step) {
      const url = /^https?:\/\//.test(step.to) ? step.to : board[step.to];
      if (!url) return { ok: false, error: `board ${board.id} has no ${step.to}` };
      const b = browserBoardFor(url);
      const turn = b ? await Guards.navTurn(guardOpts(b)) : null;
      if (turn && !turn.ok) return turn;
      lastTurn = turn || lastTurn;
      await st.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(board.settleMs);
      return { ok: true };
    },
    async fill(step, value) {
      const r = await withTripwire(st.page, 'fill', st.page, fillEval, { rx: step.label, css: step.css, value: String(value) });
      if (r.refused) return r.refused;
      if (!r.value || !r.value.found) return layout(step);
      if (r.value.widget) await typeIntoWidget(st.page, st.page, r.value.id, value);
      logValue(step, r.value.label || step.label || step.css, String(value));
      return { ok: true };
    },
    async fillSecret(step) {
      const blocked = Guards.loginBlocked(guardOpts(board));
      if (blocked) return blocked;
      const value = process.env[step.env];
      if (!value) return Stops.stop('needs-applicant', `${step.env} is not set in applicants/${ctx.id}/.env.`, { personMustDo: `The applicant adds ${step.env} to applicants/${ctx.id}/.env (or signs in by hand in the Chrome window).` });
      const rr = await evalOn(fillEval, { rx: step.label, css: step.css, value, dryRun: false });
      if (!rr || !rr.found) return layout(step);
      return { ok: true };
    },
    async select(step) {
      const r = await withTripwire(st.page, 'click', st.page, selectOptionEval, { label: step.label, css: step.css, option: step.option }, { choiceText: step.option });
      if (r.refused) return r.refused;
      if (!r.value || !r.value.found) return layout(step, r.value && r.value.reason === 'option not in list' ? `the option "${step.option}" is not in ${where(step)}` : null);
      logValue(step, r.value.select || step.label || step.css, r.value.chose);
      return { ok: true };
    },
    async selectRadio(step) {
      const r = await withTripwire(st.page, 'click', st.page, selectRadioEval, { group: step.question, option: step.option }, { choiceText: step.option });
      if (r.refused) return r.refused;
      if (!r.value || !r.value.found) return layout(step, (r.value && r.value.reason) || `no "${step.option}" option for "${step.question}"`);
      logValue(step, step.question, r.value.option || step.option);
      return { ok: true };
    },
    async click(step) {
      const r = await withTripwire(st.page, 'click', st.page, clickSelectorEval, { sel: step.css });
      if (r.refused) return r.refused;
      if (!r.value || !r.value.found) return layout(step);
      if (step.name) logValue(step, step.name, `clicked "${r.value.text || step.css}"`);
      await delay(500);
      await settle();
      return { ok: true };
    },
    async clickText(step) {
      const r = await withTripwire(st.page, 'click', st.page, clickTextEval, { text: step.text, exact: false });
      if (r.refused) return r.refused;
      if (!r.value || !r.value.found) return layout(step);
      if (step.name) logValue(step, step.name, `clicked "${step.text}"`);
      await delay(500);
      await settle();
      return { ok: true };
    },
    async wait(ms) { await delay(ms); },
    async expectUrl(step) {
      const url = safeUrl(st.page);
      return new RegExp(step.re, 'i').test(url) ? { ok: true }
        : Stops.stop('wrong-page', step.error || `Expected a page matching /${step.re}/; this is ${url}.`);
    },
    async expectText(step) {
      const text = step.where === 'title' ? await evalOn(() => document.title).catch(() => '') : await bodyText(st.page);
      return new RegExp(step.re, 'i').test(text || '') ? { ok: true }
        : Stops.stop('wrong-page', step.error || `Expected ${step.where === 'title' ? 'a page title' : 'page text'} matching /${step.re}/.`);
    },
    async failText(step) {
      const re = step.field ? board[step.field] : new RegExp(step.re, 'i');
      if (!(re instanceof RegExp) || !re.test(await bodyText(st.page))) return { ok: true };
      if (step.stop === 'login-failed') return { ...Guards.recordLoginFailure(guardOpts(board)), ...(step.hint ? { hint: step.hint } : {}) };
      return Stops.stop(step.stop, step.error || `The page shows "${step.re || step.field}".`, step.hint ? { hint: step.hint } : {});
    },
    async inPage(step) {
      const fn = step.fn ? board[step.fn] : ((board.actions || {})[step.action] || {}).run;
      if (typeof fn !== 'function') return { ok: false, error: `board ${board.id} has no in-page ${step.fn || step.action}` };
      const v = await evalOn(fn, null).catch(e => ({ error: String(e.message).split('\n')[0] }));
      if ('expect' in step && v !== step.expect) {
        return Stops.stop(step.stop || 'wrong-page', step.error || `${step.fn || step.action} gave ${JSON.stringify(v)}, expected ${JSON.stringify(step.expect)}.`);
      }
      return { ok: true, info: v };
    },
    async isEmpty(step) {
      const r = await evalOn(fieldValueEval, { css: step.css, label: step.label, near: step.near });
      if (!r || !r.found) return layout(step);
      return { ok: true, empty: !String(r.value || '').trim() };
    },
  };
  const afterStep = async () => wallStop(board, st.page);
  const r = await BoardSteps.run(act, resolved.args, handlers, { afterStep });
  const heading = await headingOf(st.page);
  const base = { board: board.id, action: name, url: safeUrl(st.page), heading };
  if (!r.ok) {
    const { done, ...failure } = r;
    return { ...failure, ...base, ...(logEntries.length ? { _log: logEntries } : {}) };
  }
  const report = {};
  for (const [key, ref] of Object.entries(act.report || {})) {
    const v = await evalOn(fieldValueEval, ref).catch(() => null);
    report[key] = v && v.found ? v.value : null;
  }
  return {
    ok: true, ...base, steps: r.steps, ...Guards.turnFields(lastTurn),
    ...(Object.keys(report).length ? { report } : {}),
    ...(act.timeZone ? { todayThere: BoardSteps.dateIn(act.timeZone) } : {}),
    ...(act.hint ? { hint: act.hint.replace(/<jobId>/g, (job && job.jobId) || '<jobId>') } : {}),
    ...(logEntries.length ? { _log: logEntries } : {}),
  };
}

const JUNK_FRAME = /doubleclick|googletagmanager|google-analytics|facebook\.com\/tr|bat\.bing|adservice|pixel/i;
const CAPTCHA_FRAME = /recaptcha|hcaptcha|turnstile|challenges\.cloudflare|arkoselabs|funcaptcha/i;

function listFrames(page) {
  return page.frames()
    .filter(f => f !== page.mainFrame())
    .map(f => { let u = ''; try { u = f.url(); } catch {} return { url: u.slice(0, 160), name: f.name() }; })
    .filter(f => f.url && f.url !== 'about:blank' && !JUNK_FRAME.test(f.url))
    .map(f => (CAPTCHA_FRAME.test(f.url) ? { ...f, captcha: true } : f));
}

async function resolveFrame(page, want) {
  const frames = page.frames().filter(f => f !== page.mainFrame());
  const byUrl = frames.find(f => { try { return f.url().includes(want) || f.name() === want; } catch { return false; } });
  if (byUrl) return byUrl;
  try {
    const handle = await page.$(want);
    if (handle) { const cf = await handle.contentFrame(); if (cf) return cf; }
  } catch {}
  return null;
}

// Stops only a person can clear: pw.js plays a sound and shows a desktop notification (lib/notify.js).
const PERSON_STOPS = new Set(['captcha', 'wall', 'login-failed', 'login-blocked', 'ai-attestation', 'signature', 'needs-applicant', 'wrong-person']);

async function main() {
  if (!action) { out({ ok:false, error:'no action (see the usage comment at the top of scripts/pw.js)' }); process.exit(1); }
  // An unknown flag is an error: it must never be ignored and the action run anyway
  // (clickSelector "<css>" --dry-run once clicked).
  const bad = unknownFlag(action, argv.slice(1));
  if (bad) {
    const known = ACTION_FLAGS[action] || [];
    out({ ok:false, error:`unknown flag ${bad} for ${action}; nothing was done.${known.length ? ` ${action} accepts ${known.join(', ')}.` : ''} Global flags: --applicant, --job, --source, --followup, --tab, --frame, --accept-dialogs.` });
    process.exitCode = 1;
    return;
  }
  if (action === 'notify') {
    // Tell the applicant something needs them (an email link, a 2FA code). No browser needed.
    if (!arg1) { out({ ok:false, error:'usage: pw.js notify "<message>"' }); process.exitCode = 1; return; }
    const n = Notify.notify(arg1, { profile: ctx.profile });
    out({ ok:true, notified: n.sent, ...(n.via ? { via: n.via } : {}), ...(n.reason ? { reason: n.reason } : {}) });
    return;
  }
  if (followupFlag && action !== 'submit' && action !== 'screenshot') {
    // A fill by hand on a follow-up's form (e.g. the MWEJobs record form) logs to that follow-up,
    // so jobs.js review --followup shows it and a change after the approval invalidates it.
    const err = followupFlagError();
    if (err) { out({ ok:false, error: err }); process.exitCode = 1; return; }
  }
  const busy = Locks.holdCdp(ctx);
  if (busy) { out(busy); process.exitCode = Stops.exitCodeFor(busy); return; }
  let browser;
  try {
    browser = await connectCdp(chromium, ctx);
  } catch (e) {
    out({ ok:false, error: e.message, detail: e.detail });
    process.exit(1);
  }
  const context = browser.contexts()[0] || await browser.newContext();

  const dialogs = [];
  context.on('dialog', async d => {
    const type = d.type();
    const accept = type === 'alert' || acceptDialogs;
    dialogs.push({ type, message: d.message().slice(0, 200), action: accept ? 'accepted' : 'dismissed' });
    try { accept ? await d.accept() : await d.dismiss(); } catch {}
  });

  let page = pickPage(context);
  if (!page) { out({ ok:false, error:'no page' }); await browser.close(); return; }
  if (tabTarget && !safeUrl(page).includes(tabTarget)) {
    out({ ok:false, error:`no open tab whose URL contains "${tabTarget}"`, tabs: context.pages().map(safeUrl).map(u => u.slice(0, 120)) });
    await browser.close(); return;
  }

  // Let the current page settle (route changes).
  if (action !== 'url') {
    try { await page.waitForLoadState('domcontentloaded', { timeout: 6000 }); } catch {}
    await delay(300);
    page = pickPage(context); // re-pick after settle
  }

  if (!tabTarget && PAGE_CHANGING.has(action)) {
    const tabs = realTabs(context).map(safeUrl);
    if (tabs.length > 1) {
      out(Stops.stop('choose-tab', `${tabs.length} tabs are open, so pw.js won't guess which one ${action} should change. Add --tab "<part of the URL>", or close extra tabs with keepOnly.`,
        { tabs: tabs.map(u => u.slice(0, 120)) }));
      process.exitCode = Stops.STOP_EXIT;
      await browser.close();
      return;
    }
  }

  // `target` is where DOM actions run: the page, or the iframe given by --frame.
  let target = page;
  if (frameTarget) {
    target = await resolveFrame(page, frameTarget);
    if (!target) {
      out({ ok:false, error:`no iframe matching "${frameTarget}"`, frames: listFrames(page) });
      await browser.close();
      return;
    }
  }

  let result;
  switch (action) {

    case 'url':
      result = { ok:true, applicant: ctx.id, cdp: ctx.cdpUrl, url: safeUrl(page), board: (Boards.forUrl(safeUrl(page)) || {}).id || null, title: await page.evaluate(()=>document.title).catch(()=> '') };
      break;

    case 'pages': {
      const all = [];
      for (const p of context.pages()) {
        let u=''; let t='';
        try { u = p.url(); } catch {}
        try { t = await p.evaluate(()=>document.title).catch(()=> ''); } catch {}
        all.push({ url:u, title:t, closed: (()=>{ try{return p.isClosed();}catch{return true;} })() });
      }
      result = { ok:true, pages: all };
      break;
    }

    case 'gotoHere':
    case 'goto': {
      // Never reopen an applied job's application; its posting only while a follow-up is pending.
      const applied = appliedMatch(arg1);
      if (applied && applied.refuse) { result = applied.refuse; break; }
      const board = browserBoardFor(arg1);
      const turn = board ? await navTurn(board) : null;
      if (turn && !turn.ok) { result = turn; break; }
      await page.goto(arg1, { waitUntil:'domcontentloaded', timeout:30000 });
      await delay(1500);
      result = (board && await wallStop(board, page)) ||
        { ok:true, url: safeUrl(page), ...Guards.turnFields(turn), ...(applied ? { note: applied.note } : {}) };
      break;
    }

    case 'clickAccept': {
      // Click an element (by CSS selector in arg1) while ACCEPTING any JS
      // dialog (confirm/alert) the click triggers. Used for portals whose
      // submit fires a confirm() that the default dismiss would cancel.
      acceptDialogs = true;
      const r = await withTripwire(target, 'click', page, (arg) => {
        const el = document.querySelector(arg.sel);
        if (!el) return { found:false };
        if (arg.dryRun) { el.setAttribute('data-autojob-tw', '1'); return { found:true }; }
        el.click();
        return { found:true };
      }, { sel: arg1 });
      if (r.refused) { result = r.refused; break; }
      const found = !!(r.value && r.value.found);
      await delay(2500);
      result = { ok: found, found, url: safeUrl(page) };
      break;
    }

    case 'keepOne': {
      // Keep only the last open tab; close all others.
      const ps = context.pages();
      let closed = 0;
      for (let i = 0; i < ps.length - 1; i++) {
        try { await ps[i].close(); closed++; } catch {}
      }
      result = { ok:true, closed, remaining: context.pages().length };
      break;
    }

    case 'keepOnly': {
      // Close every tab whose URL does NOT include arg1 (substring); keep the rest.
      let closed = 0, kept = 0;
      for (const p of context.pages()) {
        let u=''; try { u = p.url(); } catch {}
        if (arg1 && u.includes(arg1)) { kept++; continue; }
        try { await p.close(); closed++; } catch {}
      }
      result = { ok:true, closed, kept };
      break;
    }

    case 'read': {
      const fullText = await target.evaluate(()=>document.body.innerText||'').catch(()=> '');
      const onBoard = browserBoardFor(safeUrl(page));
      const wall = onBoard && await wallStop(onBoard, page, fullText);
      if (wall) { result = wall; break; }
      // A failed sign-in page: block automatic sign-in there (24 h, or until the .env changes).
      if (onBoard && onBoard.loginFailedText && onBoard.loginFailedText.test(fullText)) {
        result = Guards.recordLoginFailure(guardOpts(onBoard));
        break;
      }
      result = { ok:true, text: fullText.slice(0, 6000) };
      // Auto-save the full text when this page is a tracked job. A failure here
      // must never change the normal read output.
      try {
        const pageUrl = safeUrl(page);
        const board = Boards.forUrl(pageUrl);
        if (board && fullText) {
          const posting = S.withJobsLock(ctx.paths, () => PostingText.saveForPage(ctx.paths, S.loadJobs(ctx.paths), board, pageUrl, fullText));
          if (posting) result.postingText = posting;
        }
      } catch (e) {
        // Only report a failure if we got as far as a tracked page; otherwise stay silent.
      }
      break;
    }

    case 'scan': {
      const frames = frameTarget ? [] : listFrames(page);
      result = { ok:true, url: safeUrl(page), ...(frameTarget ? { frame: target.url() } : {}), ...(await scan(target)) };
      result.fingerprint = Fillplan.fingerprint(safeUrl(page), result.heading, result.fields);
      result = compactScan(result);
      if (frames.length) {
        result.frames = frames;
        result.frameHint = 'This page has iframes. If the form fields you expect are missing, re-run with --frame "<url part or iframe css>".';
        if (frames.some(f => f.captcha)) Notify.notify('A CAPTCHA is on the page. The applicant solves it in the Chrome window.', { profile: ctx.profile });
      }
      break;
    }

    case 'click':
    case 'clickExact': {
      const r = await withTripwire(target, 'click', page, clickTextEval, { text: arg1, exact: action === 'clickExact' });
      if (r.refused) { result = r.refused; break; }
      await delay(1000);
      result = r.value.found ? { ok:true, clicked: r.value.on, _choice: choiceClickLog(r.descriptor, r.fieldKind) } : { ok:false, error:`no element matching "${arg1}"` };
      break;
    }

    case 'fill':
    case 'fillSecret': {
      let value = arg2;
      if (action === 'fillSecret') {
        if (!/^[A-Z][A-Z0-9_]*$/.test(arg2 || '')) { result = { ok:false, error:'usage: fillSecret "<label regex>" <ENV_VAR_NAME>' }; break; }
        // After a failed sign-in on this board, no automatic sign-in for 24 h (or until the .env changes).
        const onBoard = browserBoardFor(safeUrl(page));
        const loginBlock = onBoard && Guards.loginBlocked(guardOpts(onBoard));
        if (loginBlock) { result = loginBlock; break; }
        value = process.env[arg2];
        if (!value) { result = { ok:false, error:`${arg2} is not set in applicants/${ctx.id}/.env (or the repo-root .env)` }; break; }
      }
      let rr;
      let fieldKind = null;
      if (action === 'fill') {
        const r = await withTripwire(target, 'fill', page, fillEval, { ...fieldSel(arg1), value });
        if (r.refused) { result = r.refused; break; }
        rr = r.value;
        fieldKind = r.fieldKind;
      } else {
        rr = await target.evaluate(fillEval, { ...fieldSel(arg1), value, dryRun: false });
      }
      let typed = null;
      if (rr.found && rr.widget) {
        try { typed = await typeIntoWidget(target, page, rr.id, value); }
        catch (e) { result = { ok:false, error:`could not type into ${rr.id}: ${e.message.split('\n')[0]}` }; break; }
      }
      result = rr.found ? { ok:true, filled: rr.label, id: rr.id, name: rr.name, value: action === 'fillSecret' ? `(${arg2})` : Redact.redactValue(value, secrets()), ...(typed ? { typed: true, committed: typed.committed, visible: typed.visible } : {}), _fieldKind: fieldKind } : { ok:false, error:`no field matching ${/^(#|\[|css:)/.test(String(arg1)) ? arg1 : `/${arg1}/`}` };
      break;
    }

    case 'selectRadio': {
      // arg1 = question/group text (scopes the search to that question; "*" or "" = whole page)
      // arg2 = option label. Among radios whose label matches, pick the one whose
      // CLOSEST ancestor contains the question text, so two Yes/No questions on
      // one page can't be confused.
      const r = await withTripwire(target, 'click', page, selectRadioEval, { group: arg1 || '', option: arg2 }, { choiceText: arg2 });
      if (r.refused) { result = r.refused; break; }
      await delay(500);
      const rr = r.value;
      // Logged under the radio's own question (legend), else the question text given.
      const question = (r.descriptor && r.descriptor.questionLabel) || (arg1 && arg1 !== '*' ? arg1 : '');
      result = rr.found ? { ok:true, ...rr, ...(rr.ambiguous ? { warning:'several matching options; verify with scan that the right question changed, else use clickSelector "#id"' } : {}), _field: question || undefined, _fieldKind: r.fieldKind }
                       : { ok:false, error:rr.reason };
      break;
    }

    case 'check':
    case 'uncheck': {
      const want = action === 'check';
      const r = await withTripwire(target, 'click', page, (arg) => {
        const norm = s => (s||'').replace(/\s+/g,' ').trim().toLowerCase();
        const needle = norm(arg.label);
        const boxes = Array.from(document.querySelectorAll('input[type="checkbox"], [role="checkbox"]'));
        const labelOf = (el) => { if (el.id){const l=document.querySelector(`label[for="${CSS.escape(el.id)}"]`);if(l)return l.innerText;} const w=el.closest('label'); if(w)return w.innerText; return el.getAttribute('aria-label')||el.innerText||''; };
        const isOn = el => el.checked ?? (el.getAttribute('aria-checked') === 'true');
        const el = boxes.find(b => norm(labelOf(b)).includes(needle));
        if (!el) return { found:false, available: boxes.map(b => labelOf(b).replace(/\s+/g,' ').trim().slice(0,60)).filter(Boolean).slice(0,12) };
        if (arg.dryRun) { el.setAttribute('data-autojob-tw', '1'); return { found:true }; }
        if (isOn(el) !== arg.want) el.click();
        return { found:true, label: labelOf(el).replace(/\s+/g,' ').trim().slice(0,60), checked: isOn(el) };
      }, { label: arg1, want });
      if (r.refused) { result = r.refused; break; }
      const rr = r.value;
      result = rr.found ? { ok:true, ...rr, _fieldKind: r.fieldKind } : { ok:false, error:`no checkbox matching "${arg1}"`, available: rr.available };
      break;
    }

    case 'selectOption': {
      const r = await withTripwire(target, 'click', page, selectOptionEval, { label: arg1, option: arg2 }, { choiceText: arg2 });
      if (r.refused) { result = r.refused; break; }
      const rr = r.value;
      result = rr.found ? { ok:true, ...rr, _fieldKind: r.fieldKind } : { ok:false, error:`selectOption failed: ${rr.reason}`, detail:rr };
      break;
    }

    case 'upload': {
      let file = arg1 || ctx.resumePath;
      if (file && !path.isAbsolute(file) && !fs.existsSync(file) && fs.existsSync(path.join(ctx.paths.dir, file))) file = path.join(ctx.paths.dir, file);
      if (!file || !fs.existsSync(file)) { result = { ok:false, error:`file not found: ${file || '(profile.resumeFile not set)'}` }; break; }
      const refused = Tripwires.uploadCheck(file, ctx.paths);
      if (refused) { result = refused; break; }
      const inp = target.locator(arg2 || 'input[type="file"]').first();
      if (await inp.count() === 0) { result = { ok:false, error:'no file input', hint:'some sites hide the input until you click "Upload"; click it first, then retry, or pass the input css as the 2nd argument' }; break; }
      await inp.setInputFiles(file);
      await delay(4000); // parsers often fire an alert() a few seconds after upload
      result = { ok:true, uploaded: path.basename(file) };
      break;
    }

    case 'screenshot': {
      fs.mkdirSync(ctx.paths.screenshots, { recursive: true });
      const reviewIdx = argv.indexOf('--review');
      let name;
      if (reviewIdx !== -1) {
        const reviewId = argv[reviewIdx + 1];
        if (!reviewId) { result = { ok:false, error:'usage: pw.js screenshot --review <jobId> [--followup <id>]' }; break; }
        name = `${followupFlag ? followupFlag + '-' : 'review-'}${PostingText.safeJobId(reviewId)}.png`;
      } else {
        name = arg1 || 'pw_shot.png';
      }
      const file = path.isAbsolute(name) ? name : path.join(ctx.paths.screenshots, path.basename(name));
      try { await page.screenshot({ path: file, fullPage: true }); result = { ok:true, screenshot: file }; }
      catch (e) { result = { ok:false, error: e.message }; }
      break;
    }

    case 'comboPickReal': {
      // Use Playwright's real input events (faithful mouse/keyboard) to open an
      // ARIA combobox and choose an option. Better for portaled React listboxes
      // and for widgets that only populate on a real click (iCIMS).
      // The option is the exact text, else a whole-word match ("Male" is never "Female").
      // The result lists what is actually selected (Workday pills, id pill-<id>); it is
      // not ok when the pills show a different option than the one asked for.
      try {
        const combo = target.locator(arg1).first();
        if (!(await combo.count())) { result = { ok:false, error:`no element for selector ${arg1}` }; break; }
        const tw = await tripwireLocator(target, page, combo, { choiceText: arg2 });
        if (tw.refused) { result = tw.refused; break; }
        // Logged under the combobox's own label (or the selector when it has none).
        const meta = { _field: tw.descriptor.label || tw.descriptor.questionLabel || arg1, _fieldKind: tw.fieldKind };
        const readSelected = () => target.evaluate(readSelectedEval, arg1).catch(() => ({ values: [], source: null }));
        const listOptions = async () => {
          const opts = target.getByRole('option');
          const texts = (await opts.allInnerTexts().catch(() => [])).map(x => x.replace(/\s+/g, ' ').trim());
          return { opts, texts, i: Answers.bestOptionIndex(texts, arg2) };
        };
        await combo.scrollIntoViewIfNeeded().catch(()=>{});
        await combo.click({ timeout: 8000 });
        await delay(500);
        let via = 'click';
        let found = await listOptions();
        if (found.i === -1) {
          // Type to filter (combobox-with-typeahead). Never press Enter blind: it takes whatever is highlighted.
          await page.keyboard.type(arg2, { delay: 40 });
          await delay(700);
          via = 'typeahead';
          found = await listOptions();
          if (found.i === -1) {
            await page.keyboard.press('Control+A').catch(()=>{});
            await page.keyboard.press('Backspace').catch(()=>{});
            const sel = await readSelected();
            result = { ok:false, error:`no option matching "${arg2}" (nothing was selected)`, options: found.texts.slice(0, 15), selected: sel.values, ...meta };
            break;
          }
        }
        const chose = found.texts[found.i];
        await found.opts.nth(found.i).click();
        await delay(500);
        const sel = await readSelected();
        const hit = sel.values.some(v => Answers.bestOptionIndex([v], arg2) !== -1);
        if (sel.source === 'pills' && sel.values.length && !hit) {
          result = { ok:false, error:`the selection is ${JSON.stringify(sel.values)}, not "${arg2}"`, chose, via, selected: sel.values, ...meta };
          break;
        }
        result = { ok:true, chose, via, selected: sel.values,
          ...(sel.values.length && hit ? {} : { warning: 'could not confirm the selected value (a hierarchical prompt shows its pill only after the last level); read it with scan or probe' }),
          ...meta };
      } catch (e) {
        result = { ok:false, error: e.message.split('\n')[0] };
      }
      break;
    }

    case 'comboPick': {
      // Open an ARIA combobox (arg1 = selector) and pick the option whose text
      // matches arg2, all within one page interaction so the popup doesn't close.
      const r = await withTripwire(target, 'click', page, async (arg) => {
        const { sel, option, dryRun } = arg;
        const norm = s => (s||'').replace(/\s+/g,' ').trim().toLowerCase();
        const want = norm(option);
        const combo = document.querySelector(sel);
        if (!combo) return { found:false, ok:false, reason:'combobox not found' };
        if (dryRun) { combo.setAttribute('data-autojob-tw', '1'); return { found:true }; }
        combo.scrollIntoView({ block:'center' });
        combo.click();
        const wait = ms => new Promise(r=>setTimeout(r,ms));
        let opts = [];
        for (let i=0;i<20;i++){
          await wait(100);
          opts = Array.from(document.querySelectorAll('[role="option"], li[role="option"]'))
            .filter(e => e.offsetParent !== null || e.getClientRects().length);
          if (opts.length) break;
        }
        if (!opts.length) return { ok:false, reason:'no options rendered after open' };
        const wordIn = (t, w) => !!w && new RegExp('(?:^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])').test(t);
        let opt = opts.find(o => norm(o.innerText) === want) || opts.find(o => wordIn(norm(o.innerText), want));
        if (!opt) return { ok:false, reason:'option not found', sample: opts.slice(0,8).map(o=>o.innerText.trim()) };
        opt.scrollIntoView({ block:'center' });
        opt.click();
        await wait(300);
        return { ok:true, chose: opt.innerText.replace(/\s+/g,' ').trim().slice(0,40) };
      }, { sel: arg1, option: arg2 }, { choiceText: arg2 });
      if (r.refused) { result = r.refused; break; }
      const rr = r.value;
      // Logged under the combobox's own label (or the selector when it has none).
      const d = r.descriptor || {};
      result = rr.ok ? { ok:true, chose:rr.chose, _field: d.label || d.questionLabel || arg1, _fieldKind: r.fieldKind } : { ok:false, error:rr.reason, detail:rr.sample };
      break;
    }

    case 'clickReal': {
      // Trusted mouse click through Playwright. Browsers only let trusted clicks
      // open popups, and some widgets ignore element.click().
      const before = context.pages().length;
      let choice = null;
      try {
        const loc = target.locator(arg1).first();
        // Wait for a late-rendered target, then check it before the click (never click unchecked).
        try { await loc.waitFor({ state: 'attached', timeout: 10000 }); }
        catch (e) { result = e.name === 'TimeoutError' ? { ok:false, error:`no element for selector ${arg1}` } : { ok:false, error: e.message.split('\n')[0] }; break; }
        const tw = await tripwireLocator(target, page, loc);
        if (tw.refused) { result = tw.refused; break; }
        choice = choiceClickLog(tw.descriptor, tw.fieldKind);
        await loc.click({ timeout: 10000 });
      } catch (e) { result = { ok:false, error: e.message.split('\n')[0] }; break; }
      await delay(3000);
      const pages = context.pages();
      const opened = pages.length > before ? pages.slice(before).map(safeUrl) : [];
      result = { ok:true, clicked: arg1, url: safeUrl(page), ...(opened.length ? { newTabs: opened, hint:'A new tab opened. Act on it with --tab "<part of its URL>".' } : {}), _choice: choice };
      break;
    }

    case 'clickSelector': {
      const r = await withTripwire(target, 'click', page, clickSelectorEval, { sel: arg1 });
      if (r.refused) { result = r.refused; break; }
      await delay(700);
      const rr = r.value;
      result = rr.found ? { ok:true, ...rr, _choice: choiceClickLog(r.descriptor, r.fieldKind) } : { ok:false, error:`no element for selector ${arg1}` };
      break;
    }

    case 'listOptions': {
      // After opening a combobox, list the visible option elements.
      const r = await target.evaluate(() => {
        const opts = Array.from(document.querySelectorAll('[role="option"], li[role="option"]'))
          .filter(e => e.offsetParent !== null || e.getClientRects().length)
          .map(e => ({ id:e.id||'', text:(e.innerText||'').replace(/\s+/g,' ').trim().slice(0,40) }))
          .filter(o => o.text);
        return { options: opts.slice(0, 60) };
      });
      result = { ok:true, ...r };
      break;
    }

    case 'probeSelects': {
      const r = await target.evaluate(() => {
        const sels = Array.from(document.querySelectorAll('select')).map(s => ({
          id: s.id, name: s.name,
          hidden: s.offsetParent === null,
          optionCount: s.options.length,
          firstOptions: Array.from(s.options).slice(0,5).map(o=>o.text),
        }));
        const combos = Array.from(document.querySelectorAll('[role="combobox"], [aria-haspopup="listbox"], [class*="select" i] button, button[aria-expanded]')).map(c => ({
          tag: c.tagName.toLowerCase(), id: c.id, role: c.getAttribute('role')||'',
          ariaLabel: c.getAttribute('aria-label')||'', ariaExpanded: c.getAttribute('aria-expanded')||'',
          text: (c.innerText||'').replace(/\s+/g,' ').trim().slice(0,40),
        })).slice(0,15);
        return { selects: sels, combos };
      });
      result = { ok:true, ...r };
      break;
    }

    case 'probe': {
      // Dump structure of interactive elements whose text/label matches arg1,
      // plus any listbox/option elements currently in the DOM.
      const r = await target.evaluate((needle) => {
        const norm = s => (s||'').replace(/\s+/g,' ').trim();
        const want = (needle||'').toLowerCase();
        const describe = el => ({
          tag: el.tagName.toLowerCase(),
          role: el.getAttribute('role') || '',
          type: el.getAttribute('type') || '',
          id: el.id || '',
          name: el.getAttribute('name') || '',
          ariaLabel: el.getAttribute('aria-label') || '',
          ariaExpanded: el.getAttribute('aria-expanded') || '',
          text: norm(el.innerText || el.textContent || el.value).slice(0, 50),
          dataAttrs: Object.fromEntries(Array.from(el.attributes).filter(a=>a.name.startsWith('data-')).map(a=>[a.name,a.value]).slice(0,6)),
        });
        const all = Array.from(document.querySelectorAll('button, [role], select, input, div, span'));
        const matches = all.filter(el => {
          const t = norm(el.innerText||el.textContent||el.value).toLowerCase();
          const al = (el.getAttribute('aria-label')||'').toLowerCase();
          return (t && t.includes(want)) || al.includes(want);
        }).slice(0, 8).map(describe);
        const options = Array.from(document.querySelectorAll('[role="option"], li[role="option"], [role="listbox"] *'))
          .filter(e => e.offsetParent).slice(0, 15).map(e => norm(e.innerText).slice(0,40)).filter(Boolean);
        return { matches, options };
      }, arg1);
      for (const m of r.matches) {
        m.text = Redact.redactValue(m.text, secrets());
        for (const k of Object.keys(m.dataAttrs)) m.dataAttrs[k] = Redact.redactValue(m.dataAttrs[k], secrets());
      }
      r.options = r.options.map(o => Redact.redactValue(o, secrets()));
      result = { ok:true, ...r };
      break;
    }

    case 'session': {
      const sessionId = arg1 || Boards.enabledIds(ctx.profile)[0];
      if (!sessionId) throw new Error('no browser board is configured in profile.search.boards; feed boards are fetched with scripts/fetch_feeds.js');
      const board = Boards.getBrowser(sessionId);
      if (argv.includes('--here')) {
        // Check the sign-in on the page that is open now, without loading anything (no page
        // budget, and the page, e.g. an MWEJobs job page kept open during an employer
        // application, stays where it is).
        const hereUrl = safeUrl(page);
        let host = '';
        try { host = new URL(hereUrl).hostname; } catch {}
        if (!board.hosts.some(h => host === h || host.endsWith(`.${h}`))) {
          result = { ok:false, error:`the current tab (${hereUrl.slice(0, 120)}) is not a ${board.name} page; add --tab ${board.hosts[0]}`, board: board.id };
          break;
        }
        const hereText = await bodyText(page);
        const hereWall = await wallStop(board, page, hereText);
        if (hereWall) { result = { ...hereWall, board: board.id, signedIn: false, url: hereUrl, here: true }; break; }
        let hereSigned = !(board.signedOutUrl && board.signedOutUrl.test(hereUrl));
        if (hereSigned && board.signedIn) {
          const v = await page.evaluate(board.signedIn).catch(() => null);
          if (v === false) hereSigned = false;
        }
        const state = board.pageState ? await page.evaluate(board.pageState).catch(() => null) : null;
        result = { ok:true, board: board.id, signedIn: hereSigned, blocked: false, url: hereUrl, here: true,
          ...(state ? { pageState: state } : {}),
          ...(!hereSigned ? { hint: `Not signed in. Signing in leaves this page; see board-${board.id}.md.` } : {}) };
        break;
      }
      const turn = await navTurn(board);
      if (!turn.ok) { result = turn; break; }
      await page.goto(board.accountUrl, { waitUntil:'domcontentloaded', timeout:30000 });
      await delay(board.settleMs);
      const finalUrl = safeUrl(page);
      const text = await bodyText(page);
      // An anti-bot or time-out page: stop 'wall' (blocked: true) with when the pause ends.
      const wall = await wallStop(board, page, text);
      if (wall) { result = { ...wall, board: board.id, signedIn: false, url: finalUrl }; break; }
      let signedIn = !(board.signedOutUrl && board.signedOutUrl.test(finalUrl));
      if (signedIn && board.signedIn) {
        const v = await page.evaluate(board.signedIn).catch(() => null);
        if (v === false) signedIn = false;
      }
      // Boards whose account page shows the applicant: is it this applicant's account?
      const identity = board.showsIdentity && signedIn ? Health.identityIn(text, ctx.profile) : null;
      // Does the page still have what the board module relies on? (start.js stops on ok: false.)
      const layout = signedIn && board.healthCheck
        ? await page.evaluate(board.healthCheck).catch(e => ({ ok: false, missing: [], error: e.message.split('\n')[0] }))
        : null;
      result = { ok:true, board: board.id, signedIn, blocked: false, url: finalUrl, ...Guards.turnFields(turn),
        ...(identity ? { identity } : {}),
        ...(layout ? { layout } : {}),
        ...(layout && !layout.ok ? { hint: Stops.layoutChanged(board).error } : {}),
        ...(!signedIn ? { hint: (board.actions || {}).signIn
          ? `Not signed in. Run: node scripts/pw.js boardAction ${board.id} signIn`
          : board.loginUrl
          ? `Not signed in. Sign in at ${board.loginUrl} as described in board-${board.id}.md.`
          : `Ask the applicant to sign in to ${board.name} in the open Chrome window.` } : {}) };
      break;
    }

    case 'search': {
      const board = Boards.getBrowser(arg1);
      const query = arg2;
      const location = argv[3] || ((ctx.profile.search || {}).locations || [])[0] || '';
      if (!board.searchUrl && board.searchAction) {
        // Form-based board with a scripted search (e.g. MWEJobs): fill and submit the form.
        if (!query) { result = { ok:false, error:`usage: pw.js search ${board.id} "<title>" ["<location>"]` }; break; }
        const st = { context, page };
        const r = await runBoardSteps(st, board, board.searchAction, board.actions[board.searchAction], [query, location]);
        page = st.page;
        result = r.ok
          ? { ok:true, board: board.id, query, location, url: r.url, blocked: false, ...Guards.turnFields(r), next: `node scripts/pw.js extractJobs ${board.id}` }
          : r;
        break;
      }
      if (!board.searchUrl) {
        const turn = await navTurn(board);
        if (!turn.ok) { result = turn; break; }
        await page.goto(board.searchFormUrl, { waitUntil:'domcontentloaded', timeout:30000 });
        await delay(board.settleMs);
        const wall = await wallStop(board, page);
        if (wall) { result = wall; break; }
        result = { ok:true, board: board.id, form: true, url: safeUrl(page), ...Guards.turnFields(turn),
          hint: `${board.name} search results can't be opened by URL. Fill this form as described in board-${board.id}.md (query "${query || ''}", location "${location}"), submit it, then run extractJobs.` };
        break;
      }
      if (!query) { result = { ok:false, error:'usage: pw.js search <board> "<title>" ["<location>"]' }; break; }
      const url = board.searchUrl({ query, location, radiusMiles: (ctx.profile.search || {}).radiusMiles });
      const turn = await navTurn(board);
      if (!turn.ok) { result = turn; break; }
      await page.goto(url, { waitUntil:'domcontentloaded', timeout:30000 });
      await delay(board.settleMs);
      result = (await wallStop(board, page)) || { ok:true, board: board.id, query, location, url: safeUrl(page), blocked: false, ...Guards.turnFields(turn) };
      break;
    }

    case 'nextPage': {
      const board = arg1 ? Boards.getBrowser(arg1) : Boards.forUrl(safeUrl(page));
      if (!board || !board.nextPageSelector) { result = { ok:false, error:'no board nextPageSelector for this page; use click "Next" instead' }; break; }
      // Some boards page with JavaScript (URL unchanged), so "did it move?" also
      // compares the first result card before and after.
      const firstId = async () => ((await page.evaluate(board.extractCards).catch(() => []))[0] || {}).nativeId || null;
      const before = safeUrl(page);
      const beforeFirst = await firstId();
      const canPage = await page.evaluate(sel => { const el = document.querySelector(sel); return !!el && !el.closest('.disabled') && el.getAttribute('aria-disabled') !== 'true'; }, board.nextPageSelector).catch(() => false);
      if (!canPage) { result = { ok:false, board: board.id, error:'no next-page control (last page?)' }; break; }
      const turn = await navTurn(board);
      if (!turn.ok) { result = turn; break; }
      const found = await page.evaluate(sel => { const el = document.querySelector(sel); if (!el || el.closest('.disabled') || el.getAttribute('aria-disabled') === 'true') return false; el.scrollIntoView({ block:'center' }); el.click(); return true; }, board.nextPageSelector).catch(() => false);
      if (!found) { result = { ok:false, board: board.id, error:'no next-page control (last page?)' }; break; }
      let changed = false, afterFirst = beforeFirst;
      for (let i = 0; i < 60 && !changed; i++) { // up to 30 s: big JS-rendered pages (MWE, 100 cards) are slow
        await delay(500);
        page = pickPage(context);
        afterFirst = await firstId();
        changed = safeUrl(page) !== before || (afterFirst !== null && afterFirst !== beforeFirst);
      }
      await delay(board.settleMs);
      const wall = await wallStop(board, page);
      if (wall) { result = wall; break; }
      result = { ok:true, board: board.id, url: safeUrl(page), changed, ...Guards.turnFields(turn),
        ...(changed ? {} : { hint:'The page did not change. It may still be rendering (read/scan to check), or this was the last page.' }) };
      break;
    }

    case 'boardAction': {
      const board = Boards.get(arg1);
      const act = board.actions && board.actions[arg2];
      if (!act) { result = { ok:false, error:`board ${board.id} has no action "${arg2 || ''}"`, actions: Object.fromEntries(Object.entries(board.actions || {}).map(([k, v]) => [k, v.description || ''])) }; break; }
      if (act.steps) {
        // A fixed sequence declared as data (lib/boardsteps.js), one attempt per step.
        const st = { context, page };
        result = await runBoardSteps(st, board, arg2, act, argv.slice(3));
        page = st.page;
        break;
      }
      const before = safeUrl(page);
      const value = await target.evaluate(act.run, argv[3] === undefined ? null : argv[3]).catch(e => ({ error: e.message.split('\n')[0] }));
      let navigated = false;
      if (act.waitForNavigation) {
        for (let i = 0; i < 40 && !navigated; i++) {
          await delay(500);
          page = pickPage(context);
          navigated = safeUrl(page) !== before;
        }
        try { await page.waitForLoadState('domcontentloaded', { timeout: 10000 }); } catch {}
      } else {
        await delay(1000);
      }
      result = { ok: !(value && value.error), board: board.id, action: arg2, result: value, urlBefore: before, url: safeUrl(page),
        ...(act.waitForNavigation ? { navigated } : {}), tabs: context.pages().length };
      break;
    }

    case 'saveFixture': {
      // A parser-test fixture of this page, staged for a person to review (adding-a-job-board.md).
      const args = argv.slice(1);
      const bi = args.indexOf('--board');
      const boardId = bi >= 0 ? args[bi + 1] : null;
      if (bi >= 0) args.splice(bi, 2);
      const name = args[0];
      if (!name || !Fixture.NAME_RE.test(name) || (bi >= 0 && !boardId)) {
        result = { ok:false, error:'usage: pw.js saveFixture <name: lowercase letters, digits, hyphens> [--board <id>]' }; break;
      }
      const board = boardId ? Boards.getBrowser(boardId) : null;
      const cards = board ? await target.evaluate(board.extractCards) : null;
      const raw = await target.evaluate(Fixture.cleanPage);
      const { html, residual } = Fixture.scrub(raw, ctx.profile, process.env);
      const dir = ctx.paths.fixturesStaging;
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const write = (file, data) => { const f = path.join(dir, file); fs.writeFileSync(f, data, { mode: 0o600 }); fs.chmodSync(f, 0o600); return file; };
      const files = [write(`${name}.html`, html)];
      files.push(write(`${name}.meta.json`, JSON.stringify(Fixture.metaFor({ name, board: boardId, url: safeUrl(page), cards }), null, 2) + '\n'));
      let cardsResidual = null;
      if (cards) {
        const s = Fixture.scrub(JSON.stringify(cards, null, 2), ctx.profile, process.env);
        cardsResidual = s.residual;
        files.push(write(`${name}.cards.json`, s.html + '\n'));
      }
      const left = Fixture.residualTotal(residual) + (cardsResidual ? Fixture.residualTotal(cardsResidual) : 0);
      result = { ok:true, staged: path.relative(A.ROOT, dir), files, kb: Math.round(html.length / 1024),
        cardsParsed: cards ? cards.length : null, residual, ...(cardsResidual ? { cardsResidual } : {}),
        hint: left
          ? 'Some personal data is still in the staged files (see residual). Do not copy them anywhere; tell the person.'
          : 'A person must review the staged files for personal data before copying them to test/fixtures/boards/ and committing them (adding-a-job-board.md).' };
      break;
    }

    case 'extractJobs': {
      // Read the result cards on the CURRENT page with the board's extractCards()
      // and merge new jobs into the active applicant's jobs.json.
      const board = arg1 ? Boards.getBrowser(arg1) : Boards.forUrl(safeUrl(page));
      if (!board) { result = { ok:false, error:`this page (${safeUrl(page)}) is not a known board; pass the board id`, boards: Boards.ids() }; break; }
      let cards = await page.evaluate(board.extractCards);
      if (cards.length === 0) {
        // Still rendering? Look once more, then tell a wall, an empty search and a changed layout apart.
        await delay(board.settleMs);
        cards = await page.evaluate(board.extractCards);
      }
      if (cards.length === 0) {
        const text = await bodyText(page);
        const wall = await wallStop(board, page, text);
        if (wall) { result = { ...wall, board: board.id, url: safeUrl(page) }; break; }
        if (!(board.noResultsText && board.noResultsText.test(text))) {
          result = Stops.layoutChanged(board, { url: safeUrl(page),
            detail: 'No result cards were found, and the page is neither an anti-bot page nor an empty search.' });
          break;
        }
      }
      let merged;
      try { merged = S.withJobsLock(ctx.paths, () => S.addJobs(ctx.paths, board, cards, { foundVia: safeUrl(page) })); }
      catch (e) { if (e instanceof Locks.LockBusyError) { result = Stops.stop('busy', e.message); break; } throw e; }
      const { added, total } = merged;
      const morePages = cards.length > 0 && !!board.nextPageSelector && await page.evaluate(sel => { const el = document.querySelector(sel); return !!el && !el.closest('.disabled') && el.getAttribute('aria-disabled') !== 'true'; }, board.nextPageSelector).catch(() => false);
      result = { ok:true, board: board.id, scraped: cards.length, added: added.length, total,
        addedJobs: added.map(j => ({ jobId:j.jobId, title:j.title, company:j.company, location:j.location,
          ...(j.possibleDuplicateOf ? { possibleDuplicateOf: j.possibleDuplicateOf } : {}) })),
        ...(cards.length === 0 ? { noResults: true, hint:`${board.name} says no jobs match this search. Try another title or location.` } : {}),
        ...(cards.length ? { next: morePages
          ? `node scripts/pw.js nextPage ${board.id}, then node scripts/pw.js extractJobs ${board.id} (2–3 pages per search)`
          : 'When every search is done: node scripts/screen_jobs.js --skip, skip misfits (node scripts/jobs.js list --status new) and rank the rest by card fit, corridor jobs last; then visit in ranked batches: node scripts/resolve_addresses.js <jobIds best first> --limit <N>, then node scripts/run_search.js --steps rescreen,commute and step 6, until search.shortlistTarget keepers are confirmed (job-search.md steps 2-6)' } : {}) };
      break;
    }

    case 'fillPlan': {
      // Fill a page from a JSON plan the agent wrote (so page text isn't shell-quoted).
      const planArg = arg1;
      if (!planArg) { result = { ok:false, error:'usage: pw.js fillPlan <plan file inside the applicant folder>' }; break; }
      let real;
      // A relative path is tried from the applicant folder, then from the repo root.
      const planCands = path.isAbsolute(planArg) ? [planArg] : [path.join(ctx.paths.dir, planArg), path.join(A.ROOT, planArg)];
      const planHit = planCands.find(c => fs.existsSync(c));
      try { real = fs.realpathSync(planHit || planCands[0]); }
      catch { result = { ok:false, error:`plan file not found: ${planArg}` }; break; }
      let dirReal; try { dirReal = fs.realpathSync(ctx.paths.dir); } catch { dirReal = ctx.paths.dir; }
      const rel = path.relative(dirReal, real);
      if (rel.startsWith('..') || path.isAbsolute(rel)) { result = { ok:false, error:`the plan file must be inside applicants/${ctx.id}/` }; break; }
      let plan;
      try { plan = JSON.parse(fs.readFileSync(real, 'utf8')); } catch (e) { result = { ok:false, error:`plan file is not valid JSON: ${e.message}` }; break; }
      const verrs = Fillplan.validatePlan(plan);
      if (verrs.length) { result = { ok:false, error:'invalid plan', problems: verrs }; break; }
      const pageHost = Fillplan.hostOf(safeUrl(page));
      if (Fillplan.hostOf(plan.host) !== pageHost) { result = Stops.stop('wrong-page', `the plan is for host "${plan.host}" but the page is "${pageHost}".`); break; }
      const sc = await scan(target);
      const fp = Fillplan.fingerprint(safeUrl(page), sc.heading, sc.fields);
      if (plan.fingerprint !== fp) { result = Stops.stop('page-changed', 'The page changed since the scan this plan was written from. Run scan and update the plan.'); break; }
      const secretSet = secrets();
      const policies = ctx.profile.policies || {};
      const changed = [], unchanged = [], errors = [], logEntries = [], committed = {};
      for (const f of plan.fields) {
        const name = f.field.id || f.field.name || f.field.label;
        if (Redact.redactValue(String(f.value), secretSet) === Redact.REDACTED) { errors.push({ field: name, error: 'the value equals a secret or private value; use fillSecret or fillPrivate' }); continue; }
        await clearTwTags(target).catch(() => {});
        const loc = await target.evaluate(fillPlanLocate, f.field);
        if (!loc.found) { errors.push({ field: name, error: loc.ambiguous ? 'the label matches more than one field' : 'no matching field' }); continue; }
        const d = await describeTagged(target, submitSelsFor(page)).catch(() => ({ found: false }));
        if (!d || !d.found) { errors.push({ field: name, error: uncheckedTarget().error }); continue; }
        const isChoice = loc.control === 'select' || loc.control === 'radio' || loc.control === 'checkbox';
        // A plan's choice is checked against the option it names (submit-like controls are not plan fields).
        const { refusal, fieldKind } = isChoice
          ? tripwireDecision({ ...d, matchedSubmit: false, isChoice: true }, 'click', { choiceText: String(f.value) })
          : tripwireDecision(d, 'fill', { value: String(f.value) });
        if (refusal) { errors.push({ field: name, error: refusal.error, stop: refusal.stop }); continue; }
        const res = await target.evaluate(fillPlanApply, { control: loc.control, value: f.value });
        if (res.error) { errors.push({ field: name, error: res.error }); continue; }
        if (res.widget) {
          try { const w = await typeIntoWidget(target, page, res.id, f.value); committed[name] = w.committed; }
          catch (e) { errors.push({ field: name, error: `could not type into ${res.id}: ${e.message.split('\n')[0]}` }); continue; }
          res.changed = true;
        }
        (res.changed ? changed : unchanged).push({ field: name, source: f.source });
        // The field kind from the label (a consent, reference, essay, …), else the plan's own `kind`.
        logEntries.push({ kind: 'answer', action: 'fillPlan', field: name, value: String(f.value), source: f.source, fieldKind: fieldKind || f.kind || null });
      }
      result = { ok: errors.length === 0, changed, unchanged, errors, ...(Object.keys(committed).length ? { committed } : {}) };
      result._log = logEntries;
      break;
    }

    case 'fillKnown': {
      // One pass over the current page: fill only the fields the answers library
      // can source without judgement. No navigation, no Next/Submit, no retry.
      const job = Answerlog.currentJob(S.loadJobs(ctx.paths), safeUrl(page), jobFlag);
      if (!job || !/^applying:/.test(job.status || '')) {
        result = Stops.stop('no-application', 'fillKnown needs a job that is mid-application. Run jobs.js set <jobId> applying:reached-ats first (or pass --job <jobId>).');
        break;
      }
      let priv = {};
      try { delete require.cache[require.resolve(ctx.paths.private)]; priv = require(ctx.paths.private) || {}; } catch {}
      const fields = await target.evaluate(fillKnownCollect);
      const nameOf = f => f.label || f.name || f.id || `field ${f.idx}`;
      const filled = [], left = [], honeypots = [], applyList = [], pending = [];
      for (const f of fields) {
        if (f.control === 'dropdown') {
          // A Workday button dropdown: its options exist only when it is open, so it is reported, not answered.
          const shown = f.value && !/^select one$/i.test(f.value) ? ` (currently "${f.value}")` : '';
          left.push({ field: nameOf(f), id: f.id || undefined, reason: `a button dropdown${shown}; the agent answers it: comboPickReal "#${f.id}" "<option>"` });
          continue;
        }
        const d = Answers.decide(ctx.profile, priv, f);
        if (d.honeypot) { honeypots.push(nameOf(f)); continue; }
        if (d.left) { left.push({ field: nameOf(f), reason: d.left }); continue; }
        applyList.push({ idx: f.idx, kind: d.kind, value: d.value, optionText: d.optionText, phone: d.kindHint === 'phone' });
        pending.push({ f, d });
      }
      const applied = applyList.length ? await target.evaluate(fillKnownApply, applyList) : [];
      const logEntries = [];
      for (const { f, d } of pending) {
        const res = applied.find(a => a.idx === f.idx);
        if (res && res.done) {
          const shown = d.eeoAnswer ? `(${String(d.kindHint).replace('eeo:', 'eeoAnswers.')})`
            : d.optionText || d.value || (d.kind === 'uncheck' ? 'unchecked' : d.kind === 'check' ? 'checked' : '');
          filled.push({ field: nameOf(f), value: shown, source: d.source });
          logEntries.push({ kind: 'answer', action: 'fillKnown', field: nameOf(f), value: shown, source: d.source, fieldKind: d.kindHint });
        } else {
          left.push({ field: nameOf(f), reason: (res && res.reason) || 'could not apply' });
        }
      }
      result = { ok: true, job: job.jobId, filled, left, honeypots };
      result._log = logEntries;
      break;
    }

    case 'fillPrivate': {
      // fillPrivate "<label/name regex>" <dotted key> [--format MM/DD/YYYY]:
      // fill a field from a value in the applicant's private.js, by key. The
      // value never appears in the command, the output, or chat.
      const key = arg2;
      if (!arg1 || !key || key.startsWith('--')) { result = { ok:false, error:'usage: pw.js fillPrivate "<label/name regex>" <dotted key> [--format MM/DD/YYYY]' }; break; }
      const fi = argv.indexOf('--format');
      const fmt = fi !== -1 ? argv[fi + 1] : null;
      // An unfamiliar application site (jobs.js set --ats-url) gets no identity data until the applicant confirms it.
      const fpJob = currentLogJob(page);
      if (fpJob && fpJob.ats && fpJob.ats.unfamiliar && fpJob.siteConfirmed !== 'yes') {
        const host = hostOfUrl(fpJob.ats.url || safeUrl(page));
        result = Stops.stop('unfamiliar-site',
          `${host} is an unfamiliar application site. Confirm with the applicant that it is ${fpJob.company || 'the employer'}'s real application site, then run jobs.js annotate ${fpJob.jobId} --site-confirmed yes.`,
          { personMustDo: `The applicant confirms that ${host} is ${fpJob.company || 'the employer'}'s real application site.` });
        break;
      }
      let priv = {};
      try { delete require.cache[require.resolve(ctx.paths.private)]; priv = require(ctx.paths.private) || {}; } catch {}
      const raw = key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), priv);
      if (raw === null || raw === undefined || raw === '') {
        result = Stops.stop('needs-applicant',
          `private.js has no ${key}. Ask the applicant to add it to applicants/${ctx.id}/private.js themselves; never type it into the chat.`,
          { personMustDo: `The applicant adds ${key} to applicants/${ctx.id}/private.js.` });
        break;
      }
      const value = applyDateFormat(raw, fmt);
      const rr = await target.evaluate(fillEval, { ...fieldSel(arg1), value, dryRun: false });
      if (!rr.found) { result = { ok:false, error:`no field matching ${/^(#|\[|css:)/.test(String(arg1)) ? arg1 : `/${arg1}/`}` }; break; }
      if (rr.widget) { try { await typeIntoWidget(target, page, rr.id, value); } catch (e) { result = { ok:false, error:`could not type into ${rr.id}: ${e.message.split('\n')[0]}` }; break; } }
      const shown = `(private.js ${key})`;
      result = { ok:true, filled: rr.label, id: rr.id, name: rr.name, value: shown };
      result._log = [{ kind:'answer', action:'fillPrivate', field: rr.label, value: shown, source: `private.js ${key}`, fieldKind: 'identity' }];
      break;
    }

    case 'submit': {
      // The ONLY action that clicks a final Submit. Gated by status, the page,
      // a CAPTCHA check, a fresh review screenshot and (under approve-each, or
      // whenever a field needs the applicant) a recorded, still-valid approval.
      const subArgs = argv.slice(1);
      const jobId = subArgs[0];
      let css = null, buttonText = null;
      const followUp = followupFlag;
      for (let i = 1; i < subArgs.length; i++) {
        if (subArgs[i] === '--css') { css = subArgs[i + 1]; i++; }
        else if (buttonText == null) buttonText = subArgs[i];
      }
      if (!jobId) { result = { ok:false, error:'usage: pw.js submit <jobId> ["<button text>" | --css "<css>"] [--followup <id>]' }; break; }
      const allJobs = S.loadJobs(ctx.paths);
      const job = S.uniqueJobs(allJobs).find(j => j.jobId === jobId);
      if (!job) { result = { ok:false, error:`no job ${jobId}` }; break; }
      const key = followUp || 'submit';
      const status = S.statusOf(job);
      // 1) status
      if (followUp) {
        if (status !== 'applied') { result = Stops.stop('wrong-status', `Job ${jobId} is ${status}, not applied; the ${followUp} follow-up runs after the job is applied.`); break; }
        if (!(job.followUps || []).some(f => f.id === followUp && f.state === 'pending')) { result = Stops.stop('wrong-status', `Job ${jobId} has no pending follow-up "${followUp}".`); break; }
      } else if (status === 'submitted-unconfirmed') {
        result = Stops.stop('wrong-status', `Submit was already clicked for ${jobId}; don't click again. Confirm the success page, then jobs.js set ${jobId} applied.`); break;
      } else if (status !== 'applying:form-filled') {
        result = Stops.stop('wrong-status', `Job ${jobId} is ${status}. Fill the whole form, set it applying:form-filled, then submit.`); break;
      }
      // 2) page host
      const expectUrl = (!followUp && job.ats && job.ats.url) ? job.ats.url : job.url;
      const pageHost = hostOfUrl(safeUrl(page));
      const expectHost = expectUrl ? hostOfUrl(expectUrl) : '';
      if (expectHost && pageHost && pageHost !== expectHost && baseDomain(pageHost) !== baseDomain(expectHost)) {
        result = Stops.stop('wrong-page', `The page host (${pageHost}) is not this job's (${expectHost}). Open the application page before submitting.`); break;
      }
      // 3) no CAPTCHA frame
      if (listFrames(page).some(f => f.captcha)) {
        result = Stops.stop('captcha', `CAPTCHA on Submit: the applicant solves it and clicks Submit in the Chrome window. Then confirm the success page and run jobs.js set ${jobId} applied.`); break;
      }
      // 4) a review screenshot newer than the last log entry
      const entries = Answerlog.load(ctx.paths, jobId);
      const lastTs = Answerlog.lastTimestamp(entries);
      const reviewShot = path.join(ctx.paths.screenshots, `${followUp ? followUp + '-' : 'review-'}${PostingText.safeJobId(jobId)}.png`);
      const shotTime = fs.existsSync(reviewShot) ? fs.statSync(reviewShot).mtimeMs : 0;
      if (!shotTime || (lastTs && shotTime < new Date(lastTs).getTime())) {
        result = Stops.stop('needs-screenshot', `Take a fresh review screenshot first: pw.js screenshot --review ${jobId}${followUp ? ` --followup ${followUp}` : ''}, show jobs.js review, then approve.`); break;
      }
      // 5) approval
      const needsApp = Answerlog.needsApplicant(entries).length > 0;
      const policy = (ctx.profile.policies || {}).submit || 'approve-each';
      const approvalRequired = !!followUp || policy === 'approve-each' || needsApp;
      const approval = (job.approvals || {})[key];
      if (approvalRequired) {
        if (!approval) { result = Stops.stop('needs-approval', `No recorded approval for this ${followUp ? 'follow-up' : 'submit'}. Run jobs.js review ${jobId}${followUp ? ` --followup ${followUp}` : ''}, then jobs.js approve ${jobId}${followUp ? ` --followup ${followUp}` : ''} --note "...".`); break; }
        const curHash = Answerlog.answersHash(entries, followUp);
        if (approval.logHash !== curHash) {
          const n = Math.max(0, Answerlog.answerEntries(entries, followUp).length - (approval.entries || 0));
          result = Stops.stop('needs-approval', `The answers changed after the approval (${n} new ${n === 1 ? 'entry' : 'entries'}). Show jobs.js review ${jobId} again and get a new OK.`); break;
        }
      }
      // Resolve the click target.
      const board = Boards.forUrl(safeUrl(page));
      if (followUp) {
        const entry = (board && board.afterApply || []).find(f => f.id === followUp);
        css = entry && entry.saveSelector;
        if (!css) { result = { ok:false, error:`board has no saveSelector for follow-up "${followUp}"` }; break; }
      } else if (!css && !buttonText) {
        if (board && board.submitSelectors && board.submitSelectors.length) css = board.submitSelectors[0];
        else { result = { ok:false, error:'give the Submit button text or --css "<css>"' }; break; }
      }
      // Find and tag the button first: a wrong text or stale selector changes nothing
      // (no status change, the approval is kept).
      const located = await target.evaluate(({ css, text }) => {
        document.querySelectorAll('[data-autojob-submit]').forEach(e => e.removeAttribute('data-autojob-submit'));
        const norm = s => (s||'').replace(/\s+/g,' ').trim().toLowerCase();
        let el = css ? document.querySelector(css) : null;
        if (!el && text) { const want = norm(text); const els = Array.from(document.querySelectorAll('button,a,[role=button],input[type=submit],input[type=button]')).filter(e => e.offsetParent !== null || e.getClientRects().length); el = els.find(e => norm(e.innerText||e.textContent||e.value) === want) || els.find(e => norm(e.innerText||e.textContent||e.value).includes(want)); }
        if (!el) return false;
        el.setAttribute('data-autojob-submit', '1');
        return true;
      }, { css, text: buttonText }).catch(() => false);
      if (!located) {
        result = { ok:false, jobId, clicked:false, error:`No ${css ? `element matching ${css}` : `button "${buttonText}"`} on this page. Nothing was clicked, and the job and its approval are unchanged. Run scan to read the Submit button's text.` };
        break;
      }
      // Screenshot, then (for a normal submit) mark submitted-unconfirmed BEFORE the click.
      fs.mkdirSync(ctx.paths.screenshots, { recursive: true });
      const subShot = path.join(ctx.paths.screenshots, `submit-${PostingText.safeJobId(jobId)}.png`);
      try { await page.screenshot({ path: subShot, fullPage: true }); } catch {}
      if (!followUp) {
        try { S.withJobsLock(ctx.paths, () => { const js = S.loadJobs(ctx.paths); S.setStatus(ctx.paths, js, jobId, 'submitted-unconfirmed', { note: `Submit clicked ${new Date().toISOString()}` }); }); }
        catch (e) { result = { ok:false, error:`could not set submitted-unconfirmed: ${e.message}` }; break; }
      }
      // Click once: the tagged button, else (the page re-rendered) find it again.
      const clicked = await target.evaluate(({ css, text }) => {
        const norm = s => (s||'').replace(/\s+/g,' ').trim().toLowerCase();
        let el = document.querySelector('[data-autojob-submit="1"]');
        if (el) el.removeAttribute('data-autojob-submit');
        if (!el && css) el = document.querySelector(css);
        if (!el && text) { const want = norm(text); const els = Array.from(document.querySelectorAll('button,a,[role=button],input[type=submit],input[type=button]')).filter(e => e.offsetParent !== null || e.getClientRects().length); el = els.find(e => norm(e.innerText||e.textContent||e.value) === want) || els.find(e => norm(e.innerText||e.textContent||e.value).includes(want)); }
        if (!el) return false;
        el.scrollIntoView({ block:'center' }); el.click(); return true;
      }, { css, text: buttonText }).catch(() => false);
      // Wait up to 10 s for a success signal.
      let url = safeUrl(page), text = '';
      for (let i = 0; i < 20; i++) {
        await delay(500);
        page = pickPage(context);
        url = safeUrl(page);
        text = await bodyText(page);
        if (looksSubmittedNow(board, url, text)) break;
      }
      const looksSubmitted = looksSubmittedNow(board, url, text);
      // The approval is one use.
      try { S.withJobsLock(ctx.paths, () => { const js = S.loadJobs(ctx.paths); S.clearApproval(ctx.paths, js, jobId, key); }); } catch {}
      result = {
        ok: clicked !== false, jobId, clicked: clicked !== false, looksSubmitted, url, screenshot: subShot,
        ...(followUp ? { followUp } : { status: 'submitted-unconfirmed' }),
        ...(looksSubmitted
          ? (followUp ? { hint: `Saved. Run jobs.js followup ${jobId} ${followUp} done --note "...".` } : { hint: `Looks submitted. Confirm, then jobs.js set ${jobId} applied --method "<how>".` })
          : { hint: `Could not confirm a success page. Check the open tab: if it submitted, ${followUp ? `jobs.js followup ${jobId} ${followUp} done` : `jobs.js set ${jobId} applied`}; if not, investigate (don't click Submit again).` }),
      };
      break;
    }

    case 'advance': {
      // advance "<visible text>" | advance --css "<css>": click a Next/Continue-style
      // control, then confirm the page moved (URL or heading changed). Refuses the
      // final Submit (submit-like text, or a board submit/save selector such as the
      // MWEJobs record Save) and an AI attestation, like click, failing closed; and
      // refuses a blind repeat when nothing was answered since.
      const css = arg1 === '--css' ? arg2 : null;
      const text = css ? null : arg1;
      const button = css || text;
      if (!button) { result = { ok:false, error:'usage: pw.js advance "<visible text>" | pw.js advance --css "<css>"' }; break; }
      const notFound = { ok:false, error:`no advance control matching ${css ? `selector ${css}` : `"${text}"`}` };
      let found = null;
      try { await clearTwTags(target); found = await target.evaluate(advanceEval, { css, text, dryRun: true }); }
      catch { result = uncheckedTarget(); break; }
      if (!found || !found.found) { result = notFound; break; }
      let d = null;
      try { d = await describeTagged(target, submitSelsFor(page)); } catch {}
      if (!d || !d.found) { result = uncheckedTarget(); break; }
      const { refusal } = tripwireDecision(d, 'click');
      if (refusal) {
        result = refusal.stop === 'submit-like'
          ? { ...refusal, error: 'This looks like the final Submit, not a page advance. Use pw.js submit <jobId> after the review step.' }
          : refusal;
        break;
      }
      const beforeUrl = safeUrl(page);
      const beforeHeading = await headingOf(target);
      const job = currentLogJob(page);
      const answersLen = job ? Answerlog.answerEntries(Answerlog.load(ctx.paths, job.jobId)).length : 0;
      const advFile = path.join(ctx.paths.guardDir, '_advance.json');
      let prev = null; try { prev = JSON.parse(fs.readFileSync(advFile, 'utf8')); } catch {}
      if (prev && prev.url === beforeUrl && prev.heading === beforeHeading && prev.button === button && prev.answersLen === answersLen) {
        result = Stops.stop('repeat-advance',
          'The same advance was already tried and nothing has been answered since. A required field is blocking: read the errors and fix the field before clicking again.',
          { hint: 'Fix the blocking field (fill/select), then advance again.' });
        break;
      }
      const clicked = await target.evaluate(advanceEval, { css, text, dryRun: false });
      if (!clicked || !clicked.found) { result = notFound; break; }
      let advanced = false, afterUrl = beforeUrl, afterHeading = beforeHeading;
      for (let i = 0; i < 20 && !advanced; i++) {
        await delay(500);
        page = pickPage(context);
        afterUrl = safeUrl(page);
        afterHeading = await headingOf(frameTarget ? target : page);
        advanced = afterUrl !== beforeUrl || afterHeading !== beforeHeading;
      }
      if (advanced) {
        try { if (fs.existsSync(advFile)) fs.unlinkSync(advFile); } catch {}
        result = { ok:true, advanced:true, url: afterUrl, heading: afterHeading };
      } else {
        const sc = await scan(target).catch(() => ({ fields: [], errors: [] }));
        const requiredEmpty = (sc.fields || []).filter(f => f.required && !f.value && !['checkbox', 'radio'].includes(f.type))
          .map(f => f.label || f.name || f.id).filter(Boolean).slice(0, 12);
        try { fs.mkdirSync(ctx.paths.guardDir, { recursive: true }); fs.writeFileSync(advFile, JSON.stringify({ url: beforeUrl, heading: beforeHeading, button, answersLen, at: new Date().toISOString() })); } catch {}
        result = Stops.stop('not-advanced', 'The page did not change after clicking. A required field is blocking.',
          { errors: sc.errors || [], requiredEmpty, hint: 'A required field is blocking. Read the errors and fix the field; do not click again.' });
      }
      break;
    }

    default:
      result = { ok:false, error:`unknown action "${action}"` };
  }

  try { logActionResult(page, result); } catch {}
  // Keys starting with _ (_log, _field, _fieldKind, _choice) are for the answers log only.
  if (result && typeof result === 'object') for (const k of Object.keys(result)) if (k.startsWith('_')) delete result[k];
  if (dialogs.length) result.dialogs = dialogs;
  const exitCode = Stops.exitCodeFor(result);
  if (exitCode) process.exitCode = exitCode;
  if (result && PERSON_STOPS.has(result.stop)) Notify.notify(result.personMustDo || result.error, { profile: ctx.profile });
  out(result);
  await browser.close(); // CDP detach; leaves Chrome running
}

function safeUrl(p) { try { return p.url(); } catch { return ''; } }

/** In-page: find advance's control by arg.css or visible text (exact, else contains); dry-run tags it, else clicks it. Self-contained. */
function advanceEval(arg) {
  const norm = s => (s||'').replace(/\s+/g,' ').trim().toLowerCase();
  let el;
  if (arg.css) el = document.querySelector(arg.css);
  else {
    const want = norm(arg.text);
    const els = Array.from(document.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"]')).filter(e => e.offsetParent !== null || e.getClientRects().length);
    el = els.find(e => norm(e.innerText||e.textContent||e.value) === want) || els.find(e => norm(e.innerText||e.textContent||e.value).includes(want));
  }
  if (!el) return { found:false };
  if (arg.dryRun) { el.setAttribute('data-autojob-tw', '1'); return { found:true }; }
  el.scrollIntoView({ block:'center' });
  el.click();
  return { found:true };
}

/**
 * In-page: what a combobox currently has selected. Workday pills (ids pill-<id>) in the
 * nearest container that has any; else the control's own value or text (not the "Select One" prompt).
 * Returns { values, source: 'pills' | 'value' | null }. Self-contained.
 */
function readSelectedEval(sel) {
  const C = s => (s || '').replace(/\s+/g, ' ').trim();
  const el = document.querySelector(sel);
  if (!el) return { values: [], source: null };
  let a = el.parentElement, d = 0;
  while (a && d < 4) {
    const pills = Array.from(a.querySelectorAll('[id^="pill-"]')).map(p => C(p.innerText || p.textContent)).filter(Boolean);
    if (pills.length) return { values: pills, source: 'pills' };
    a = a.parentElement; d++;
  }
  const raw = el.tagName === 'SELECT' ? ((el.options[el.selectedIndex] || {}).text || '') : /^(INPUT|TEXTAREA)$/.test(el.tagName) ? el.value : (el.innerText || el.textContent);
  const v = C(raw);
  return v && !/^(select one|select|choose)\b/i.test(v) ? { values: [v], source: 'value' } : { values: [], source: null };
}

/** In-page click by visible text (exact, else contains unless arg.exact); dry-run tags it. Self-contained. */
function clickTextEval(arg) {
  const norm = s => (s||'').replace(/\s+/g,' ').trim().toLowerCase();
  const want = norm(arg.text);
  const els = Array.from(document.querySelectorAll(
    'button, a, [role="button"], [role="radio"], [role="tab"], [role="option"], label, input[type="submit"], input[type="button"]'
  )).filter(e => e.offsetParent !== null || e.getClientRects().length);
  let el = els.find(e => norm(e.innerText||e.textContent||e.value) === want);
  if (!el && !arg.exact) el = els.find(e => norm(e.innerText||e.textContent||e.value).includes(want));
  if (!el) return { found:false };
  if (arg.dryRun) { el.setAttribute('data-autojob-tw', '1'); return { found:true }; }
  el.scrollIntoView({ block:'center' });
  el.click();
  return { found:true, on: (el.innerText||el.textContent||el.value||'').replace(/\s+/g,' ').trim().slice(0,60) };
}

/** In-page click on a CSS selector; dry-run tags it. Self-contained. */
function clickSelectorEval(arg) {
  const el = document.querySelector(arg.sel);
  if (!el) return { found:false };
  if (arg.dryRun) { el.setAttribute('data-autojob-tw', '1'); return { found:true }; }
  el.scrollIntoView({ block:'center' });
  el.click();
  return { found:true, text:(el.innerText||el.textContent||'').replace(/\s+/g,' ').trim().slice(0,40), expanded: el.getAttribute('aria-expanded') };
}

/** In-page <select> choice by label (or id/name), or arg.css; dry-run tags it. Self-contained. */
function selectOptionEval(arg) {
  const { label, css, option, dryRun } = arg;
  const norm = s => (s||'').replace(/\s+/g,' ').trim().toLowerCase();
  const sels = Array.from(document.querySelectorAll('select'));
  const labelOf = (el) => { if (el.id){const l=document.querySelector(`label[for="${CSS.escape(el.id)}"]`);if(l)return l.innerText;} const w=el.closest('label'); if(w)return w.innerText; return el.getAttribute('aria-label')||el.name||''; };
  const sel = css ? document.querySelector(css) : sels.find(s => norm(labelOf(s)).includes(norm(label)) || norm(s.id) === norm(label) || norm(s.name) === norm(label));
  if (!sel) return { found:false, reason:'no <select> with that label', selects: sels.map(s => labelOf(s).replace(/\s+/g,' ').trim().slice(0,60) || s.name || s.id).slice(0,12) };
  const opts = Array.from(sel.options);
  const wordIn = (t, w) => !!w && new RegExp('(?:^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])').test(t);
  const opt = opts.find(o => norm(o.text) === norm(option)) || opts.find(o => norm(o.value) === norm(option)) || opts.find(o => wordIn(norm(o.text), norm(option)));
  if (!opt) return { found:false, reason:'option not in list', options: opts.map(o=>o.text).slice(0,40) };
  if (dryRun) { sel.setAttribute('data-autojob-tw', '1'); return { found:true }; }
  sel.value = opt.value;
  sel.dispatchEvent(new Event('input',{bubbles:true}));
  sel.dispatchEvent(new Event('change',{bubbles:true}));
  return { found:true, select: labelOf(sel).replace(/\s+/g,' ').trim().slice(0,60), chose: opt.text };
}

/**
 * In-page radio choice: the option labelled arg.option whose closest ancestor contains the
 * question text arg.group ("*" or "" = whole page); dry-run tags it. Self-contained.
 */
function selectRadioEval(arg) {
  const { group, option, dryRun } = arg;
  const norm = s => (s||'').replace(/\s+/g,' ').trim().toLowerCase();
  const wantOpt = norm(option);
  const wantGroup = group === '*' ? '' : norm(group);
  const radios = Array.from(document.querySelectorAll('input[type="radio"], [role="radio"]'));
  const labelOf = (el) => {
    if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return l.innerText; }
    const w = el.closest('label'); if (w) return w.innerText;
    return el.getAttribute('aria-label') || el.innerText || el.value || '';
  };
  const wordIn = (t, w) => !!w && new RegExp('(?:^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])').test(t);
  let cands = radios.filter(x => norm(labelOf(x)) === wantOpt);
  if (!cands.length) cands = radios.filter(x => wordIn(norm(labelOf(x)), wantOpt));
  if (!cands.length) return { found:false, reason:`no radio option matching "${option}"` };
  let el = cands[0], ambiguous = false;
  if (wantGroup) {
    const groupText = (x) => {
      const g = x.closest('[role="radiogroup"], fieldset');
      if (!g) return '';
      const ids = (g.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
      return norm([g.getAttribute('aria-label') || '', ...ids.map(id => (document.getElementById(id) || {}).innerText || '')].join(' '));
    };
    const scored = cands.map(x => {
      let a = x, depth = 0;
      while (a && depth < 15) {
        if (norm(a.innerText || a.textContent).includes(wantGroup)) return { x, depth };
        a = a.parentElement; depth++;
      }
      return groupText(x).includes(wantGroup) ? { x, depth: 99 } : null;
    }).filter(Boolean).sort((a, b) => a.depth - b.depth);
    if (!scored.length) return { found:false, reason:`no "${option}" option near question text "${group}"` };
    ambiguous = scored.length > 1 && scored[0].depth === scored[1].depth;
    el = scored[0].x;
  } else {
    ambiguous = cands.length > 1;
  }
  if (dryRun) { el.setAttribute('data-autojob-tw', '1'); return { found:true }; }
  el.scrollIntoView({ block:'center' });
  el.click();
  return { found:true, option: labelOf(el).replace(/\s+/g,' ').trim().slice(0,50), checked: el.checked ?? el.getAttribute('aria-checked'), id: el.id || '', ambiguous };
}

/**
 * In-page read of a field's value for board steps. ref: { css } | { label } (regex on the
 * label, name or id of a text input/textarea/select) | { near } (the first text input or
 * select in the smallest row/container whose text contains `near`). Self-contained.
 */
function fieldValueEval(ref) {
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const fields = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]):not([type="file"]):not([type="submit"]):not([type="button"]), textarea, select'));
  const labelFor = el => { if (el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) return l.innerText; } const w = el.closest('label'); if (w) return w.innerText; return el.getAttribute('aria-label') || ''; };
  let el = null;
  if (ref.css) el = document.querySelector(ref.css);
  else if (ref.label) { const re = new RegExp(ref.label, 'i'); el = fields.find(e => re.test(labelFor(e)) || re.test(e.name || '') || re.test(e.id || '')); }
  else if (ref.near) {
    const want = norm(ref.near).toLowerCase();
    const holders = Array.from(document.querySelectorAll('tr, li, p, div, fieldset, td, span, label'))
      .filter(e => norm(e.textContent).toLowerCase().includes(want))
      .sort((a, b) => norm(a.textContent).length - norm(b.textContent).length);
    for (const h of holders) {
      let box = h;
      for (let d = 0; d < 3 && box && !el; d++, box = box.parentElement) el = box.querySelector('input[type="text"], input:not([type]), textarea, select');
      if (el) break;
    }
  }
  if (!el) return { found: false };
  return { found: true, value: el.tagName === 'SELECT' ? ((el.options[el.selectedIndex] || {}).text || '') : (el.value || '') };
}

/**
 * In-page fill: find the text/textarea input matching arg.rx (by label, name or
 * id), or the element arg.css; with arg.dryRun tag it and return { found }, else set arg.value and return
 * { found, label, id, name }. Self-contained so it can be passed to evaluate.
 */
function fillEval(arg) {
  const re = new RegExp(arg.rx || '(?!)', 'i');
  const labelFor = (el) => {
    if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return l.innerText; }
    const w = el.closest('label'); if (w) return w.innerText;
    return (el.getAttribute('aria-label') || el.name || el.placeholder || '');
  };
  const setVal = (el, v) => {
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const el = arg.css ? document.querySelector(arg.css)
    : Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]):not([type="file"]), textarea'))
      .find(e => re.test(labelFor(e)) || re.test(e.name || '') || re.test(e.id || ''));
  if (!el) return { found: false };
  if (arg.dryRun) { el.setAttribute('data-autojob-tw', '1'); return { found: true }; }
  // A Telerik RadInput ignores synthetic events: the caller types into it with real key events.
  const widget = !!el.id && (el.classList.contains('riTextBox') || /_dateInput$/.test(el.id));
  if (!widget) setVal(el, arg.value);
  return { found: true, label: labelFor(el).replace(/\s+/g, ' ').trim().slice(0, 50), id: el.id || '', name: el.name || '', ...(widget ? { widget: true } : {}) };
}

/**
 * In-page collect pass for fillKnown: every visible (or honeypot) text/select/
 * checkbox field and radio group, tagged with data-autojob-fk=<idx>. Returns a
 * list the node side classifies and decides. Self-contained for page.evaluate.
 */
function fillKnownCollect() {
  const C = s => (s || '').replace(/\s+/g, ' ').trim();
  const vis = el => el.offsetParent !== null || el.getClientRects().length;
  const labelFor = el => { if (el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) return C(l.innerText); } const w = el.closest('label'); if (w) return C(w.innerText); return C(el.getAttribute('aria-label') || el.name || el.placeholder || ''); };
  const questionFor = el => {
    const f = el.closest('fieldset'); const lg = f && f.querySelector('legend'); if (lg && C(lg.innerText)) return C(lg.innerText);
    const g = el.closest('[role=radiogroup],[role=group]'); if (g) { const al = g.getAttribute('aria-label'); if (al) return C(al); const lb = (g.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean); if (lb.length) return C(lb.map(id => (document.getElementById(id) || {}).innerText || '').join(' ')); }
    return '';
  };
  const ctxOf = el => { let a = el.parentElement, d = 0; while (a && d < 5) { const t = C(a.innerText); if (t && t.length <= 300) return t; a = a.parentElement; d++; } return ''; };
  const boxOk = e => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.left > -999 && r.top > -9999; };
  const labelEl = el => { if (el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) return l; } return el.closest('label'); };
  // A control hidden by style (opacity 0, a 1px box, aria-hidden) that has a visible label of its own is a
  // custom checkbox or radio, not a honeypot; so is a control with a visible dropdown button beside it.
  const hasVisibleLabel = el => { const l = labelEl(el); return !!l && !!C(l.innerText) && vis(l) && boxOk(l) && getComputedStyle(l).visibility !== 'hidden'; };
  const dropdownBeside = el => { let a = el.parentElement, d = 0; while (a && d < 2) { if (Array.from(a.querySelectorAll('button[aria-haspopup], [role=combobox]')).some(b => vis(b) && boxOk(b))) return true; a = a.parentElement; d++; } return false; };
  const namedTrap = el => /honeypot|bee ?catcher|leave[^.]*blank/i.test((el.name || '') + ' ' + (el.id || ''));
  const honeypotSign = el => {
    const r = el.getBoundingClientRect();
    if (namedTrap(el) || r.left < -999 || r.top < -9999) return true;
    let hidden = r.width <= 1 || r.height <= 1 || el.getAttribute('aria-hidden') === 'true' || !!el.closest('[aria-hidden="true"]');
    try { const st = getComputedStyle(el); if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) hidden = true; } catch {}
    return hidden && !hasVisibleLabel(el);
  };
  document.querySelectorAll('[data-autojob-fk]').forEach(e => e.removeAttribute('data-autojob-fk'));
  const fields = []; let i = 0;
  document.querySelectorAll('input, textarea, select').forEach(el => {
    const type = (el.type || el.tagName).toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image', 'file', 'password', 'radio', 'checkbox'].includes(type)) return;
    const hp = honeypotSign(el); if (!vis(el) && !hp) return;
    // The hidden field behind a Workday button dropdown: the button is the control.
    if (hp && !namedTrap(el) && !hasVisibleLabel(el) && dropdownBeside(el)) return;
    const options = el.tagName === 'SELECT' ? Array.from(el.options).map(o => ({ label: C(o.text), value: o.value })) : null;
    el.setAttribute('data-autojob-fk', String(i));
    fields.push({ idx: i, control: el.tagName === 'SELECT' ? 'select' : 'text', label: labelFor(el), name: el.name || '', id: el.id || '', context: ctxOf(el), type, options, value: el.value || '', honeypot: hp }); i++;
  });
  document.querySelectorAll('input[type=checkbox], [role=checkbox]').forEach(el => {
    const hp = honeypotSign(el); if (!vis(el) && !hp) return;
    el.setAttribute('data-autojob-fk', String(i));
    fields.push({ idx: i, control: 'checkbox', label: labelFor(el), name: el.name || '', id: el.id || '', context: ctxOf(el), type: 'checkbox', options: null, checked: !!el.checked, honeypot: hp }); i++;
  });
  document.querySelectorAll('button[aria-haspopup="listbox"], button[aria-label$="Select One"], button[aria-label$="Select One Required"]').forEach(el => {
    if (!vis(el) || !boxOk(el)) return;
    const aria = C(el.getAttribute('aria-label')).replace(/\s*Select One(?: Required)?$/i, '');
    el.setAttribute('data-autojob-fk', String(i));
    fields.push({ idx: i, control: 'dropdown', label: aria || C(el.innerText), name: '', id: el.id || '', context: '', type: 'dropdown', options: null, value: C(el.innerText), honeypot: false }); i++;
  });
  const groups = {};
  document.querySelectorAll('input[type=radio]').forEach(el => { const n = el.name || ('__id_' + (el.id || Math.random())); (groups[n] = groups[n] || []).push(el); });
  for (const [name, radios] of Object.entries(groups)) {
    if (!radios.some(vis)) continue;
    const first = radios[0];
    radios.forEach(r => r.setAttribute('data-autojob-fk', String(i)));
    fields.push({ idx: i, control: 'radio', label: questionFor(first) || labelFor(first), name, id: first.id || '', context: ctxOf(first), type: 'radio', options: radios.map(r => ({ label: labelFor(r), value: r.value })), honeypot: false }); i++;
  }
  return fields;
}

/**
 * In-page apply pass for fillKnown. `list` is [{ idx, kind, value?, optionText? }].
 * Sets text, picks a select option or a radio, or toggles a checkbox — once, no
 * retries, no navigation, never overwriting a non-empty text value that differs.
 */
function fillKnownApply(list) {
  const norm = s => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const wordIn = (t, w) => !!w && new RegExp('(?:^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])').test(t);
  const digits = s => { const x = String(s || '').replace(/\D/g, ''); return x.length === 11 && x[0] === '1' ? x.slice(1) : x; };
  const out = [];
  for (const d of list) {
    const els = Array.from(document.querySelectorAll('[data-autojob-fk="' + d.idx + '"]'));
    if (!els.length) { out.push({ idx: d.idx, done: false, reason: 'element gone' }); continue; }
    const el = els[0];
    const setVal = (e, v) => { const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
    if (d.kind === 'uncheck') { if (el.checked) el.click(); out.push({ idx: d.idx, done: true }); continue; }
    if (d.kind === 'check') { if (!el.checked) el.click(); out.push({ idx: d.idx, done: true }); continue; }
    if (d.kind === 'select' && el.tagName === 'SELECT') {
      const opt = Array.from(el.options).find(o => norm(o.text) === norm(d.optionText)) || Array.from(el.options).find(o => wordIn(norm(o.text), norm(d.optionText)));
      if (!opt) { out.push({ idx: d.idx, done: false, reason: 'no option' }); continue; }
      el.value = opt.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      out.push({ idx: d.idx, done: true }); continue;
    }
    if (d.kind === 'radio') {
      const labelOf = r => { if (r.id) { const l = document.querySelector('label[for="' + CSS.escape(r.id) + '"]'); if (l) return l.innerText; } const w = r.closest('label'); if (w) return w.innerText; return r.getAttribute('aria-label') || r.value || ''; };
      const pick = els.find(r => norm(labelOf(r)) === norm(d.optionText)) || els.find(r => wordIn(norm(labelOf(r)), norm(d.optionText))) || els.find(r => norm(r.value) === norm(d.optionText));
      if (!pick) { out.push({ idx: d.idx, done: false, reason: 'no radio option' }); continue; }
      pick.scrollIntoView({ block: 'center' }); pick.click(); out.push({ idx: d.idx, done: true }); continue;
    }
    if (d.kind === 'text') {
      // The same phone number in another format is the same value.
      if (d.phone && digits(el.value) && digits(el.value) === digits(d.value)) { out.push({ idx: d.idx, done: true }); continue; }
      if (el.value && norm(el.value) !== norm(d.value)) { out.push({ idx: d.idx, done: false, reason: 'prefilled value differs from the profile' }); continue; }
      if (norm(el.value) !== norm(d.value)) setVal(el, d.value);
      out.push({ idx: d.idx, done: true }); continue;
    }
    out.push({ idx: d.idx, done: false, reason: 'unhandled' });
  }
  return out;
}

/**
 * In-page locate for fillPlan: find a field by exact id, then exact name, then a
 * unique case-insensitive <label> text. Tags it (data-autojob-tw for the tripwire
 * read, data-autojob-fp for the apply) and returns its control kind. Self-contained.
 */
function fillPlanLocate(sel) {
  const norm = s => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  let el = null, ambiguous = false;
  if (sel.id) el = document.getElementById(sel.id);
  if (!el && sel.name) { const bn = Array.from(document.getElementsByName(sel.name)).filter(e => ['input', 'select', 'textarea'].includes(e.tagName.toLowerCase())); if (bn.length) el = bn[0]; }
  if (!el && sel.label) {
    const want = norm(sel.label); const hits = [];
    for (const l of Array.from(document.querySelectorAll('label'))) {
      if (norm(l.innerText) !== want) continue;
      let t = null; if (l.htmlFor) t = document.getElementById(l.htmlFor); if (!t) t = l.querySelector('input,select,textarea');
      if (t && !hits.includes(t)) hits.push(t);
    }
    if (hits.length === 1) el = hits[0]; else if (hits.length > 1) ambiguous = true;
  }
  if (!el) return { found: false, ambiguous };
  el.setAttribute('data-autojob-tw', '1'); el.setAttribute('data-autojob-fp', '1');
  const tag = el.tagName.toLowerCase(); const type = (el.type || '').toLowerCase();
  let control = 'other';
  if (tag === 'select') control = 'select';
  else if (tag === 'textarea') control = 'text';
  else if (tag === 'input') control = type === 'radio' ? 'radio' : type === 'checkbox' ? 'checkbox'
    : ['text', 'email', 'tel', 'url', 'search', 'number', 'date', 'password', 'month', 'week', 'time', ''].includes(type) ? 'text' : 'other';
  return { found: true, ambiguous: false, control, tag, type };
}

/** In-page apply for fillPlan: set the tagged field's value exactly once. Self-contained. */
function fillPlanApply(arg) {
  const norm = s => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const wordIn = (t, w) => !!w && new RegExp('(?:^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])').test(t);
  const el = document.querySelector('[data-autojob-fp="1"]');
  if (!el) return { error: 'the field was lost before filling' };
  el.removeAttribute('data-autojob-fp');
  const setVal = (e, v) => { const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
  const v = arg.value;
  if (arg.control === 'checkbox') { const want = v === true || /^(true|yes|on|1|checked)$/i.test(String(v)); const before = !!el.checked; if (!!el.checked !== want) el.click(); return { changed: before !== !!el.checked }; }
  if (arg.control === 'select') { const opt = Array.from(el.options).find(o => norm(o.text) === norm(v)) || Array.from(el.options).find(o => norm(o.value) === norm(v) || wordIn(norm(o.text), norm(v))); if (!opt) return { error: `option "${v}" is not in the select` }; const before = el.value; el.value = opt.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return { changed: before !== el.value }; }
  if (arg.control === 'radio') {
    const radios = Array.from(document.querySelectorAll('input[type=radio]')).filter(r => r.name === el.name);
    const labelOf = r => { if (r.id) { const l = document.querySelector('label[for="' + CSS.escape(r.id) + '"]'); if (l) return l.innerText; } const w = r.closest('label'); if (w) return w.innerText; return r.getAttribute('aria-label') || r.value || ''; };
    const pick = radios.find(r => norm(labelOf(r)) === norm(v)) || radios.find(r => wordIn(norm(labelOf(r)), norm(v)) || norm(r.value) === norm(v));
    if (!pick) return { error: `radio option "${v}" not found` };
    const before = pick.checked; pick.click(); return { changed: !before };
  }
  if (arg.control !== 'text') return { error: 'unsupported control; use comboPickReal' };
  const before = el.value; if (norm(before) === norm(String(v))) return { changed: false };
  if (el.id && (el.classList.contains('riTextBox') || /_dateInput$/.test(el.id))) return { widget: true, id: el.id };
  setVal(el, String(v)); return { changed: true };
}

/** Turn a YYYY-MM-DD value into the requested format (YYYY/MM/DD tokens); other values pass through. */
function applyDateFormat(value, fmt) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!m || !fmt) return String(value);
  return fmt.replace(/YYYY/g, m[1]).replace(/MM/g, m[2]).replace(/DD/g, m[3]);
}

const SUBMIT_SUCCESS_TEXT = /thank you for applying|application (?:has been |was )?(?:submitted|received|sent|complete)|successfully (?:submitted|applied)|your application (?:has been|was) (?:submitted|received)|we(?:'ve| have) received your application/i;
/** True when the page text or URL looks like a successful submission (generic + the board's own signals). */
function looksSubmittedNow(board, url, text) {
  if (SUBMIT_SUCCESS_TEXT.test(text || '')) return true;
  if (board && board.successText && board.successText.test(text || '')) return true;
  if (board && board.successUrl && board.successUrl.test(url || '')) return true;
  return false;
}
/** host without the port, last two labels (indeed.com for smartapply.indeed.com). */
function baseDomain(host) { const h = String(host || '').split(':')[0]; const p = h.split('.'); return p.length >= 2 ? p.slice(-2).join('.') : h; }
function hostOfUrl(url) { try { return new URL(url).host.toLowerCase(); } catch { return ''; } }

/** The page's (or frame's) first h1/h2 heading text, normalised, or ''. */
function headingOf(t) {
  return t.evaluate(() => ((document.querySelector('h1, h2') || {}).innerText || '').replace(/\s+/g, ' ').trim()).catch(() => '');
}

async function scan(target) {
  const r = await target.evaluate(() => {
    const vis = el => el.offsetParent !== null || el.getClientRects().length;
    const labelFor = (el) => {
      if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return l.innerText.trim(); }
      const w = el.closest('label'); if (w) return w.innerText.trim();
      const fs = el.closest('fieldset'); const lg = fs && fs.querySelector('legend'); if (lg) return lg.innerText.trim();
      return (el.getAttribute('aria-label')||'').trim();
    };
    const fields = [];
    document.querySelectorAll('input, select, textarea').forEach(el => {
      const type = (el.type||el.tagName).toLowerCase();
      if (type==='hidden' || el.name==='g-recaptcha-response' || el.name==='h-captcha-response') return;
      if (!vis(el) && type !== 'file') return;
      // A password's value never leaves the page; other values are redacted and cut node-side.
      const masked = type === 'password' && !!el.value;
      fields.push({ type, name:el.name||'', id:el.id||'', label:labelFor(el).slice(0,80), value: type === 'password' ? '' : (el.value||'').slice(0,200), ...(masked ? { masked:true } : {}), checked:el.checked??null, required:el.required??false });
    });
    const buttons = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]'))
      .filter(vis).map(b => (b.innerText||b.value||'').replace(/\s+/g,' ').trim()).filter(Boolean);
    // validation errors
    const errors = Array.from(document.querySelectorAll('[role="alert"], .error, [class*="error" i], [aria-invalid="true"], [aria-live]'))
      .filter(vis).map(e => (e.innerText||'').replace(/\s+/g,' ').trim()).filter(t => t && t.length < 160);
    const heading = (document.querySelector('h1, h2')||{}).innerText || '';
    return { heading: heading.replace(/\s+/g,' ').trim(), fields, buttons, errors: [...new Set(errors)].slice(0,6) };
  });
  r.fields = Redact.redactFields(r.fields, secrets()).map(f => ({ ...f, value: String(f.value || '').slice(0, 60) }));
  return r;
}

main().catch(e => { out({ ok:false, error:e.message.split('\n')[0] }); process.exit(1); });
