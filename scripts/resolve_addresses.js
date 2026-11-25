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
 * faster tripped Cloudflare). Override for every board with PAGE_DELAY_MIN_MS /
 * PAGE_DELAY_MAX_MS. After an anti-bot wall the script backs off 25–40 s.
 */
const { chromium } = require('playwright');
const { getContext } = require('./lib/context');
const { connectCdp } = require('./lib/cdp');
const S = require('./lib/jobstore');
const Boards = require('./lib/boards');
const { extractStreetAddress } = require('./lib/address');

const ctx = getContext();
const args = [...ctx.argv];
const resolveAll = args.includes('--all');
const boardIdx = args.indexOf('--board');
const onlyBoard = boardIdx !== -1 ? args.splice(boardIdx, 2)[1] : null;
const onlyIds = args.filter(a => !a.startsWith('--'));
const delay = ms => new Promise(r => setTimeout(r, ms));

function pause(board) {
  const min = Number(process.env.PAGE_DELAY_MIN_MS) || board.pageDelayMs[0];
  const max = Number(process.env.PAGE_DELAY_MAX_MS) || board.pageDelayMs[1];
  return delay(Math.floor(min + Math.random() * Math.max(0, max - min)));
}

async function main() {
  const jobs = S.loadJobs(ctx.paths);

  if (onlyBoard) Boards.get(onlyBoard); // fail fast on a typo
  const targets = S.uniqueJobs(jobs).filter(j => {
    if (onlyIds.length) return onlyIds.includes(j.jobId);
    if (onlyBoard && j.board !== onlyBoard) return false;
    if (!j.jobId || S.CLOSED.has(S.statusOf(j))) return false;
    if (!resolveAll && j.addressResolved !== undefined) return false;
    // Default scope: jobs that are reachable OR not yet commute-checked.
    if (!resolveAll && !(j.commute?.reachable || !j.commute)) return false;
    return true;
  });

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

  for (const job of targets) {
    process.stdout.write(`  [${job.board}] ${job.title} @ ${job.company} (${job.location})... `);
    let board;
    try { board = Boards.get(job.board); } catch (e) { console.log(`? ${e.message}`); missed++; continue; }
    try {
      await page.goto(job.url || board.jobUrl(job.nativeId), { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(board.settleMs);
      page = pickPage() || page;
      const text = await page.evaluate(() => document.body.innerText || '').catch(() => '');

      if (board.blockedText.test(text)) {
        console.log(`⚠ ${board.name} anti-bot wall — skipped (retry in ~3 min, or resolve manually)`);
        blocked++;
        // Rapid retries after a challenge extend the block, so back off harder.
        await delay(25000 + Math.floor(Math.random() * 15000));
        continue;
      }
      if (board.expiredText.test(text)) {
        console.log('✗ expired');
        S.setStatus(ctx.paths, jobs, job.jobId, 'expired', { note: `${board.name}: listing expired` });
        expired++;
        await pause(board);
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
    await pause(board);
  }

  S.saveJobs(ctx.paths, jobs);
  await browser.close(); // detach, leave Chrome running

  console.log(`\n=== Address resolution complete ===`);
  console.log(`  ✓ resolved: ${resolved}`);
  console.log(`  — no street address found: ${missed}`);
  if (expired) console.log(`  ✗ expired: ${expired}`);
  if (blocked) console.log(`  ⚠ blocked by an anti-bot wall (retry after ~3 min): ${blocked}`);
  console.log(`\nNext: node scripts/check_commute.js --all  (re-routes using the real addresses)`);
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
