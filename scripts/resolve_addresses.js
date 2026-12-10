/**
 * resolve_addresses.js — read each job's REAL street address from its job page
 * on whichever board it came from, so check_commute.js routes to the actual job
 * site instead of a city/ZIP centroid.
 *
 * Why: boards usually list only "City, ST ZIP". Routing to the ZIP centroid
 * can give a wrong reachable/unreachable verdict (real cases flipped 28 -> 58
 * min and 39 -> 54 min once routed to the street address).
 *
 * Connects over CDP to the active applicant's debug Chrome (their logged-in
 * session). Read-only: it only navigates and reads text. Do not run while
 * pw.js or another CDP script is attached.
 *
 * Usage:
 *   node scripts/resolve_addresses.js                 # open jobs that are reachable/unchecked and not yet tried
 *   node scripts/resolve_addresses.js --all           # (re)try every open job
 *   node scripts/resolve_addresses.js --board <id>    # only jobs from one board
 *   node scripts/resolve_addresses.js <jobId> [...]   # only these jobIds
 *
 * Writes job.resolvedAddress + job.addressResolved (true, or false when the
 * page has no street address; re-running those never helps, so the default
 * scope skips them). Expired listings get status "expired". Jobs behind an
 * anti-bot wall are left untouched so the next run retries them.
 * Run check_commute.js afterwards.
 *
 * Pacing comes from each board module's pageDelayMs (Indeed: 11–18 s, because
 * faster tripped Cloudflare), counted from the last page load of ANY script
 * (lib/guards.js). PAGE_DELAY_MIN_MS / PAGE_DELAY_MAX_MS can only slow it; they
 * never go below a board's minimum (see lib/pacing.js). Every page counts
 * against the board's daily page budget. At the first anti-bot wall, or when a
 * board is still paused or its budget is used up, the script stops loading that
 * board's pages for this run, reports how many of its jobs are left for a later
 * run, and exits with code 3.
 */
const { chromium } = require('playwright');
const { getContext } = require('./lib/context');
const { connectCdp } = require('./lib/cdp');
const S = require('./lib/jobstore');
const Boards = require('./lib/boards');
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

/**
 * Pure scope selection. opts: { all, board, ids }. Returns { targets, skippedFeedJobs }.
 * Feed jobs are never targets, even with all/ids; their address comes from the
 * description or check_commute.js --set-address.
 */
function selectTargets(jobs, opts = {}) {
  const { all = false, board = null, ids = [] } = opts;
  let skippedFeedJobs = 0;
  const targets = jobs.filter(j => {
    if (ids.length) { if (!ids.includes(j.jobId)) return false; }
    else {
      if (board && j.board !== board) return false;
      if (!j.jobId || S.CLOSED.has(S.statusOf(j))) return false;
      if (!all) {
        if (j.addressResolved !== undefined) return false;
        // Default scope: reachable, not yet commute-checked, or a Strict_Rejection awaiting an address.
        if (!(j.commute?.reachable || !j.commute || isStrictRejection(j.commute))) return false;
      }
    }
    if (isFeedJob(j)) { skippedFeedJobs++; return false; }
    return true;
  });
  return { targets, skippedFeedJobs };
}

async function main() {
  const ctx = getContext();
  const args = [...ctx.argv];
  const resolveAll = args.includes('--all');
  const boardIdx = args.indexOf('--board');
  const onlyBoard = boardIdx !== -1 ? args.splice(boardIdx, 2)[1] : null;
  const onlyIds = args.filter(a => !a.startsWith('--'));
  const busy = Locks.holdCdp(ctx);
  if (busy) { require('./lib/out').out(busy); process.exit(Stops.STOP_EXIT); }
  Locks.exitIfBusy(() => S.holdJobsLock(ctx.paths));
  const jobs = S.loadJobs(ctx.paths);

  if (onlyBoard) Boards.get(onlyBoard); // fail fast on a typo
  const { targets, skippedFeedJobs } = selectTargets(S.uniqueJobs(jobs), { all: resolveAll, board: onlyBoard, ids: onlyIds });
  const feedNote = 'a feed job\'s address comes from its description or from check_commute.js --set-address';
  if (skippedFeedJobs) console.log(`skippedFeedJobs: ${skippedFeedJobs} (${feedNote})`);

  if (!targets.length) { console.log('No jobs need address resolution.'); return; }

  const browser = await connectCdp(chromium, ctx);
  const context = browser.contexts()[0] || await browser.newContext();
  const pickPage = () => {
    const isJunk = u => !u || /^(chrome|chrome-extension|blob|devtools):/.test(u) || /recaptcha|gstatic/i.test(u);
    const cands = context.pages().filter(p => { try { return !p.isClosed(); } catch { return false; } });
    const real = cands.filter(p => { let u=''; try{u=p.url();}catch{} return !isJunk(u) && /^https?:/.test(u); });
    const list = real.length ? real : cands;
    return list[list.length - 1] || null;
  };
  let page = pickPage() || await context.newPage();

  console.log(`Applicant ${ctx.id}: resolving street addresses for ${targets.length} job(s)...\n`);
  let resolved = 0, missed = 0, blocked = 0, expired = 0;
  // board id -> { name, why, leftForLater } for boards stopped this run (a wall, a pause
  // still running from an earlier wall, or the daily page budget).
  const stopped = new Map();

  for (const job of targets) {
    const stop = stopped.get(job.board);
    if (stop) { stop.leftForLater++; continue; } // don't load more pages from a stopped board
    process.stdout.write(`  [${job.board}] ${job.title} @ ${job.company} (${job.location})... `);
    let board;
    try { board = Boards.get(job.board); } catch (e) { console.log(`? ${e.message}`); missed++; continue; }
    // Pacing between page loads, and the board's pause and daily budget (lib/guards.js).
    const turn = await Guards.navTurn({ paths: ctx.paths, board, profile: ctx.profile, id: ctx.id });
    if (!turn.ok) {
      console.log(`⚠ not loaded: ${turn.error}`);
      stopped.set(board.id, { name: board.name, why: turn.stop === 'budget' ? ': its daily page budget is used up' : ': it is paused after an earlier wall', leftForLater: 1 });
      continue;
    }
    try {
      await page.goto(job.url || board.jobUrl(job.nativeId), { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(board.settleMs);
      page = pickPage() || page;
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

      const cityHint = (job.location || '').split(',')[0].trim();
      const addr = (board.addressFromText || extractStreetAddress)(text, cityHint);

      if (addr) {
        for (const j of jobs) if (j.jobId === job.jobId) { j.resolvedAddress = addr; j.addressResolved = true; j.addressSource = `${board.id}-page`; }
        console.log(`✓ ${addr}`);
        resolved++;
      } else {
        for (const j of jobs) if (j.jobId === job.jobId) j.addressResolved = false;
        console.log('— no street address on page (web-lookup + check_commute.js --set-address if it is a named fixed site)');
        missed++;
      }
    } catch (e) {
      console.log(`? error: ${e.message}`);
      missed++;
    }
    S.saveJobs(ctx.paths, jobs); // save as we go; a long run can be interrupted
  }

  S.saveJobs(ctx.paths, jobs);
  await browser.close(); // detach, leave Chrome running

  console.log(`\n=== Address resolution complete ===`);
  console.log(`  ✓ resolved: ${resolved}`);
  console.log(`  — no street address found: ${missed}`);
  if (expired) console.log(`  ✗ expired: ${expired}`);
  if (skippedFeedJobs) console.log(`  skippedFeedJobs: ${skippedFeedJobs} (${feedNote})`);
  if (blocked) console.log(`  ⚠ blocked by an anti-bot wall: ${blocked}`);
  for (const s of stopped.values()) console.log(`  Stopped ${s.name}${s.why}; ${s.leftForLater} job(s) left for a later run.`);
  console.log(`\nNext: node scripts/check_commute.js --all  (re-routes using the real addresses)`);
  if (stopped.size) process.exitCode = Stops.STOP_EXIT; // a board was stopped: tell the user and wait
}

module.exports = { selectTargets, isStrictRejection };

if (require.main === module) {
  main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
}
