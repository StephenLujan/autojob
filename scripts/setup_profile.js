/**
 * setup_profile.js — fill in the active applicant's profile.js one answer at a time
 * (applicant-setup.md A.4 and A.5). Edits keep the file's comments and layout
 * (lib/profilewriter.js), and every change is checked with the same validators as
 * `applicant.js show`: a change that adds a problem is refused and nothing is written.
 *
 *   node scripts/setup_profile.js next                   the next question still open (value 'TODO', null or empty)
 *   node scripts/setup_profile.js set <path> <value>     write one value; <value> is JSON or plain text
 *                                                        (an object is merged into an existing object key by key)
 *   node scripts/setup_profile.js skip <path>            don't ask this again (setup-state.json); it stays as it is
 *   node scripts/setup_profile.js add-job '<json>'       add a workHistory job, kept most recent first:
 *        '{"title":"...","employer":"...","location":"City, ST","start":"2020-07","end":"present"}'
 *   node scripts/setup_profile.js skill-years "<skill>" <i,j,...> [--write]
 *        years of paid experience from those workHistory jobs (0 = most recent), with the arithmetic
 *        to show the applicant; --write saves it in skills.paid (years and lastUsed)
 *   node scripts/setup_profile.js add-other-skill "<name>" ["<note>"]   a non-paid skill (skills.other)
 *   node scripts/setup_profile.js set-private <key> <value>             write private.js, e.g. eeoAnswers.gender;
 *                                                                       prints only the key, never the value
 *
 * Paths are dotted (commute.maxMinutes). Everything after answers.other. is one key, so
 * a recurring question is: set "answers.other.Have you worked for this company before?" No
 * Add --applicant <id> to target a non-active applicant.
 */
const fs = require('fs');
const path = require('path');
const { getContext } = require('./lib/context');
const A = require('./lib/applicant');
const W = require('./lib/profilewriter');
const Q = require('./lib/setup-questions');
const SkillYears = require('./lib/skillyears');
const Boards = require('./lib/boards');
const { out } = require('./lib/out');

function fail(error, code = 1) {
  out({ ok: false, error });
  process.exit(code);
}

/** Problems the validators find in a profile object (the same checks as applicant.js show). */
function problemsOf(profile) {
  const list = [
    ...A.validateSkills(profile), ...A.validateWorkAuth(profile), ...A.validateLanguages(profile),
    ...A.validateDailyPageBudget(profile), ...A.validateCommute(profile), ...A.validateFilterOptions(profile),
  ];
  try { list.push(...A.validateEmployers(profile, A.loadEmployerCatalogue())); } catch {}
  const boards = (profile.search || {}).boards;
  if (Array.isArray(boards)) {
    const known = Boards.ids();
    const unknown = boards.filter(b => !known.includes(b));
    if (unknown.length) list.push(`search.boards has unknown board(s): ${unknown.join(', ')}. Available: ${Boards.browserBoards().map(b => b.id).join(', ')}`);
  }
  return list;
}

const isEmpty = v => v === null || v === undefined || (typeof v === 'string' && (!v.trim() || /\bTODO\b/.test(v))) ||
  (Array.isArray(v) && !v.length) || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);

/** JSON or plain text, shaped by the question's format (or the current value's type). */
function parseValue(raw, current, q) {
  let v;
  try { v = JSON.parse(raw); } catch { v = raw; }
  const format = q ? q.format : (typeof current === 'string' ? 'text' : null);
  if (format === 'text' && v !== null && typeof v !== 'string') v = raw;     // ZIP '21202' stays text
  if (format === 'yes/no' && typeof v === 'string') {
    if (/^(yes|y)$/i.test(v.trim())) v = true;
    else if (/^(no|n)$/i.test(v.trim())) v = false;
  }
  if (q && q.values && typeof v === 'string') v = q.values.find(x => x.toLowerCase() === v.trim().toLowerCase()) || v;
  return v;
}

function questionError(q, v) {
  if (!q) return null;
  if (q.values && v !== null && !q.values.includes(v)) return `${q.path} must be one of: ${q.values.join(', ')}`;
  return q.validate ? q.validate(v) : null;
}

function writeAtomic(file, text, mode) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}

function loadState(paths) {
  try { const s = JSON.parse(fs.readFileSync(paths.setupState, 'utf8')); return { skipped: s.skipped || [], answered: s.answered || [] }; }
  catch { return { skipped: [], answered: [] }; }
}
function saveState(paths, state) {
  writeAtomic(paths.setupState, JSON.stringify(state, null, 2) + '\n');
}
function markIn(paths, list, p) {
  const s = loadState(paths);
  if (!s[list].includes(p)) s[list].push(p);
  saveState(paths, s);
}

/** The first open question, and how many are open. */
function nextQuestion(profile, state) {
  const open = Q.QUESTIONS.filter(q => !state.skipped.includes(q.path) && !state.answered.includes(q.path) && isEmpty(W.getIn(profile, q.path)));
  return { q: open[0] || null, remaining: open.length };
}
function describeNext(profile, state) {
  const { q, remaining } = nextQuestion(profile, state);
  if (!q) return { next: null, message: 'Every setup question is answered or skipped. Run node scripts/applicant.js show.' };
  return { next: { path: q.path, ask: q.ask, format: q.format, ...(q.values ? { values: q.values } : {}),
    current: W.getIn(profile, q.path) ?? null, how: q.how || `node scripts/setup_profile.js set ${q.path} <value>  (or skip ${q.path})` }, remaining };
}

/**
 * Apply edit(source) -> new source to profile.js: evaluate, validate, then write.
 * Returns the new profile object. Refuses (exit 1) a change that adds a problem.
 */
function editProfile(ctx, edit) {
  const file = ctx.paths.profile;
  const before = fs.readFileSync(file, 'utf8');
  const oldProfile = W.evaluate(before, file);
  let text;
  try { text = edit(before, oldProfile); } catch (e) { fail(e.message); }
  let profile;
  try { profile = W.evaluate(text, file); } catch (e) { fail(`The edited profile.js would not load (${e.message}); nothing was written.`); }
  const had = new Set(problemsOf(oldProfile));
  const added = problemsOf(profile).filter(p => !had.has(p));
  if (added.length) { out({ ok: false, error: 'Refused: this change adds a problem; nothing was written.', problems: added }); process.exit(1); }
  writeAtomic(file, text, fs.statSync(file).mode & 0o777);
  return profile;
}

function main() {
  const ctx = getContext();
  const argv = [...ctx.argv];
  const cmd = argv.shift();
  const readProfile = () => W.evaluate(fs.readFileSync(ctx.paths.profile, 'utf8'), ctx.paths.profile);

  switch (cmd) {
    case 'next': {
      out({ ok: true, applicant: ctx.id, ...describeNext(readProfile(), loadState(ctx.paths)) });
      return;
    }

    case 'set': {
      const [p, raw] = argv;
      if (!p || raw === undefined) fail('usage: setup_profile.js set <path> <value>');
      const q = Q.byPath(p);
      const value = parseValue(raw, W.getIn(readProfile(), p), q);
      const err = questionError(q, value);
      if (err) fail(err);
      const profile = editProfile(ctx, src => W.setPath(src, p, value));
      markIn(ctx.paths, 'answered', p);
      out({ ok: true, path: p, value: W.getIn(profile, p), ...describeNext(profile, loadState(ctx.paths)) });
      return;
    }

    case 'skip': {
      const [p] = argv;
      if (!p) fail('usage: setup_profile.js skip <path>');
      markIn(ctx.paths, 'skipped', p);
      out({ ok: true, skipped: p, ...describeNext(readProfile(), loadState(ctx.paths)) });
      return;
    }

    case 'add-job': {
      let job;
      try { job = JSON.parse(argv[0] || ''); } catch { fail(`usage: setup_profile.js add-job '{"title":"...","employer":"...","start":"YYYY-MM","end":"YYYY-MM or present"}'`); }
      if (!job || typeof job !== 'object' || Array.isArray(job)) fail('add-job takes one JSON object');
      const missing = ['title', 'employer', 'start', 'end'].filter(k => typeof job[k] !== 'string' || !job[k].trim());
      if (missing.length) fail(`add-job needs: ${missing.join(', ')}`);
      const today = new Date();
      let start;
      try { start = SkillYears.parseDate(job.start, 'start', today).index; SkillYears.parseDate(job.end, 'end', today); } catch (e) { fail(e.message); }
      const entry = { title: job.title, employer: job.employer, ...(job.location ? { location: job.location } : {}), start: job.start, end: job.end,
        ...Object.fromEntries(Object.entries(job).filter(([k]) => !['title', 'employer', 'location', 'start', 'end'].includes(k))) };
      const startOf = j => { try { return SkillYears.parseDate(j.start, 'start', today).index; } catch { return Infinity; } };
      const profile = editProfile(ctx, (src, old) => {
        const list = Array.isArray(old.workHistory) ? [...old.workHistory] : [];
        let at = list.findIndex(j => startOf(j) < start);
        if (at === -1) at = list.length;
        list.splice(at, 0, entry);
        return W.setPath(src, 'workHistory', list);
      });
      markIn(ctx.paths, 'answered', 'workHistory');
      out({ ok: true, added: entry,
        workHistory: profile.workHistory.map((j, i) => `${i}: ${j.title} @ ${j.employer} (${j.start} to ${j.end})`) });
      return;
    }

    case 'skill-years': {
      const write = argv.includes('--write');
      const [name, list] = argv.filter(a => a !== '--write');
      if (!name || !list) fail('usage: setup_profile.js skill-years "<skill>" <i,j,...> [--write]');
      const indexes = list.split(',').map(s => Number(s.trim()));
      let r;
      try { r = SkillYears.skillYears(readProfile().workHistory || [], indexes, new Date()); } catch (e) { fail(e.message); }
      if (write) {
        editProfile(ctx, (src, old) => {
          const paid = Array.isArray((old.skills || {}).paid) ? old.skills.paid.map(s => ({ ...s })) : [];
          const i = paid.findIndex(s => String(s.name || '').toLowerCase() === name.toLowerCase());
          if (i === -1) paid.push({ name, years: r.years, lastUsed: r.lastUsed });
          else paid[i] = { ...paid[i], years: r.years, lastUsed: r.lastUsed };
          return W.setPath(src, 'skills.paid', paid);
        });
        markIn(ctx.paths, 'answered', 'skills.paid');
      }
      out({ ok: true, skill: name, years: r.years, lastUsed: r.lastUsed, months: r.months, text: `${name}: ${r.text}`,
        written: write, tell: 'Show the applicant this arithmetic in the interview.' });
      return;
    }

    case 'add-other-skill': {
      const [name, note] = argv;
      if (!name) fail('usage: setup_profile.js add-other-skill "<name>" ["<note>"]');
      editProfile(ctx, (src, old) => {
        const other = Array.isArray((old.skills || {}).other) ? old.skills.other.map(s => ({ ...s })) : [];
        const entry = { name, ...(note ? { note } : {}) };
        const i = other.findIndex(s => String(s.name || '').toLowerCase() === name.toLowerCase());
        if (i === -1) other.push(entry); else other[i] = { ...other[i], ...entry };
        return W.setPath(src, 'skills.other', other);
      });
      out({ ok: true, added: { name, ...(note ? { note } : {}) }, to: 'skills.other' });
      return;
    }

    case 'set-private': {
      const [key, raw] = argv;
      if (!key || raw === undefined) fail('usage: setup_profile.js set-private <key> <value>');
      const file = ctx.paths.private;
      if (!fs.existsSync(file)) fail(`${path.relative(A.ROOT, file)} is missing. It is created by node scripts/applicant.js new.`);
      let value;
      try { value = JSON.parse(raw); } catch { value = raw; }
      if (typeof value === 'number') value = raw; // digits stay text (e.g. ssnLast4 '0123')
      let text;
      try { text = W.setPath(fs.readFileSync(file, 'utf8'), key, value); W.evaluate(text, file); }
      catch { fail(`Could not write ${key} into private.js (the file did not parse after the edit); nothing was written.`); }
      writeAtomic(file, text, 0o600);
      out({ ok: true, set: key, file: 'private.js' }); // never the value
      return;
    }

    default:
      fail(`unknown command "${cmd || ''}". Commands: next | set <path> <value> | skip <path> | add-job '<json>' | skill-years "<skill>" <i,j> [--write] | add-other-skill "<name>" ["<note>"] | set-private <key> <value>`);
  }
}

if (require.main === module) main();
module.exports = { parseValue, problemsOf, isEmpty, nextQuestion };
