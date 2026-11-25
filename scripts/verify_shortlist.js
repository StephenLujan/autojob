/**
 * verify_shortlist.js — read-only batch check of the active applicant's
 * shortlisted jobs on Indeed:
 *   - expired ("This job has expired on Indeed")  -> status "expired"
 *   - Indeed Easy Apply vs "Apply on company site" vs none -> job.applyType
 *
 * Navigates and reads only; never clicks Apply or submits. Do not run while
 * pw.js or another CDP script is attached.
 *
 *   node scripts/verify_shortlist.js              # every job with status "shortlisted"
 *   node scripts/verify_shortlist.js <jobId> ...  # only these
 */
const { chromium } = require('playwright');
const { getContext } = require('./lib/context');
const { connectCdp } = require('./lib/cdp');
const S = require('./lib/jobstore');

const ctx = getContext();
const delay = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const jobs = S.loadJobs(ctx.paths);
  const ids = ctx.argv.filter(a => !a.startsWith('--'));
  const targets = S.uniqueJobs(jobs).filter(j => ids.length ? ids.includes(j.jobId) : S.statusOf(j) === 'shortlisted')
    .sort((a, b) => (a.shortlistRank ?? 999) - (b.shortlistRank ?? 999));
  if (!targets.length) { console.log('No shortlisted jobs to verify.'); return; }

  const browser = await connectCdp(chromium, ctx);
  const context = browser.contexts()[0] || await browser.newContext();
  const page = context.pages().find(p => { try { return !p.isClosed(); } catch { return false; } }) || await context.newPage();

  const results = [];
  for (const job of targets) {
    let info = {};
    try {
      await page.goto(`https://www.indeed.com/viewjob?jk=${job.jobId}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(2500); // let Cloudflare/JS settle
      // The apply widget loads late; wait for any apply control (best effort).
      await page.waitForSelector(
        '.jobsearch-IndeedApplyButton, [id^="indeedApplyButton"], .ia-IndeedApplyButton, button:has-text("Apply"), a:has-text("Apply")',
        { timeout: 8000 }
      ).catch(() => {});
      await delay(800);
      info = await page.evaluate(() => {
        const bodyText = document.body.innerText || '';
        const expired = /this job has expired on indeed/i.test(bodyText);
        const cloudflare = /additional verification required|just a moment|verify you are human/i.test(bodyText)
          || /just a moment/i.test(document.title);
        const iaContainer = document.querySelector(
          '.jobsearch-IndeedApplyButton, .ia-IndeedApplyButton, [id^="indeedApplyButton"], [class*="IndeedApplyButton"], [data-testid*="indeedApply"]'
        );
        const clickable = Array.from(document.querySelectorAll('button, a, [role="button"]'))
          .map(e => (e.innerText || e.textContent || '').trim())
          .filter(t => /apply/i.test(t));
        const joined = clickable.join(' | ').toLowerCase();
        const companySite = /apply on company site|apply on employer|on company site|company website/.test(joined);
        const easyApply = !!iaContainer || (/\bapply now\b/.test(joined) && !companySite);
        return { expired, cloudflare, easyApply, companySite, hasApplyWord: clickable.length > 0, applyTexts: [...new Set(clickable)].slice(0, 8) };
      });
    } catch (e) {
      info = { error: e.message };
    }

    let verdict, applyType = null;
    if (info.error) verdict = `ERROR: ${info.error}`;
    else if (info.cloudflare) verdict = 'CLOUDFLARE — needs manual clear';
    else if (info.expired) verdict = 'EXPIRED';
    else if (info.easyApply) { verdict = 'EASY APPLY'; applyType = 'easy-apply'; }
    else if (info.companySite) { verdict = 'COMPANY SITE'; applyType = 'company-site'; }
    else if (info.hasApplyWord) { verdict = 'Apply button present (type unclear)'; applyType = 'unclear'; }
    else { verdict = 'NO apply button found'; applyType = 'none'; }

    if (info.expired) S.setStatus(ctx.paths, jobs, job.jobId, 'expired', { note: 'Indeed: this job has expired' });
    if (applyType) { for (const j of jobs) if (j.jobId === job.jobId) j.applyType = applyType; S.saveJobs(ctx.paths, jobs); }

    results.push({ rank: job.shortlistRank, jobId: job.jobId, company: job.company, title: job.title, verdict });
    console.log(`#${job.shortlistRank ?? '-'} ${job.company} — ${job.title}: ${verdict}  ${info.applyTexts ? '[' + info.applyTexts.join(', ') + ']' : ''}`);
  }

  console.log('\n===== SUMMARY =====');
  for (const r of results) console.log(`#${String(r.rank ?? '-').padEnd(3)} ${r.verdict.padEnd(36)} ${r.company} — ${r.title} (${r.jobId})`);
  await browser.close(); // detach, leave Chrome running
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
