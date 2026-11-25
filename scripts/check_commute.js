/**
 * check_commute.js — Google Routes commute check for the active applicant.
 *
 * Rules come from the applicant's profile.js `commute` block (details in
 * scripts/lib/commute.js):
 *   origin, mode (TRANSIT | DRIVE | BICYCLE | WALK | OFF),
 *   arriveBy ('09:00' = arrive by 9 AM on a typical weekday; null = leave now),
 *   timeZone, maxMinutes (number, null, or { onsite: 40, hybrid: 60 }),
 *   maxMiles (route distance or null), maxTransfers (TRANSIT only).
 * The API key is GOOGLE_MAPS_API_KEY from applicants/<id>/.env, else the repo-root .env.
 *
 *   node scripts/check_commute.js                     check open jobs not yet checked
 *   node scripts/check_commute.js --all               re-check every open job
 *   node scripts/check_commute.js <jobId> [...]       check specific jobs
 *   node scripts/check_commute.js --test "<address>"  route one address; writes nothing
 *   node scripts/check_commute.js --set-address <jobId> "<street address>"
 *        store a street address you looked up yourself (web lookup) and route it
 *
 * Timing: with arriveBy set, TRANSIT asks for arrival by that time; DRIVE uses
 * traffic-aware routing, leaving (arriveBy − the most lenient minute limit),
 * e.g. 8:00 for a 9:00 arrival with a 60-minute hybrid limit. The date is the
 * next typical Tue–Thu (no holiday weeks). Traffic-aware requests bill at a
 * higher Routes API tier than plain ones.
 *
 * Writes job.commute = { mode, minutes, miles, transfers, lines, reachable,
 *   reason, basis, reachableFor?, timing?, precision ('street' | 'zip-centroid'),
 *   destination, limits, checkedAt }.
 * With per-workplace limits, `reachable` uses the job's workplace type
 * (verified, else the card hint, else the most lenient limit), and
 * `jobs.js annotate --workplace` re-judges it without a new API call.
 * Jobs verified as remote, or whose location is just "Remote", are skipped.
 * Destination priority: resolvedAddress > job.address > "company, City ST ZIP"
 * (zip-centroid, PROVISIONAL — never shortlist on it).
 */
const { getContext } = require('./lib/context');
const S = require('./lib/jobstore');
const C = require('./lib/commute');

const ctx = getContext();
const cfg = ctx.profile.commute || {};
const MODE = String(cfg.mode || 'TRANSIT').toUpperCase();
const ORIGIN = cfg.origin;
const API_KEY = process.env.GOOGLE_MAPS_API_KEY;
const MODES = ['TRANSIT', 'DRIVE', 'BICYCLE', 'WALK'];
const TZ = cfg.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;

function fail(msg) { console.error(msg); process.exit(1); }

function timing() {
  if (!cfg.arriveBy) return null;
  if (!/^\d{1,2}:\d{2}$/.test(cfg.arriveBy)) fail(`profile.commute.arriveBy must look like "09:00" (got "${cfg.arriveBy}")`);
  const date = C.typicalWeekday(TZ);
  const arrive = C.zonedToUtc(date, cfg.arriveBy, TZ);
  const lead = C.lenientMinutes(cfg) || 60;
  const depart = new Date(arrive.getTime() - lead * 60000);
  return { date, arriveBy: cfg.arriveBy, timeZone: TZ, arrive, depart };
}

async function route(destination) {
  const t = timing();
  const body = { origin: { address: ORIGIN }, destination: { address: destination }, travelMode: MODE, computeAlternativeRoutes: false };
  if (MODE === 'TRANSIT') {
    body.transitPreferences = { routingPreference: 'FEWER_TRANSFERS' };
    if (t) body.arrivalTime = t.arrive.toISOString();
  } else if (MODE === 'DRIVE') {
    body.routingPreference = t ? 'TRAFFIC_AWARE' : 'TRAFFIC_UNAWARE';
    if (t) body.departureTime = t.depart.toISOString();
  } else if (t) {
    body.departureTime = t.depart.toISOString();
  }
  const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': API_KEY,
      'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.legs.steps.transitDetails,routes.legs.steps.travelMode',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Routes API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const limits = { mode: MODE, maxMinutes: cfg.maxMinutes === undefined ? C.lenientMinutes(cfg) : cfg.maxMinutes,
    ...(cfg.maxMiles != null ? { maxMiles: cfg.maxMiles } : {}), ...(MODE === 'TRANSIT' ? { maxTransfers: C.transfersLimit(cfg) } : {}) };
  const timingOut = t ? { date: t.date, arriveBy: t.arriveBy, timeZone: t.timeZone,
    ...(MODE === 'TRANSIT' ? {} : { departAt: C.localHHMM(TZ, t.depart) }) } : null;
  if (!data.routes || !data.routes.length) {
    return { mode: MODE, minutes: null, miles: null, transfers: null, lines: '', reachable: false, reason: `No ${MODE.toLowerCase()} route found`, limits, ...(timingOut ? { timing: timingOut } : {}) };
  }
  const r = data.routes[0];
  const minutes = Math.round(parseInt(String(r.duration || '0s').replace('s', ''), 10) / 60);
  const miles = r.distanceMeters ? Math.round(r.distanceMeters / 160.934) / 10 : null;
  let transfers = null, lines = '';
  if (MODE === 'TRANSIT') {
    const steps = (r.legs && r.legs[0] && r.legs[0].steps) || [];
    const transit = steps.filter(s => s.travelMode === 'TRANSIT');
    transfers = Math.max(0, transit.length - 1);
    lines = transit.map(s => (s.transitDetails && s.transitDetails.transitLine &&
      (s.transitDetails.transitLine.nameShort || s.transitDetails.transitLine.name)) || '').filter(Boolean).join(' → ');
  }
  if (timingOut && MODE !== 'TRANSIT') timingOut.arriveAt = C.localHHMM(TZ, new Date(t.depart.getTime() + minutes * 60000));
  return { mode: MODE, minutes, miles, transfers, lines, limits, ...(timingOut ? { timing: timingOut } : {}) };
}

function destinationFor(job) {
  if (job.resolvedAddress) return { destination: job.resolvedAddress, precision: 'street' };
  if (job.address) return { destination: `${job.address}, ${job.location || ''}`.replace(/,\s*$/, ''), precision: 'street' };
  return { destination: `${job.company}, ${job.location}`, precision: 'zip-centroid' };
}

async function checkAndStore(jobs, job) {
  const { destination, precision } = destinationFor(job);
  let result;
  try {
    const measured = await route(destination);
    result = { ...measured, ...C.judge(cfg, measured, C.workplaceOf(job)), precision, destination, checkedAt: new Date().toISOString() };
  } catch (e) {
    result = { mode: MODE, reachable: null, reason: e.message, precision, destination, checkedAt: new Date().toISOString() };
  }
  for (const j of jobs) if (j.jobId === job.jobId) j.commute = result;
  return result;
}

const isRemote = j => j.workplace === 'remote' || /^\s*remote\b/i.test(j.location || '');

function describe(r) {
  const when = r.timing ? (r.timing.departAt ? ` (leave ${r.timing.departAt} → ${r.timing.arriveAt || '?'}, ${r.timing.date})` : ` (arrive by ${r.timing.arriveBy}, ${r.timing.date})`) : '';
  const zip = r.precision === 'zip-centroid' ? '  [ZIP-CENTROID: provisional]' : '';
  const per = r.reachableFor ? `  [onsite ${r.reachableFor.onsite ? '✓' : '✗'} / hybrid ${r.reachableFor.hybrid ? '✓' : '✗'}]` : '';
  if (r.reachable === true) return `✓ ${r.minutes} min${r.miles != null ? ` / ${r.miles} mi` : ''}${r.lines ? `, ${r.lines}` : ''}${when}${per}${zip}`;
  if (r.reachable === false) return `✗ ${r.reason}${when}${per}${zip}`;
  return `? ${r.reason}`;
}

function ruleText() {
  const m = cfg.maxMinutes;
  const mins = m !== null && typeof m === 'object' ? Object.entries(m).map(([k, v]) => `${k} ≤${v} min`).join(', ')
    : (C.lenientMinutes(cfg) != null ? `≤${C.lenientMinutes(cfg)} min` : null);
  return [mins, cfg.maxMiles != null ? `≤${cfg.maxMiles} mi` : null, MODE === 'TRANSIT' ? `≤${C.transfersLimit(cfg)} transfer(s)` : null,
    cfg.arriveBy ? `arriving by ${cfg.arriveBy} on a weekday (${TZ})` : 'leaving now'].filter(Boolean).join(', ');
}

async function main() {
  const args = [...ctx.argv];
  if (MODE === 'OFF') { console.log(`Commute filter is OFF for applicant "${ctx.id}" (profile.commute.mode). Nothing to check.`); return; }
  if (!MODES.includes(MODE)) fail(`profile.commute.mode must be one of ${MODES.join(', ')} or OFF (got "${MODE}").`);
  if (!ORIGIN || /TODO/i.test(ORIGIN)) fail(`Set profile.commute.origin for applicant "${ctx.id}" first.`);
  if (!API_KEY) fail('Missing GOOGLE_MAPS_API_KEY. Put it in the repo-root .env (shared) or applicants/<id>/.env (per applicant).');

  if (args[0] === '--test') {
    const address = args.slice(1).join(' ');
    if (!address) fail('usage: check_commute.js --test "<full street address>"');
    const measured = await route(address);
    console.log(JSON.stringify({ applicant: ctx.id, rule: ruleText(), from: '(profile.commute.origin)', to: address,
      ...measured, ...C.judge(cfg, measured, null) }, null, 2));
    return;
  }

  const jobs = S.loadJobs(ctx.paths);

  if (args[0] === '--set-address') {
    const [, jobId, ...rest] = args;
    const address = rest.join(' ').trim();
    if (!jobId || !address) fail('usage: check_commute.js --set-address <jobId> "<full street address>"');
    const job = jobs.find(j => j.jobId === jobId);
    if (!job) fail(`No job ${jobId}`);
    for (const j of jobs) if (j.jobId === jobId) { j.resolvedAddress = address; j.addressResolved = true; j.addressSource = 'manual-lookup'; }
    const r = await checkAndStore(jobs, job);
    S.saveJobs(ctx.paths, jobs);
    console.log(`${job.title} @ ${job.company} → ${address}: ${describe(r)}`);
    return;
  }

  const recheck = args.includes('--all');
  const ids = args.filter(a => !a.startsWith('--'));
  const toCheck = S.uniqueJobs(jobs).filter(j => {
    if (ids.length) return ids.includes(j.jobId);
    if (S.CLOSED.has(S.statusOf(j))) return false;
    if (isRemote(j)) return false;
    if (!recheck && j.commute) return false;
    return j.resolvedAddress || j.address || j.location;
  });
  if (!toCheck.length) { console.log('No jobs to check.'); return; }

  const remoteSkipped = S.uniqueJobs(jobs).filter(j => !S.CLOSED.has(S.statusOf(j)) && isRemote(j)).length;
  console.log(`Applicant ${ctx.id}: ${MODE}, ${ruleText()}. Checking ${toCheck.length} job(s)${remoteSkipped ? ` (${remoteSkipped} remote job(s) skipped)` : ''}...\n`);
  const tally = { reachable: 0, unreachable: 0, error: 0, zipCentroid: 0 };
  for (const job of toCheck) {
    process.stdout.write(`  ${job.title} @ ${job.company} (${job.resolvedAddress || job.location}) ... `);
    const r = await checkAndStore(jobs, job);
    console.log(describe(r));
    if (r.reachable === true) tally.reachable++; else if (r.reachable === false) tally.unreachable++; else tally.error++;
    if (r.precision === 'zip-centroid') tally.zipCentroid++;
    await new Promise(res => setTimeout(res, 300));
  }
  S.saveJobs(ctx.paths, jobs);
  console.log(`\n=== Commute check complete ===\n  ✓ reachable: ${tally.reachable}\n  ✗ not reachable: ${tally.unreachable}` +
    (tally.error ? `\n  ? errors: ${tally.error}` : '') +
    (tally.zipCentroid ? `\n  ⚠ ${tally.zipCentroid} routed to a ZIP centroid only (provisional; resolve the street address before shortlisting)` : ''));
}

main().catch(e => fail(`FATAL: ${e.message}`));
