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
 * Pacing: a jittered wait from the board module's pageDelayMs between pages
 * (PAGE_DELAY_MIN_MS / PAGE_DELAY_MAX_MS can only slow it; see lib/pacing.js).
 * After a board shows an anti-bot wall, its remaining jobs are not loaded in
 * this run; they are reported as NOT CHECKED.
 *
 *   node scripts/verify_shortlist.js              # every job with status "shortlisted"
 *   node scripts/verify_shortlist.js <jobId> ...  # only these
 */
const { chromium } = require('playwright');
const { getContext } = require('./lib/context');
const { connectCdp } = require('./lib/cdp');
const S = require('./lib/jobstore');
const Boards = require('./lib/boards');
const Pacing = require('./lib/pacing');
const Locks = require('./lib/locks');
const Stops = require('./lib/stops');

const ctx = getContext();
const delay = ms => new Promise(r => setTimeout(r, ms));
const out = obj => process.stdout.write(JSON.stringify(obj, null, 2) + '\n');

async function main() {
  const busy = Locks.holdCdp(ctx);
  if (busy) { out(busy); process.exit(Stops.STOP_EXIT); }
  Locks.exitIfBusy(() => S.holdJobsLock(ctx.paths));
  const jobs = S.loadJobs(ctx.paths);
  const ids = ctx.argv.filter(a => !a.startsWith('--'));
  const targets = S.uniqueJobs(jobs).filter(j => ids.length ? ids.includes(j.jobId) : S.statusOf(j) === 'shortlisted')
    .sort((a, b) => (a.shortlistRank ?? 999) - (b.shortlistRank ?? 999));
  if (!targets.length) { console.log('No shortlisted jobs to verify.'); return; }

  const browser = await connectCdp(chromium, ctx);
  const context = browser.contexts()[0] || await browser.newContext();
  const page = context.pages().find(p => { try { return !p.isClosed(); } catch { return false; } }) || await context.newPage();

  const results = [];
  const walled = new Set(); // boards that showed an anti-bot wall in this run
  for (const job of targets) {
    let info = {}, board = null;
    try { board = Boards.get(job.board); } catch {}
    if (board && walled.has(board.id)) {
      const verdict = `NOT CHECKED: ${board.name} showed an anti-bot wall earlier in this run`;
      results.push({ rank: job.shortlistRank, jobId: job.jobId, company: job.company, title: job.title, verdict });
      console.log(`#${job.shortlistRank ?? '-'} ${job.company} — ${job.title}: ${verdict}`);
      continue;
    }
    try {
      board = Boards.get(job.board);
      await page.goto(job.url || board.jobUrl(job.nativeId), { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(board.settleMs);
      if (board.applyControlSelector) await page.waitForSelector(board.applyControlSelector, { timeout: 8000 }).catch(() => {});
      await delay(800);
      const text = await page.evaluate(() => document.body.innerText || '').catch(() => '');
      info.blocked = board.blockedText.test(text);
      info.expired = !info.blocked && board.expiredText.test(text);
      if (!info.blocked && !info.expired && board.applyType) Object.assign(info, await page.evaluate(board.applyType));
    } catch (e) {
      info = { error: e.message.split('\n')[0] };
    }

    let verdict;
    if (info.error) verdict = `ERROR: ${info.error}`;
    else if (info.blocked) { verdict = 'ANTI-BOT WALL — needs manual clear'; walled.add(board.id); }
    else if (info.expired) verdict = 'EXPIRED';
    else if (!info.type) verdict = 'apply type not checked (board has no applyType)';
    else verdict = { 'board-apply': `${board.name.toUpperCase()} APPLY`, 'company-site': 'COMPANY SITE', unclear: 'Apply button present (type unclear)', none: 'NO apply button found' }[info.type] || info.type;

    if (info.expired) S.setStatus(ctx.paths, jobs, job.jobId, 'expired', { note: `${board.name}: listing expired` });
    if (info.type) { for (const j of jobs) if (j.jobId === job.jobId) j.applyType = info.type; S.saveJobs(ctx.paths, jobs); }

    results.push({ rank: job.shortlistRank, jobId: job.jobId, company: job.company, title: job.title, verdict });
    console.log(`#${job.shortlistRank ?? '-'} ${job.company} — ${job.title}: ${verdict}  ${info.texts ? '[' + info.texts.join(', ') + ']' : ''}`);
    if (board && targets.length > 1 && !walled.has(board.id)) await delay(Pacing.jitterMs(board));
  }

  console.log('\n===== SUMMARY =====');
  for (const r of results) console.log(`#${String(r.rank ?? '-').padEnd(3)} ${r.verdict.padEnd(36)} ${r.company} — ${r.title} (${r.jobId})`);
  await browser.close(); // detach, leave Chrome running
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
