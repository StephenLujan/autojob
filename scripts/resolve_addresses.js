/**
 * resolve_addresses.js — read each job's REAL street address from its Indeed
 * page and store it on the job record, so check_commute.js routes to the actual
 * job site instead of a city/ZIP centroid.
 *
 * Why: jobs.json usually only has `location` = "City, ST ZIP". Routing to the
 * ZIP centroid can give a wrong reachable/unreachable verdict (real cases
 * flipped 28 -> 58 min and 39 -> 54 min once routed to the street address).
 *
 * Connects over CDP to the active applicant's debug Chrome (their logged-in
 * session). Read-only: it only navigates and reads text. Do not run while
 * pw.js or another CDP script is attached.
 *
 * Usage:
 *   node scripts/resolve_addresses.js                 # open jobs that are reachable/unchecked and not yet tried
 *   node scripts/resolve_addresses.js --all           # (re)try every open job
 *   node scripts/resolve_addresses.js <jobId> [...]   # only these jobIds
 *
 * Writes job.resolvedAddress + job.addressResolved (true, or false when the
 * page has no street address; re-running those never helps, so the default
 * scope skips them). Expired listings get status "expired". Cloudflare-blocked
 * jobs are left untouched so the next run retries them.
 * Run check_commute.js afterwards.
 *
 * Pacing: a randomized ~11-18s between job pages (25-40s after a Cloudflare
 * challenge) to stay under Indeed's rate limit; a flat ~3s cadence tripped a
 * "Just a moment..." loop. Tune with PAGE_DELAY_MIN_MS / PAGE_DELAY_MAX_MS.
 */
const { chromium } = require('playwright');
const { getContext } = require('./lib/context');
const { connectCdp } = require('./lib/cdp');
const S = require('./lib/jobstore');

const ctx = getContext();
const args = ctx.argv;
const resolveAll = args.includes('--all');
const onlyIds = args.filter(a => !a.startsWith('--'));
const delay = ms => new Promise(r => setTimeout(r, ms));

const PAGE_DELAY_MIN = Number(process.env.PAGE_DELAY_MIN_MS) || 11000;
const PAGE_DELAY_MAX = Number(process.env.PAGE_DELAY_MAX_MS) || 18000;
const jitterDelay = (min = PAGE_DELAY_MIN, max = PAGE_DELAY_MAX) =>
  delay(Math.floor(min + Math.random() * (max - min)));

// A US street address: starts with a number, ends near a ZIP. Kept deliberately
// permissive, then validated to contain a street-type word or a ZIP.
function extractStreetAddress(text, cityHint) {
  if (!text) return null;
  // Look for "123 Something St/Ave/Rd/..., City, ST 12345" patterns.
  // \b before the house number prevents grabbing a stray leading digit from an
  // adjacent token (e.g. a "3.4" rating), which produced "4 4515 Painters Mill Rd".
  const re = /\b\d{1,6}\s+[A-Za-z0-9.\-' ]+?(?:Street|St|Avenue|Ave|Road|Rd|Drive|Dr|Boulevard|Blvd|Lane|Ln|Way|Court|Ct|Circle|Cir|Place|Pl|Parkway|Pkwy|Highway|Hwy|Terrace|Ter|Pike|Square|Sq|Row)\b[A-Za-z0-9.\-',# ]*,\s*[A-Za-z .]+,\s*[A-Z]{2}\s*\d{5}/g;
  let matches = text.match(re);
  // Trim any stray leading non-address digit group that slipped in before the
  // real house number (defense in depth against rating/marker bleed-through).
  if (matches) matches = matches.map(m => m.replace(/^\d+\s+(?=\d{1,6}\s)/, ''));
  if (matches && matches.length) {
    // Prefer a match whose city matches the hint, else the first.
    if (cityHint) {
      const hit = matches.find(m => m.toLowerCase().includes(cityHint.toLowerCase()));
      if (hit) return hit.replace(/\s+/g, ' ').trim();
    }
    return matches[0].replace(/\s+/g, ' ').trim();
  }
  return null;
}

async function main() {
  const jobs = S.loadJobs(ctx.paths);

  const targets = S.uniqueJobs(jobs).filter(j => {
    if (onlyIds.length) return onlyIds.includes(j.jobId);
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
    process.stdout.write(`  ${job.title} @ ${job.company} (${job.location})... `);
    try {
      await page.goto(`https://www.indeed.com/viewjob?jk=${job.jobId}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(2500);
      page = pickPage() || page;
      const text = await page.evaluate(() => document.body.innerText || '').catch(() => '');

      if (/additional verification required|just a moment|verify you are human/i.test(text)) {
        console.log('⚠ Cloudflare — skipped (retry in ~3 min, or resolve manually)');
        blocked++;
        // Rapid retries after a challenge extend the block, so back off harder.
        await jitterDelay(25000, 40000);
        continue;
      }
      if (/this job has expired/i.test(text)) {
        console.log('✗ expired');
        S.setStatus(ctx.paths, jobs, job.jobId, 'expired', { note: 'Indeed: this job has expired' });
        expired++;
        continue;
      }

      const cityHint = (job.location || '').split(',')[0].trim();
      const addr = extractStreetAddress(text, cityHint);

      if (addr) {
        for (const j of jobs) if (j.jobId === job.jobId) { j.resolvedAddress = addr; j.addressResolved = true; j.addressSource = 'indeed-page'; }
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
    await jitterDelay();
  }

  S.saveJobs(ctx.paths, jobs);
  await browser.close(); // detach, leave Chrome running

  console.log(`\n=== Address resolution complete ===`);
  console.log(`  ✓ resolved: ${resolved}`);
  console.log(`  — no street address found: ${missed}`);
  if (expired) console.log(`  ✗ expired: ${expired}`);
  if (blocked) console.log(`  ⚠ Cloudflare-blocked (retry after ~3 min): ${blocked}`);
  console.log(`\nNext: node scripts/check_commute.js --all  (re-routes using the real addresses)`);
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
