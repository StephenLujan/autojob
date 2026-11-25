/**
 * check_commute.js — Google Routes commute check for the active applicant.
 *
 * Rules come from the applicant's profile.js `commute` block:
 *   origin, mode (TRANSIT | DRIVE | BICYCLE | WALK | OFF), maxMinutes and/or
 *   maxMiles (route distance; either may be null = no limit), maxTransfers
 *   (TRANSIT only; 0 = one vehicle, no switching).
 * Jobs verified as remote (job.workplace === 'remote', set with jobs.js annotate)
 * or whose location is just "Remote" are skipped: no commute to check.
 * The API key is GOOGLE_MAPS_API_KEY from applicants/<id>/.env, else the repo-root .env.
 *
 *   node scripts/check_commute.js                     check open jobs not yet checked
 *   node scripts/check_commute.js --all               re-check every open job
 *   node scripts/check_commute.js <jobId> [...]       check specific jobs
 *   node scripts/check_commute.js --test "<address>"  route one address; writes nothing
 *   node scripts/check_commute.js --set-address <jobId> "<street address>"
 *        store a street address you looked up yourself (web lookup) and route it
 *
 * Writes job.commute = { mode, reachable, minutes, transfers, lines, reason,
 *   precision ('street' | 'zip-centroid'), destination, limits, checkedAt }.
 * Destination priority: resolvedAddress (from resolve_addresses.js) > job.address
 * > "company, City ST ZIP" (zip-centroid, PROVISIONAL — never shortlist on it).
 */
const { getContext } = require('./lib/context');
const S = require('./lib/jobstore');

const ctx = getContext();
const cfg = ctx.profile.commute || {};
const MODE = String(cfg.mode || 'TRANSIT').toUpperCase();
const MAX_MINUTES = cfg.maxMinutes === null ? null : (Number(cfg.maxMinutes) || (cfg.maxMiles ? null : 45));
const MAX_MILES = cfg.maxMiles == null ? null : Number(cfg.maxMiles);
const MAX_TRANSFERS = cfg.maxTransfers === undefined || cfg.maxTransfers === null ? 0 : Number(cfg.maxTransfers);
const ORIGIN = cfg.origin;
const API_KEY = process.env.GOOGLE_MAPS_API_KEY;
const MODES = ['TRANSIT', 'DRIVE', 'BICYCLE', 'WALK'];

function fail(msg) { console.error(msg); process.exit(1); }

async function route(destination) {
  const body = { origin: { address: ORIGIN }, destination: { address: destination }, travelMode: MODE, computeAlternativeRoutes: false };
  if (MODE === 'TRANSIT') body.transitPreferences = { routingPreference: 'FEWER_TRANSFERS' };
  if (MODE === 'DRIVE') body.routingPreference = 'TRAFFIC_UNAWARE';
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
  const limits = { mode: MODE, maxMinutes: MAX_MINUTES, ...(MAX_MILES != null ? { maxMiles: MAX_MILES } : {}), ...(MODE === 'TRANSIT' ? { maxTransfers: MAX_TRANSFERS } : {}) };
  if (!data.routes || !data.routes.length) {
    return { mode: MODE, reachable: false, minutes: null, transfers: null, lines: '', reason: `No ${MODE.toLowerCase()} route found`, limits };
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
  let reason = '';
  if (MAX_MINUTES != null && minutes > MAX_MINUTES) reason = `Too far (${minutes} min > ${MAX_MINUTES})`;
  else if (MAX_MILES != null && miles != null && miles > MAX_MILES) reason = `Too far (${miles} mi > ${MAX_MILES})`;
  else if (MODE === 'TRANSIT' && transfers > MAX_TRANSFERS) reason = `Requires ${transfers} transfer(s)`;
  return { mode: MODE, reachable: !reason, minutes, miles, transfers, lines, reason, limits };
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
    result = { ...(await route(destination)), precision, destination, checkedAt: new Date().toISOString() };
  } catch (e) {
    result = { mode: MODE, reachable: null, reason: e.message, precision, destination, checkedAt: new Date().toISOString() };
  }
  for (const j of jobs) if (j.jobId === job.jobId) j.commute = result;
  return result;
}

const isRemote = j => j.workplace === 'remote' || /^\s*remote\b/i.test(j.location || '');

function describe(r) {
  if (r.reachable === true) return `✓ ${r.minutes} min${r.miles != null ? ` / ${r.miles} mi` : ''}${r.lines ? `, ${r.lines}` : ''}${r.precision === 'zip-centroid' ? '  [ZIP-CENTROID: provisional]' : ''}`;
  if (r.reachable === false) return `✗ ${r.reason}`;
  return `? ${r.reason}`;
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
    const r = await route(address);
    console.log(JSON.stringify({ applicant: ctx.id, from: '(profile.commute.origin)', to: address, ...r }, null, 2));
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

  const rule = [MAX_MINUTES != null ? `≤${MAX_MINUTES} min` : null, MAX_MILES != null ? `≤${MAX_MILES} mi` : null, MODE === 'TRANSIT' ? `≤${MAX_TRANSFERS} transfer(s)` : null].filter(Boolean).join(', ');
  const remoteSkipped = S.uniqueJobs(jobs).filter(j => !S.CLOSED.has(S.statusOf(j)) && isRemote(j)).length;
  console.log(`Applicant ${ctx.id}: ${MODE}, ${rule}. Checking ${toCheck.length} job(s)${remoteSkipped ? ` (${remoteSkipped} remote job(s) skipped)` : ''}...\n`);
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
