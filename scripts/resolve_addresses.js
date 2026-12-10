/**
 * resolve_addresses.js — TASK 1's one visit per job page. Each visit saves the
 * page text (lib/postingtext.js, source pw-read), the apply type (board.applyType)
 * and the job's REAL street address. The full-text re-screen and the posting
 * checks then read the saved text, and check_commute.js routes to the actual job
 * site instead of a city/ZIP centroid.
 *
 * Why the address: boards usually list only "City, ST ZIP". Routing to the ZIP
 * centroid can give a wrong reachable/unreachable verdict (real cases flipped
 * 28 -> 58 min and 39 -> 54 min once routed to the street address).
 *
 * Connects over CDP to the active applicant's debug Chrome (their logged-in
 * session). Read-only on the board: it only navigates and reads text. Do not
 * run while pw.js or another CDP script is attached.
 *
 * Usage:
 *   node scripts/resolve_addresses.js                 # open jobs with no saved text that are reachable/unchecked
 *   node scripts/resolve_addresses.js --all           # every open job with no saved text
 *   node scripts/resolve_addresses.js --board <id>    # only jobs from one board
 *   node scripts/resolve_addresses.js <jobId> [...]   # only these jobIds, visited in the order given
 *   node scripts/resolve_addresses.js --limit N       # visit at most N pages; the rest wait for the next batch
 *
 * Targets: open jobs from browser boards with no trusted saved text. The default
 * scope also needs the job to be reachable, not yet commute-checked, or a strict
 * rejection waiting for an address. A job with saved text is never loaded again:
 * its address comes from the saved file (in the default scope only while
 * addressResolved is unset; with --all or ids always). Feed jobs are skipped
 * (their address comes from the description). Boards whose jobUrl() returns null
 * (MWEJobs: stored links don't last, pages show no street address) are skipped
 * and counted.
 *
 * Writes the posting text, job.applyType, job.resolvedAddress and
 * job.addressResolved (true, or false when the page has no street address).
 * When the board's nativeIdFromUrl maps the final URL to another job (a
 * redirect), nothing about the page is saved; job.redirectedTo records the
 * other job, and the default and --all scopes don't load it again (ids still do).
 * Expired listings get status "expired". Jobs behind an anti-bot wall are left
 * untouched so the next run retries them. A page that fails to load is counted
 * as an error, apart from "no street address", and is tried again next run.
 * Then run: node scripts/run_search.js --steps rescreen,commute
 *
 * Pacing comes from each board module's pageDelayMs (Indeed: 11–18 s, because
 * faster tripped Cloudflare), counted from the last page load of ANY script
 * (lib/guards.js). PAGE_DELAY_MIN_MS / PAGE_DELAY_MAX_MS can only slow it; they
 * never go below a board's minimum (see lib/pacing.js). Every page counts
 * against the board's daily page budget. At the first anti-bot wall, or when a
 * board is still paused or its budget is used up, the script stops loading that
 * board's pages for this run, reports how many of its jobs are left for a later
 * run, and exits with code 3. After board.batchStopAfterWalls walls in a local
 * day (Indeed: 2), it loads no more of that board's pages until midnight.
 */
const { chromium } = require('playwright');
const { getContext } = require('./lib/context');
const Cdp = require('./lib/cdp');
const S = require('./lib/jobstore');
const Boards = require('./lib/boards');
const PostingText = require('./lib/postingtext');
const { extractStreetAddress } = require('./lib/address');
const Guards = require('./lib/guards');
const Locks = require('./lib/locks');
const Stops = require('./lib/stops');
const Wall = require('./lib/wallcheck');

const delay = ms => new Promise(r => setTimeout(r, ms));

/** A Strict_Rejection: stored by check_commute.js for a job with no street address in strict mode. */
const isStrictRejection = c => !!c && c.reachable === false && c.needsAddress === true && c.precision === null;

const isFeedJob = j => {
  try { return Boards.get(j.board).kind === 'feed'; } catch { return false; }
};

const LIMIT_ERROR = '--limit needs a whole number of pages, 1 or more';

/** argv -> { all, board, ids, limit } or { error }. ids keep their order, without repeats. */
function parseArgs(argv) {
  const args = [...argv];
  const boardIdx = args.indexOf('--board');
  const board = boardIdx !== -1 ? (args.splice(boardIdx, 2)[1] ?? null) : null;
  let limit = null;
  const limitIdx = args.indexOf('--limit');
  if (limitIdx !== -1) {
    const v = args.splice(limitIdx, 2)[1];
    if (!/^[1-9]\d*$/.test(v || '')) return { error: LIMIT_ERROR };
    limit = Number(v);
  }
  const all = args.includes('--all');
  const ids = [...new Set(args.filter(a => !a.startsWith('--')))];
  return { all, board, ids, limit };
}

/**
 * Pure scope selection. opts: { all, board, ids, limit, hasText(job) }.
 * Returns { targets, fromText, skippedFeedJobs, skippedNoJobUrl, skippedRedirected, overLimit }.
 * targets: pages to visit (ids in the order given), at most `limit`. fromText: jobs
 * whose address is read from their saved text, never loaded. Feed jobs and jobs from
 * boards that can't rebuild a job URL are never targets, even with all/ids. A job
 * whose page redirected to another job (redirectedTo) is a target only by id.
 */
function selectTargets(jobs, opts = {}) {
  const { all = false, board = null, ids = [], limit = null, hasText = () => false } = opts;
  const candidates = ids.length ? [...new Set(ids)].map(id => jobs.find(j => j.jobId === id)).filter(Boolean) : jobs;
  const targets = [], fromText = [];
  let skippedFeedJobs = 0, skippedNoJobUrl = 0, skippedRedirected = 0;
  for (const j of candidates) {
    if (!ids.length) {
      if (board && j.board !== board) continue;
      if (!j.jobId || S.CLOSED.has(S.statusOf(j))) continue;
      // Default scope: reachable, not yet commute-checked, or a Strict_Rejection awaiting an address.
      if (!all && !(j.commute?.reachable || !j.commute || isStrictRejection(j.commute))) continue;
    }
    if (isFeedJob(j)) { skippedFeedJobs++; continue; }
    if (!Boards.revisitable(j)) { skippedNoJobUrl++; continue; }
    if (hasText(j)) {
      if (all || ids.length || j.addressResolved === undefined) fromText.push(j);
      continue;
    }
    if (j.redirectedTo && !ids.length) { skippedRedirected++; continue; }
    targets.push(j);
  }
  const overLimit = limit ? Math.max(0, targets.length - limit) : 0;
  return { targets: limit ? targets.slice(0, limit) : targets, fromText, skippedFeedJobs, skippedNoJobUrl, skippedRedirected, overLimit };
}

async function main() {
  const ctx = getContext();
  const opts = parseArgs(ctx.argv);
  if (opts.error) { console.error(opts.error); process.exit(1); }
  const busy = Locks.holdCdp(ctx);
  if (busy) { require('./lib/out').out(busy); process.exit(Stops.STOP_EXIT); }
  Locks.exitIfBusy(() => S.holdJobsLock(ctx.paths));
  const jobs = S.loadJobs(ctx.paths);

  if (opts.board) Boards.get(opts.board); // fail fast on a typo
  const hasText = j => !!PostingText.get(ctx.paths, jobs, j.jobId);
  const { targets, fromText, skippedFeedJobs, skippedNoJobUrl, skippedRedirected, overLimit } = selectTargets(S.uniqueJobs(jobs), { ...opts, hasText });
  const feedNote = 'a feed job\'s address comes from its description or from check_commute.js --set-address';
  const noUrlNote = 'these boards\' job links don\'t last and their pages show no street address; read those jobs from their result card, see the board doc';
  const redirectNote = 'their job link opened another job on an earlier visit, so nothing was saved; name a job id to visit it again';
  if (skippedFeedJobs) console.log(`skippedFeedJobs: ${skippedFeedJobs} (${feedNote})`);
  if (skippedNoJobUrl) console.log(`skippedNoJobUrl: ${skippedNoJobUrl} (${noUrlNote})`);
  if (skippedRedirected) console.log(`skippedRedirected: ${skippedRedirected} (${redirectNote})`);

  if (!targets.length && !fromText.length) { console.log('No job pages to visit and no saved text to read.'); return; }

  console.log(`Applicant ${ctx.id}: ${targets.length} job page(s) to visit, ${fromText.length} job(s) to read from saved text...\n`);
  let resolved = 0, missed = 0, errors = 0, blocked = 0, expired = 0, textSaved = 0, fromSaved = 0, redirected = 0;
  // board id -> { name, why, leftForLater } for boards stopped this run (a wall, a pause
  // still running from an earlier wall, the batch-day stop, or the daily page budget).
  const stopped = new Map();

  const addressOf = (board, job, text) => {
    const cityHint = (job.location || '').split(',')[0].trim();
    return (board.addressFromText || extractStreetAddress)(text, cityHint);
  };
  // The same writes for a page visit and for saved text.
  const writeAddress = (job, board, addr) => {
    if (addr) {
      for (const j of jobs) if (j.jobId === job.jobId) { j.resolvedAddress = addr; j.addressResolved = true; j.addressSource = `${board.id}-page`; }
      resolved++;
    } else {
      for (const j of jobs) if (j.jobId === job.jobId) j.addressResolved = false;
      missed++;
    }
  };

  // Saved text first: no browser, no page load.
  for (const job of fromText) {
    process.stdout.write(`  [${job.board}] ${job.title} @ ${job.company} (${job.location})... `);
    let board;
    try { board = Boards.get(job.board); } catch (e) { console.log(`? ${e.message}`); errors++; continue; }
    const saved = PostingText.get(ctx.paths, jobs, job.jobId);
    const addr = addressOf(board, job, saved ? saved.text : '');
    writeAddress(job, board, addr);
    console.log(addr ? `from saved text: ✓ ${addr}` : 'from saved text: — no street address');
    fromSaved++;
  }
  if (fromText.length) S.saveJobs(ctx.paths, jobs);

  if (targets.length) {
    const browser = await Cdp.connectCdp(chromium, ctx);
    const context = browser.contexts()[0] || await browser.newContext();
    let page = Cdp.pickPage(context) || await context.newPage();

    for (const job of targets) {
      const stop = stopped.get(job.board);
      if (stop) { stop.leftForLater++; continue; } // don't load more pages from a stopped board
      process.stdout.write(`  [${job.board}] ${job.title} @ ${job.company} (${job.location})... `);
      let board;
      try { board = Boards.get(job.board); } catch (e) { console.log(`? ${e.message}`); errors++; continue; }
      // Pacing between page loads, the board's pause, the batch-day stop and the daily budget (lib/guards.js).
      const turn = await Guards.navTurn({ paths: ctx.paths, board, profile: ctx.profile, id: ctx.id, batch: true });
      if (!turn.ok) {
        console.log(`⚠ not loaded: ${turn.error}`);
        const why = turn.batchDay ? `: it showed ${board.batchStopAfterWalls} anti-bot walls today, so batch visits stop until tomorrow`
          : turn.stop === 'budget' ? ': its daily page budget is used up' : ': it is paused after an earlier wall';
        stopped.set(board.id, { name: board.name, why, leftForLater: 1 });
        continue;
      }
      try {
        await page.goto(job.url || board.jobUrl(job.nativeId), { waitUntil: 'domcontentloaded', timeout: 30000 });
        await delay(board.settleMs);
        page = Cdp.pickPage(context) || page;
        let text = '';
        const read = async () => { // the latest reading is the one the rest of the loop uses
          const r = { title: await page.title().catch(() => ''), text: await page.evaluate(() => document.body.innerText || '').catch(() => '') };
          text = r.text;
          return r;
        };
        const first = await read();
        // Rechecks once after a pause, without reloading: a screen that clears itself is not a wall.
        const evidence = await Wall.confirmWall(board, read, first);

        if (evidence) {
          console.log(`⚠ ${board.name} anti-bot wall — stopping ${board.name} for this run`);
          // Pauses the board for every script (lib/guards.js); the message says until when.
          console.log(`    ${Guards.recordWall({ paths: ctx.paths, board, profile: ctx.profile, id: ctx.id, evidence }).error}`);
          console.log(`    Matched "${evidence.phrase}" in: ${evidence.snippet}`);
          blocked++;
          // More page loads after a challenge extend the block, so stop this board.
          stopped.set(board.id, { name: board.name, why: ' at an anti-bot wall', leftForLater: 0 });
          continue;
        }
        if (board.expiredText.test(text)) {
          console.log('✗ expired');
          if (S.canMove(S.statusOf(job), 'expired').ok) S.setStatus(ctx.paths, jobs, job.jobId, 'expired', { note: `${board.name}: listing expired` });
          expired++;
          continue;
        }

        // A redirect to another job: its text, apply type and address would be about the wrong job.
        const landed = typeof board.nativeIdFromUrl === 'function' ? board.nativeIdFromUrl(page.url()) : null;
        const otherJob = !!landed && `${board.id}:${landed}` !== job.jobId;
        if (otherJob) {
          // Recorded so the default and --all scopes don't load this page again on every run.
          for (const j of jobs) if (j.jobId === job.jobId) j.redirectedTo = `${board.id}:${landed}`;
          redirected++;
          console.log(`→ redirected to another job (${board.id}:${landed}): nothing saved, not visited again unless named by id`);
          S.saveJobs(ctx.paths, jobs);
          continue;
        }
        for (const j of jobs) if (j.jobId === job.jobId) delete j.redirectedTo; // its own page loaded this time
        const notes = [];
        try {
          PostingText.save(ctx.paths, jobs, job.jobId, text, 'pw-read');
          textSaved++;
          notes.push('text saved');
        } catch (e) { notes.push(`text not saved: ${e.message}`); }
        if (board.applyType) {
          if (board.applyControlSelector) await page.waitForSelector(board.applyControlSelector, { timeout: 8000 }).catch(() => {});
          const at = await page.evaluate(board.applyType).catch(() => null);
          if (at && at.type) {
            for (const j of jobs) if (j.jobId === job.jobId) j.applyType = at.type;
            notes.push(`apply: ${at.type}`);
          }
        }

        const addr = addressOf(board, job, text);
        writeAddress(job, board, addr);
        const tail = notes.length ? `  [${notes.join('; ')}]` : '';
        console.log((addr ? `✓ ${addr}` : '— no street address on page (web-lookup + check_commute.js --set-address if it is a named fixed site)') + tail);
      } catch (e) {
        console.log(`? error: ${e.message}`);
        errors++;
      }
      S.saveJobs(ctx.paths, jobs); // save as we go; a long run can be interrupted
    }

    S.saveJobs(ctx.paths, jobs);
    await browser.close(); // detach, leave Chrome running
  }

  console.log(`\n=== Job page visit complete ===`);
  console.log(`  ✓ resolved: ${resolved}`);
  console.log(`  — no street address found: ${missed}`);
  if (errors) console.log(`  ? errors (not loaded; tried again next run): ${errors}`);
  if (expired) console.log(`  ✗ expired: ${expired}`);
  if (redirected) console.log(`  → redirected to another job (nothing saved; not visited again unless named by id): ${redirected}`);
  if (textSaved) console.log(`  page text saved: ${textSaved}`);
  if (fromSaved) console.log(`  from saved text (no page load): ${fromSaved}`);
  if (skippedFeedJobs) console.log(`  skippedFeedJobs: ${skippedFeedJobs} (${feedNote})`);
  if (skippedNoJobUrl) console.log(`  skippedNoJobUrl: ${skippedNoJobUrl} (${noUrlNote})`);
  if (skippedRedirected) console.log(`  skippedRedirected: ${skippedRedirected} (${redirectNote})`);
  if (overLimit) console.log(`  left for the next batch (--limit): ${overLimit}`);
  if (blocked) console.log(`  ⚠ blocked by an anti-bot wall: ${blocked}`);
  for (const s of stopped.values()) console.log(`  Stopped ${s.name}${s.why}; ${s.leftForLater} job(s) left for a later run.`);
  console.log(`\nNext: node scripts/run_search.js --steps rescreen,commute  (re-screens on the saved text, then routes the new street addresses)`);
  if (stopped.size) process.exitCode = Stops.STOP_EXIT; // a board was stopped: tell the user and wait
}

module.exports = { selectTargets, parseArgs, isStrictRejection };

if (require.main === module) {
  main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
}
