/**
 * verify_shortlist.js — read-only batch check of the active applicant's
 * shortlisted jobs, each on the board it came from:
 *   - expired / closed listing                          -> status "expired"
 *   - board's own apply vs company site vs none         -> job.applyType
 *     ('board-apply' | 'company-site' | 'unclear' | 'none', from the board module)
 *
 * Navigates and reads only; never clicks Apply or submits. Do not run while
 * pw.js or another CDP script is attached.
 *
 * Pacing: a jittered wait from the board module's pageDelayMs between page
 * loads, counted from the last load of ANY script (lib/guards.js;
 * PAGE_DELAY_MIN_MS / PAGE_DELAY_MAX_MS can only slow it). Every page counts
 * against the board's daily page budget. After a board shows an anti-bot wall,
 * or while it is paused or its budget is used up, its remaining jobs are not
 * loaded in this run; they are reported as NOT CHECKED and the exit code is 3.
 * After board.batchStopAfterWalls walls in a local day (Indeed: 2), it loads no
 * more of that board's pages until midnight, the same way.
 *
 * Jobs from boards whose jobUrl() returns null (MWEJobs: stored links don't
 * last) are reported NOT CHECKED without a page load; they are checked when
 * applying. resolve_addresses.js already saved each job's apply type on its one
 * visit, so use this only for jobs whose page was last read more than 3 days ago
 * (job-search.md step 8). Each page it reads sets job.verifiedDate to today.
 * It navigates the same tab as resolve_addresses.js (lib/cdp.js pickPage).
 *
 *   node scripts/verify_shortlist.js              # every job with status "shortlisted"
 *   node scripts/verify_shortlist.js <jobId> ...  # only these
 */
const { chromium } = require('playwright');
const { getContext } = require('./lib/context');
const Cdp = require('./lib/cdp');
const S = require('./lib/jobstore');
const Boards = require('./lib/boards');
const Guards = require('./lib/guards');
const Locks = require('./lib/locks');
const Stops = require('./lib/stops');
const Wall = require('./lib/wallcheck');
const { localDate } = require('./lib/applicant');

const ctx = getContext();
const delay = ms => new Promise(r => setTimeout(r, ms));
const { out } = require('./lib/out');

async function main() {
  const busy = Locks.holdCdp(ctx);
  if (busy) { out(busy); process.exit(Stops.STOP_EXIT); }
  Locks.exitIfBusy(() => S.holdJobsLock(ctx.paths));
  const jobs = S.loadJobs(ctx.paths);
  const ids = ctx.argv.filter(a => !a.startsWith('--'));
  const targets = S.uniqueJobs(jobs).filter(j => ids.length ? ids.includes(j.jobId) : S.statusOf(j) === 'shortlisted')
    .sort((a, b) => (a.shortlistRank ?? 999) - (b.shortlistRank ?? 999));
  if (!targets.length) { console.log('No shortlisted jobs to verify.'); return; }

  const browser = await Cdp.connectCdp(chromium, ctx);
  const context = browser.contexts()[0] || await browser.newContext();
  let page = Cdp.pickPage(context) || await context.newPage();

  const results = [];
  const stopped = new Map(); // board id -> why its remaining jobs aren't loaded in this run
  const notChecked = (job, why) => {
    const verdict = `NOT CHECKED: ${why}`;
    results.push({ rank: job.shortlistRank, jobId: job.jobId, company: job.company, title: job.title, verdict });
    console.log(`#${job.shortlistRank ?? '-'} ${job.company} — ${job.title}: ${verdict}`);
  };
  for (const job of targets) {
    let info = {}, board = null;
    try { board = Boards.get(job.board); } catch {}
    if (!Boards.revisitable(job)) { notChecked(job, `${board ? board.name : job.board} job links don't last; it is checked when applying (board-${job.board}.md)`); continue; }
    if (board && stopped.has(board.id)) { notChecked(job, stopped.get(board.id)); continue; }
    if (board) {
      // Pacing between page loads, the board's pause, the batch-day stop and the daily budget (lib/guards.js).
      const turn = await Guards.navTurn({ paths: ctx.paths, board, profile: ctx.profile, id: ctx.id, batch: true });
      if (!turn.ok) {
        console.log(turn.error);
        stopped.set(board.id, turn.batchDay ? `${board.name} showed ${board.batchStopAfterWalls} anti-bot walls today; batch checks stop until tomorrow`
          : turn.stop === 'budget' ? `${board.name} daily page budget is used up` : `${board.name} is paused after an earlier anti-bot wall`);
        notChecked(job, stopped.get(board.id));
        continue;
      }
    }
    try {
      board = Boards.get(job.board);
      await page.goto(job.url || board.jobUrl(job.nativeId), { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(board.settleMs);
      page = Cdp.pickPage(context) || page;
      if (board.applyControlSelector) await page.waitForSelector(board.applyControlSelector, { timeout: 8000 }).catch(() => {});
      await delay(800);
      let text = '';
      const read = async () => { // the latest reading is the one the rest of the loop uses
        const r = { title: await page.title().catch(() => ''), text: await page.evaluate(() => document.body.innerText || '').catch(() => '') };
        text = r.text;
        return r;
      };
      const first = await read();
      // Rechecks once after a pause, without reloading: a screen that clears itself is not a wall.
      info.wall = await Wall.confirmWall(board, read, first);
      info.blocked = !!info.wall;
      info.expired = !info.blocked && board.expiredText.test(text);
      if (!info.blocked && !info.expired && board.applyType) Object.assign(info, await page.evaluate(board.applyType));
    } catch (e) {
      info = { error: e.message.split('\n')[0] };
    }

    let verdict;
    if (info.error) verdict = `ERROR: ${info.error}`;
    else if (info.blocked) {
      verdict = 'ANTI-BOT WALL — needs manual clear';
      stopped.set(board.id, `${board.name} showed an anti-bot wall earlier in this run`);
      // Pauses the board for every script (lib/guards.js); the message says until when.
      console.log(Guards.recordWall({ paths: ctx.paths, board, profile: ctx.profile, id: ctx.id, evidence: info.wall }).error);
      console.log(`    Matched "${info.wall.phrase}" in: ${info.wall.snippet}`);
    }
    else if (info.expired) verdict = 'EXPIRED';
    else if (!info.type) verdict = 'apply type not checked (board has no applyType)';
    else verdict = { 'board-apply': `${board.name.toUpperCase()} APPLY`, 'company-site': 'COMPANY SITE', unclear: 'Apply button present (type unclear)', none: 'NO apply button found' }[info.type] || info.type;

    if (info.expired && S.canMove(S.statusOf(job), 'expired').ok) S.setStatus(ctx.paths, jobs, job.jobId, 'expired', { note: `${board.name}: listing expired` });
    // verifiedDate: the page was read today, so jobs.js shortlist doesn't name it again for 3 days.
    if (!info.error && !info.blocked) {
      for (const j of jobs) if (j.jobId === job.jobId) { j.verifiedDate = localDate(); if (info.type) j.applyType = info.type; }
      S.saveJobs(ctx.paths, jobs);
    }

    results.push({ rank: job.shortlistRank, jobId: job.jobId, company: job.company, title: job.title, verdict });
    console.log(`#${job.shortlistRank ?? '-'} ${job.company} — ${job.title}: ${verdict}  ${info.texts ? '[' + info.texts.join(', ') + ']' : ''}`);
  }

  console.log('\n===== SUMMARY =====');
  for (const r of results) console.log(`#${String(r.rank ?? '-').padEnd(3)} ${r.verdict.padEnd(36)} ${r.company} — ${r.title} (${r.jobId})`);
  await browser.close(); // detach, leave Chrome running
  if (stopped.size) process.exitCode = Stops.STOP_EXIT; // a board was stopped: tell the user and wait
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
