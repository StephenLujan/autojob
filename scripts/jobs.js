/**
 * jobs.js — view and update the active applicant's job tracker.
 * The ONLY supported way to change a job's status (keeps jobs.json,
 * apply_log.json and the shortlist file in sync). Don't hand-edit jobs.json.
 *
 *   node scripts/jobs.js next                         what to work on now: unconfirmed submits, then pending follow-ups,
 *                                                     then in-progress, then shortlisted
 *   node scripts/jobs.js list [--status s1,s2] [--board id] [--reachable] [--followups] [--limit N | --all]
 *                                                     first 25 matching jobs unless --limit N or --all
 *   node scripts/jobs.js stats
 *   node scripts/jobs.js status                     plain sentences: the shortlist, what's next, paused boards
 *   node scripts/jobs.js show <jobId>
 *   node scripts/jobs.js shortlist <jobId> [<jobId> ...]   mark shortlisted, ranked in the order given
 *   node scripts/jobs.js shortlist-file [--date YYYY-MM-DD] [--summary "<one line>"] [--replace]
 *                                                     write jobs/shortlist-<date>.md from the tracker (lib/shortlistfile.js);
 *                                                     refuses to overwrite an existing file without --replace
 *   node scripts/jobs.js set <jobId> <status> [--note "..."] [--ats-type T] [--ats-url U] [--req-id R] [--method M]
 *   node scripts/jobs.js annotate <jobId> [--workplace remote|hybrid|onsite] [--employment permanent|contract|...]
 *        [--clearance none|must-obtain|active-required] [--degree not-required|preferred|or-equivalent|required]
 *        [--match 78] [--fit "one line"] [--board-ref <id>] [--ats-type T] [--ats-url U] [--req-id R]
 *        [--site-confirmed yes]
 *                                                      record facts verified from the posting body
 *   node scripts/jobs.js followup <jobId> <followUpId> done|not-needed|not-possible [--note "..."]
 *   node scripts/jobs.js text <jobId> [--file <path>]   save the posting text (from the file, or stdin) for screening
 *   node scripts/jobs.js review <jobId> [--followup <id>] [--history]  show the applicant what pw.js filled (verbatim): the latest
 *                                                       value per field; --history lists every attempt
 *   node scripts/jobs.js approve <jobId> [--followup <id>] --note "..."  record the applicant's OK for pw.js submit
 *
 * --ats-url sets ats.type from the URL (scripts/lib/ats.js; a conflicting --ats-type is an
 * error) and the output names the one doc to read (`read`). An unfamiliar site also gets a
 * `check`: confirm it with the applicant, then annotate --site-confirmed yes.
 *
 * Job ids look like "<board>:<id on that board>", e.g. indeed:adc47613790761af.
 * Statuses: new, shortlisted, applying:reached-ats, applying:form-filled,
 *           submitted-unconfirmed (set just before clicking Submit), applied,
 *           skipped, failed-abandoned, expired
 * `set` refuses moves out of applied, into submitted-unconfirmed from anything
 * but applying:form-filled, and out of submitted-unconfirmed to anything but
 * applied, applying:form-filled or failed-abandoned (lib/jobstore.js TRANSITIONS).
 * Add --applicant <id> to any command to target a non-active applicant.
 */
const fs = require('fs');
const path = require('path');
const { getContext } = require('./lib/context');
const S = require('./lib/jobstore');
const { localDate } = require('./lib/applicant');
const PostingText = require('./lib/postingtext');
const Answerlog = require('./lib/answerlog');
const Stops = require('./lib/stops');
const Locks = require('./lib/locks');
const Ats = require('./lib/ats');
const Guards = require('./lib/guards');
const Boards = require('./lib/boards');
const ShortlistFile = require('./lib/shortlistfile');

let ctx; // set in main(), so requiring this file for tests has no side effects
const { out } = require('./lib/out');

function takeOpt(argv, name) {
  const i = argv.indexOf(name);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
}

function commuteBadge(j) {
  const c = j.commute;
  if (!c) return 'commute:unchecked';
  if (c.reachable === false && c.needsAddress) return 'no street address'; // Strict_Rejection
  if (c.reachable === true) {
    const flag = c.precision === 'street' ? '' : c.precision === 'city-centroid' ? '(city!)' : '(zip!)';
    return `${c.minutes}min${c.transfers ? `/${c.transfers}t` : ''}${flag}${c.basis && /not confirmed/.test(c.basis) ? '(?)' : ''}`;
  }
  if (c.reachable === false) return `X ${c.reason || 'unreachable'}`;
  return `? ${c.reason || 'error'}`; // Provisional_Record and any other error
}
function commuteStats(uniq) {
  const c = { reachableStreet: 0, reachableCityOnly: 0, reachableZipOnly: 0, unreachable: 0, unchecked: 0, error: 0, noStreetAddress: 0 };
  for (const j of uniq) {
    if (!j.commute) c.unchecked++;
    else if (j.commute.reachable === false && j.commute.needsAddress) c.noStreetAddress++;
    else if (j.commute.reachable === true) {
      j.commute.precision === 'street' ? c.reachableStreet++ : j.commute.precision === 'city-centroid' ? c.reachableCityOnly++ : c.reachableZipOnly++;
    }
    else if (j.commute.reachable === false) c.unreachable++;
    else c.error++;
  }
  return c;
}
function brief(j) {
  const verified = Object.fromEntries(Object.keys(S.ANNOTATIONS).filter(k => j[k] != null).map(k => [k, j[k]]));
  return {
    jobId: j.jobId, board: j.board, status: S.statusOf(j), title: j.title, company: j.company,
    location: j.resolvedAddress || j.location, pay: j.salary || undefined,
    commute: commuteBadge(j), url: j.url,
    ...(Object.keys(verified).length ? { verified } : {}),
    ...(j.ats ? { ats: j.ats } : {}),
    ...(j.statusNote ? { note: j.statusNote } : {}),
    ...(j.followUps && j.followUps.length ? { followUps: j.followUps } : {}),
  };
}

const MUTATING = new Set(['shortlist', 'set', 'annotate', 'followup', 'text', 'approve']);
/** The review screenshot path for a job (or a follow-up). */
function reviewShotPath(paths, jobId, followUp) {
  const name = `${followUp ? followUp + '-' : 'review-'}${PostingText.safeJobId(jobId)}.png`;
  return path.join(paths.screenshots, name);
}
/** One line describing the submit policy, shown after the review. */
function submitPolicyLine(profile) {
  const p = ((profile || {}).policies || {}).submit || 'approve-each';
  return p === 'autonomous'
    ? 'Submit policy: autonomous — the agent may submit once every field is sourced (but consents, identity, references and essays still need your OK).'
    : 'Submit policy: approve-each — you must OK this before Submit. Reply with your decision, then the agent runs jobs.js approve.';
}
const LIST_DEFAULT_LIMIT = 25; // an unfiltered list of hundreds of jobs floods the agent's context

/** The one steering file for a job's application form: its ATS doc, else its board doc. */
function formDoc(job, read) {
  return read || (job.ats && (Ats.docFor(job.ats.type) || (job.ats.url && Ats.forUrl(job.ats.url).doc))) || `.kiro/steering/board-${job.board}.md`;
}

/** The `jobs.js next` hint for a shortlisted or half-done job (the STEP 1 branches of job-application.md). */
function resumeHint(job) {
  const id = job.jobId;
  const status = S.statusOf(job);
  if (status === 'applying:reached-ats') {
    return `A previous session reached the application form. Read ${formDoc(job)} (only that file), open ats.url (or the job url), ` +
      'sign in if asked, and continue filling (STEP 3 of job-application.md). Do not restart from search.';
  }
  if (status === 'applying:form-filled') {
    return 'A previous session filled the whole form. Open it and check every page is still filled. Then STEP 4: ' + nextHint(job, status);
  }
  return `New application (STEP 2 of job-application.md). Read .kiro/steering/board-${job.board}.md, then node scripts/pw.js goto "${job.url || '<job url>'}" and read the posting.`;
}

const localTime = iso => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'an unknown time'
    : `${localDate(d)} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};
const unconfirmedHint = j =>
  `Submit was clicked at ${localTime(j.statusDate)} but success wasn't confirmed. Do NOT click Submit again. ` +
  'Check the open page, or ask the applicant whether a confirmation page or email arrived. ' +
  `Confirmed: node scripts/jobs.js set ${j.jobId} applied --method "<how it was sent>". ` +
  `Not sent (the applicant confirms): node scripts/jobs.js set ${j.jobId} applying:form-filled --note "<what the applicant said>".`;

/**
 * What to work on now, in `jobs.js next` order: an unconfirmed Submit, then a pending
 * follow-up, then a job mid-application, then the best shortlisted job.
 * -> { kind: 'unconfirmed'|'followup'|'applying'|'shortlisted'|null, job, followUp?, counts }
 */
function pickNext(jobs) {
  const uniq = S.uniqueJobs(jobs);
  const follow = S.pendingFollowUps(jobs);
  const unconfirmed = uniq.filter(j => S.statusOf(j) === 'submitted-unconfirmed');
  const inProgress = uniq.filter(j => S.statusOf(j).startsWith('applying:'));
  const queue = uniq.filter(j => S.statusOf(j) === 'shortlisted')
    .sort((a, b) => (b.shortlistDate || '').localeCompare(a.shortlistDate || '') ||
      (a.shortlistRank ?? 999) - (b.shortlistRank ?? 999));
  const counts = { submittedUnconfirmed: unconfirmed.length, followUps: follow.length, inProgress: inProgress.length, shortlisted: queue.length };
  if (unconfirmed.length) return { kind: 'unconfirmed', job: unconfirmed[0], counts };
  if (follow.length) return { kind: 'followup', job: follow[0].job, followUp: follow[0].followUp, counts };
  if (inProgress.length) return { kind: 'applying', job: inProgress[0], counts };
  if (queue.length) return { kind: 'shortlisted', job: queue[0], counts };
  return { kind: null, job: null, counts };
}

/** The `next` hint after `jobs.js set <jobId> <to>` (job is the record after the change). */
function nextHint(job, to, read) {
  const id = job.jobId;
  if (to === 'applying:reached-ats') {
    return `Read ${formDoc(job, read)} (only that file), then fill the form page by page: scan, fillKnown, then fillPlan or single fills, then advance. When every page is filled: node scripts/jobs.js set ${id} applying:form-filled`;
  }
  if (to === 'applying:form-filled') {
    return `node scripts/pw.js screenshot --review ${id}, then node scripts/jobs.js review ${id} (show it word for word), ` +
      `then node scripts/jobs.js approve ${id} --note "<what the applicant said>", then node scripts/pw.js submit ${id} "<Submit button text>"`;
  }
  if (to === 'submitted-unconfirmed') {
    return `Confirm the success page (read or screenshot), then node scripts/jobs.js set ${id} applied --method "<how>". Never click Submit again.`;
  }
  if (to === 'applied') {
    const pending = (job.followUps || []).filter(f => f.state === 'pending');
    if (pending.length) {
      const f = pending[0];
      return `Follow-up now: ${f.label}. Then node scripts/jobs.js followup ${id} ${f.id} done --note "<what you did>".`;
    }
    return 'node scripts/jobs.js next';
  }
  if (S.CLOSED.has(to)) return 'node scripts/jobs.js next';
  return null;
}

const SHORTLIST_NEXT = 'node scripts/jobs.js shortlist-file --summary "<what this run searched>" (job-search.md step 9)';
const VERIFY_AFTER_DAYS = 3;

/**
 * When the job's page was last read: the later of the saved text's fetchedDate and
 * verify_shortlist.js's verifiedDate, else the day the job was found. Never shortlistDate,
 * which every `jobs.js shortlist` resets to today.
 */
function lastReadDate(j) {
  const reads = [j.postingText && j.postingText.fetchedDate, j.verifiedDate].filter(Boolean).sort();
  return reads.pop() || j.foundDate || null;
}

/**
 * `jobs.js shortlist`'s next step. The search's one page visit already saved each job's
 * apply type, so verify_shortlist.js is named only for still-shortlisted jobs whose page
 * can be opened again and was last read more than VERIFY_AFTER_DAYS days ago.
 */
function shortlistNext(jobs, today = localDate()) {
  const old = S.uniqueJobs(jobs).filter(j => S.statusOf(j) === 'shortlisted' && lastReadDate(j) &&
    (Date.parse(today) - Date.parse(lastReadDate(j))) / 86400000 > VERIFY_AFTER_DAYS && Boards.revisitable(j));
  return old.length
    ? `node scripts/verify_shortlist.js ${old.map(j => j.jobId).join(' ')} (page last read more than ${VERIFY_AFTER_DAYS} days ago: re-checks expired listings and the apply type), then ${SHORTLIST_NEXT}`
    : SHORTLIST_NEXT;
}

/**
 * `jobs.js status`: plain sentences for the user, e.g. "Stephen Lujan: 4 jobs on the
 * shortlist; next is Software Engineer at X (MWEJobs). 1 follow-up pending. Indeed is
 * paused until 14:35 (anti-bot check)." guards: a Guards.summary() result.
 */
function statusText({ name, jobs, guards, nameOf = id => id, now } = {}) {
  const uniq = S.uniqueJobs(jobs || []);
  const p = pickNext(jobs || []);
  const where = j => `${j.title} at ${j.company} (${nameOf(j.board)})`;
  const onList = p.counts.shortlisted + p.counts.inProgress + p.counts.submittedUnconfirmed;
  const parts = [];
  const head = onList ? `${name}: ${onList} job${onList === 1 ? '' : 's'} on the shortlist` : `${name}: the shortlist is empty`;
  if (p.kind === 'unconfirmed') parts.push(`${head}; next is confirming the Submit for ${where(p.job)}.`);
  else if (p.kind === 'followup') parts.push(`${head}; next is the ${p.followUp.id} follow-up for ${where(p.job)}.`);
  else if (p.kind === 'applying') parts.push(`${head}; next is ${where(p.job)}, already started (${S.statusOf(p.job)}).`);
  else if (p.kind === 'shortlisted') parts.push(`${head}; next is ${where(p.job)}.`);
  else {
    const fresh = uniq.filter(j => S.statusOf(j) === 'new').length;
    parts.push(`${head}.${fresh ? ` ${fresh} new job${fresh === 1 ? '' : 's'} to review.` : ''}`);
  }
  if (p.counts.followUps) parts.push(`${p.counts.followUps} follow-up${p.counts.followUps === 1 ? '' : 's'} pending.`);
  parts.push(...Guards.summarySentences(guards || {}, { nameOf, now }));
  return parts.join(' ');
}

const boardName = id => { try { return Boards.get(id).name; } catch { return id || 'unknown board'; } };

function main() {
  ctx = getContext();
  const argv = [...ctx.argv];
  const cmd = argv.shift();
  // Commands that write jobs.json hold its lock for the whole run, taken before reading it.
  if (MUTATING.has(cmd)) Locks.exitIfBusy(() => S.holdJobsLock(ctx.paths));
  const jobs = S.loadJobs(ctx.paths);

  switch (cmd) {
    case 'next': {
      const p = pickNext(jobs);
      // First: a Submit that was clicked but never confirmed. Settle it before anything else.
      if (p.kind === 'unconfirmed') {
        const job = p.job;
        out({ ok: true, applicant: ctx.id, next: brief(job), hint: unconfirmedHint(job),
          remaining: { submittedUnconfirmed: p.counts.submittedUnconfirmed, followUps: p.counts.followUps } });
        return;
      }
      if (p.kind === 'followup') {
        const { job, followUp } = p;
        out({
          ok: true, applicant: ctx.id,
          next: brief(job),
          followUp,
          hint: `Already APPLIED (${job.appliedDate || 'date unknown'}). Do NOT apply again. Finish this follow-up first: ${followUp.label}, ` +
            `as the "After applying" section of .kiro/steering/board-${job.board}.md describes. ` +
            `Then: node scripts/jobs.js followup ${job.jobId} ${followUp.id} done --note "<what you did>" (or not-needed / not-possible with a reason), then node scripts/jobs.js next.`,
          remaining: { followUps: p.counts.followUps },
        });
        return;
      }
      const pick = p.job;
      if (!pick) {
        out({ ok: true, applicant: ctx.id, next: null, message: 'Shortlist is empty: nothing to apply to. Build a new shortlist (TASK 1).',
          hint: 'Tell the user the shortlist is empty and offer to build a new one (TASK 1, job-search.md).' });
        return;
      }
      out({
        ok: true, applicant: ctx.id,
        next: brief(pick),
        hint: resumeHint(pick),
        remaining: { inProgress: p.counts.inProgress, shortlisted: p.counts.shortlisted },
      });
      return;
    }

    case 'status': {
      // Plain sentences for the user (no JSON).
      const name = `${ctx.profile.firstName || ''} ${ctx.profile.lastName || ''}`.trim() || ctx.id;
      console.log(statusText({ name, jobs, guards: Guards.summary(ctx.paths, { profile: ctx.profile }), nameOf: boardName }));
      return;
    }

    case 'list': {
      const statusArg = takeOpt(argv, '--status');
      const boardArg = takeOpt(argv, '--board');
      const showAll = argv.includes('--all');
      const limit = showAll ? 0 : Number(takeOpt(argv, '--limit')) || LIST_DEFAULT_LIMIT;
      const reachable = argv.includes('--reachable');
      const followups = argv.includes('--followups');
      let list = S.uniqueJobs(jobs);
      if (statusArg) { const want = new Set(statusArg.split(',')); list = list.filter(j => want.has(S.statusOf(j))); }
      if (boardArg) list = list.filter(j => j.board === boardArg);
      if (reachable) list = list.filter(j => j.commute && j.commute.reachable === true);
      if (followups) list = list.filter(j => (j.followUps || []).some(f => f.state === 'pending'));
      const total = list.length;
      if (limit) list = list.slice(0, limit);
      for (const j of list) {
        const pend = (j.followUps || []).filter(f => f.state === 'pending').map(f => f.id);
        const where = j.workplace ? `[${j.workplace}] ` : '';
        console.log(`${S.statusOf(j).padEnd(22)} ${commuteBadge(j).padEnd(22)} ${where}${j.title} @ ${j.company} | ${j.resolvedAddress || j.location || ''} | ${j.jobId}` +
          `${j.possibleDuplicateOf ? `  (maybe same as ${j.possibleDuplicateOf})` : ''}${pend.length ? `  FOLLOW-UP PENDING: ${pend.join(', ')}` : ''}`);
      }
      console.log(list.length === total ? `\n${total} job(s)` : `\n${list.length} of ${total} job(s) shown (add --limit N or --all)`);
      return;
    }

    case 'stats': {
      const uniq = S.uniqueJobs(jobs);
      const byStatus = {};
      const byBoard = {};
      for (const j of uniq) byStatus[S.statusOf(j)] = (byStatus[S.statusOf(j)] || 0) + 1;
      for (const j of uniq) byBoard[j.board || '?'] = (byBoard[j.board || '?'] || 0) + 1;
      const c = commuteStats(uniq);
      out({ ok: true, applicant: ctx.id, totalRecords: jobs.length, uniqueJobs: uniq.length, byStatus, byBoard, commute: c,
        followUpsPending: S.pendingFollowUps(jobs).length });
      return;
    }

    case 'show': {
      const id = argv[0];
      const j = jobs.find(x => x.jobId === id);
      out(j ? { ok: true, job: j } : { ok: false, error: `no job ${id}` });
      return;
    }

    case 'shortlist': {
      const ids = argv.filter(a => !a.startsWith('--'));
      if (!ids.length) { out({ ok: false, error: 'usage: jobs.js shortlist <jobId> [<jobId> ...]' }); process.exit(1); }
      const today = localDate();
      const done = [], refused = [], possibleDuplicates = [];
      ids.forEach((id, i) => {
        const j = jobs.find(x => x.jobId === id);
        if (!j) { refused.push({ jobId: id, reason: 'not in jobs.json' }); return; }
        const st = S.statusOf(j);
        if (st !== 'new' && st !== 'shortlisted') { refused.push({ jobId: id, reason: `status is ${st}` }); return; }
        S.setStatus(ctx.paths, jobs, id, 'shortlisted', { shortlistRank: i + 1, shortlistDate: today });
        done.push({ rank: i + 1, jobId: id, title: j.title, company: j.company });
        const twins = S.activeTwins(jobs, j);
        if (twins.length) possibleDuplicates.push({ jobId: id, sameAs: twins.map(t => `${t.jobId} (${S.statusOf(t)})`) });
      });
      out({ ok: refused.length === 0, shortlisted: done, refused,
        ...(possibleDuplicates.length ? { possibleDuplicates, duplicateHint: 'Same title, company and city as a job already in play (often the same posting on two boards, or a repost). Open both; if it is the same job at the same site, set one to skipped with --note "duplicate of <jobId>".' } : {}),
        ...(done.length ? { next: shortlistNext(jobs, today) } : {}) });
      return;
    }

    case 'shortlist-file': {
      const date = takeOpt(argv, '--date') || localDate();
      const summary = takeOpt(argv, '--summary') || '';
      const cfg = ctx.profile.commute || {};
      const Commute = require('./check_commute');
      const mode = Commute.modeOf(cfg);
      const isFeed = id => { try { return Boards.get(id).kind === 'feed'; } catch { return false; } };
      const sel = ShortlistFile.select(jobs, date);
      const r = ShortlistFile.write(ctx.paths, {
        date, summary, applicant: ctx.id, jobs,
        boards: ShortlistFile.boardList(Boards.enabledIds(ctx.profile), [...sel.shortlisted, ...sel.weak, ...sel.dropped], isFeed),
        rule: mode === 'OFF' ? null : `${mode}, ${Commute.ruleText(cfg)}`,
      }, { replace: argv.includes('--replace') });
      out(r.ok ? { ...r, next: 'Show the applicant the file, then node scripts/jobs.js next to start applying (TASK 2).' } : r);
      if (!r.ok) process.exitCode = 1;
      return;
    }

    case 'set': {
      const note = takeOpt(argv, '--note');
      const atsType = takeOpt(argv, '--ats-type');
      const atsUrl = takeOpt(argv, '--ats-url');
      const reqId = takeOpt(argv, '--req-id');
      const method = takeOpt(argv, '--method');
      const [id, status] = argv;
      if (!id || !status) { out({ ok: false, error: 'usage: jobs.js set <jobId> <status> [--note ...]' }); process.exit(1); }
      const atsInfo = Ats.fromFlags({ type: atsType, url: atsUrl, reqId }, jobs.find(x => x.jobId === id) || { jobId: id });
      if (atsInfo.error) { out({ ok: false, error: atsInfo.error }); process.exit(1); }
      try {
        const r = S.setStatus(ctx.paths, jobs, id, status, { note, ats: atsInfo.ats, method });
        const hint = nextHint(r.job, status, atsInfo.read);
        out({ ok: true, jobId: id, from: r.from, to: status, title: r.job.title, company: r.job.company,
          shortlistUpdated: r.shortlistFile || 'no matching shortlist row (fine if this job is not on a shortlist)',
          ...(atsInfo.read ? { read: atsInfo.read } : {}), ...(atsInfo.check ? { check: atsInfo.check } : {}),
          ...(r.job.followUps && r.job.followUps.length && status === 'applied' ? { followUps: r.job.followUps } : {}),
          ...(hint ? { next: hint } : {}) });
      } catch (e) {
        out({ ok: false, error: e.message });
        process.exit(1);
      }
      return;
    }

    case 'annotate': {
      const fields = {};
      const map = { '--workplace': 'workplace', '--employment': 'employment', '--clearance': 'clearance', '--degree': 'degree',
        '--match': 'matchScore', '--fit': 'fitNote', '--board-ref': 'boardRef', '--site-confirmed': 'siteConfirmed' };
      for (const [flag, key] of Object.entries(map)) { const v = takeOpt(argv, flag); if (v !== undefined) fields[key] = v; }
      const flags = { type: takeOpt(argv, '--ats-type'), url: takeOpt(argv, '--ats-url'), reqId: takeOpt(argv, '--req-id') };
      const id = argv[0];
      const atsInfo = Ats.fromFlags(flags, { ...(jobs.find(x => x.jobId === id) || { jobId: id }), ...(fields.siteConfirmed ? { siteConfirmed: fields.siteConfirmed } : {}) });
      if (atsInfo.error) { out({ ok: false, error: atsInfo.error }); process.exit(1); }
      if (atsInfo.ats) fields.ats = atsInfo.ats;
      if (!id || !Object.keys(fields).length) { out({ ok: false, error: 'usage: jobs.js annotate <jobId> --workplace remote ... (see the header of scripts/jobs.js)' }); process.exit(1); }
      try {
        const j = S.annotate(ctx.paths, jobs, id, fields, ctx.profile.commute);
        out({ ok: true, jobId: id, set: fields, job: brief(j),
          ...(atsInfo.read ? { read: atsInfo.read } : {}), ...(atsInfo.check ? { check: atsInfo.check } : {}) });
      } catch (e) { out({ ok: false, error: e.message }); process.exit(1); }
      return;
    }

    case 'text': {
      const { result, exitCode } = PostingText.runTextCommand(ctx.paths, jobs, argv);
      out(result);
      if (exitCode) process.exitCode = exitCode;
      return;
    }

    case 'review': {
      const followUp = takeOpt(argv, '--followup');
      const hi = argv.indexOf('--history');
      const history = hi !== -1;
      if (history) argv.splice(hi, 1);
      const id = argv[0];
      if (!id) { out({ ok: false, error: 'usage: jobs.js review <jobId> [--followup <id>] [--history]' }); process.exit(1); }
      const job = S.uniqueJobs(jobs).find(j => j.jobId === id);
      if (!job) { out({ ok: false, error: `no job ${id}` }); process.exit(1); }
      const entries = Answerlog.load(ctx.paths, id);
      const shot = reviewShotPath(ctx.paths, id, followUp);
      const text = Answerlog.reviewText(job, entries, {
        followUp, history, eeoPolicy: ((ctx.profile.policies || {}).eeo),
        screenshot: fs.existsSync(shot) ? shot : undefined,
      });
      // Printed as plain text: this is shown to the applicant word for word.
      console.log(text);
      console.log('');
      console.log(submitPolicyLine(ctx.profile));
      return;
    }
    case 'approve': {
      const followUp = takeOpt(argv, '--followup');
      const note = takeOpt(argv, '--note');
      const id = argv[0];
      if (!id) { out({ ok: false, error: 'usage: jobs.js approve <jobId> [--followup <id>] --note "<what the applicant said>"' }); process.exit(1); }
      if (!note) { out({ ok: false, error: 'approve needs --note "<what the applicant said>"' }); process.exit(1); }
      const job = jobs.find(j => j.jobId === id);
      if (!job) { out({ ok: false, error: `no job ${id}` }); process.exit(1); }
      const key = followUp || 'submit';
      const entries = Answerlog.load(ctx.paths, id);
      const shot = reviewShotPath(ctx.paths, id, followUp);
      const shotTime = fs.existsSync(shot) ? fs.statSync(shot).mtimeMs : 0;
      const last = Answerlog.lastTimestamp(entries);
      if (!shotTime || (last && shotTime < new Date(last).getTime())) {
        out(Stops.stop('needs-screenshot', `Take a fresh review screenshot first: node scripts/pw.js screenshot --review ${id}${followUp ? ` --followup ${followUp}` : ''}, then approve.`));
        process.exitCode = Stops.STOP_EXIT;
        return;
      }
      const logHash = Answerlog.answersHash(entries, followUp);
      S.recordApproval(ctx.paths, jobs, id, key, { logHash, entries: Answerlog.answerEntries(entries, followUp).length, note });
      out({ ok: true, jobId: id, approved: key, note });
      return;
    }
    case 'followup': {
      const note = takeOpt(argv, '--note');
      const [id, followUpId, state] = argv;
      if (!id || !followUpId || !state) { out({ ok: false, error: 'usage: jobs.js followup <jobId> <followUpId> done|not-needed|not-possible [--note "..."]' }); process.exit(1); }
      if (state !== 'done' && !note) { out({ ok: false, error: `"${state}" needs --note with the reason` }); process.exit(1); }
      try {
        const j = S.setFollowUp(ctx.paths, jobs, id, followUpId, state, note);
        out({ ok: true, jobId: id, followUp: followUpId, state, remainingPending: S.pendingFollowUps(jobs).length, job: brief(j) });
      } catch (e) { out({ ok: false, error: e.message }); process.exit(1); }
      return;
    }

    default:
      out({ ok: false, error: `unknown command "${cmd || ''}"`, usage: 'next | list | stats | status | show <id> | shortlist <ids...> | shortlist-file [--date D] [--summary "..."] [--replace] | set <id> <status> | annotate <id> ... | followup <id> <followUpId> <state> | text <id> [--file <path>] | review <id> | approve <id> --note "..."' });
      process.exit(1);
  }
}

if (require.main === module) main();
module.exports = { commuteBadge, commuteStats, pickNext, nextHint, resumeHint, statusText, SHORTLIST_NEXT, shortlistNext };
