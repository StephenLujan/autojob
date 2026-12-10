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
 *   node scripts/check_commute.js                     check open jobs not yet checked, and re-route jobs whose stored route is not at a street address once they have one
 *   node scripts/check_commute.js --all               re-check every open job
 *   node scripts/check_commute.js <jobId> [...]       check specific jobs
 *   node scripts/check_commute.js --test "<address>"  route one address; writes nothing
 *   node scripts/check_commute.js --set-address <jobId> "<street address>"
 *        store a street address you looked up yourself (web lookup) and route it
 *   add --dry-run to a job run: print how many Routes requests it would make (and how
 *        many come from the cache) and the billing tier, then stop. No request, no write.
 *   add --refresh to a job run or --set-address: ignore the route cache.
 *
 * Route cache (lib/routecache.js): a route measured in the last 30 days for the same
 * mode, origin, destination, arriveBy, timeZone and routing preference is reused,
 * so weekly runs cost little. Job runs and --set-address use it; --test never does.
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
 * Destination priority: resolvedAddress > job.address (street precision), else
 *   - feed-board jobs: the location text alone ("city-centroid", PROVISIONAL);
 *   - other jobs: "company, City ST ZIP" ("zip-centroid", PROVISIONAL).
 * Never shortlist on a centroid. A city-centroid estimate is never judged
 * "not reachable": over-limit, no-route and thrown routing errors are stored as
 * Provisional records (reachable: null, reason "Provisional: ...") until a
 * street address is supplied with --set-address.
 * Strict mode (profile.commute.requireStreetAddress === true, any other value is
 * off): a non-remote job without a street address, from any board, gets no Routes
 * call and a Strict_Rejection (reachable: false, needsAddress: true,
 * precision: null). It is reported on its own "excluded" summary line. A job whose
 * stored route is not at street precision (a city/ZIP point, a Provisional record
 * or a Strict_Rejection) re-enters the default scope once it has a resolvedAddress;
 * --set-address replaces any of them with a street record.
 */
const { getContext } = require('./lib/context');
const S = require('./lib/jobstore');
const C = require('./lib/commute');
const Boards = require('./lib/boards');
const Locks = require('./lib/locks');
const RouteCache = require('./lib/routecache');

const MODES = ['TRANSIT', 'DRIVE', 'BICYCLE', 'WALK'];
const modeOf = cfg => String((cfg && cfg.mode) || 'TRANSIT').toUpperCase();
const tzOf = cfg => (cfg && cfg.timeZone) || Intl.DateTimeFormat().resolvedOptions().timeZone;

function fail(msg) { console.error(msg); process.exit(1); }

function timing(cfg) {
  const TZ = tzOf(cfg);
  if (!cfg.arriveBy) return null;
  if (!/^\d{1,2}:\d{2}$/.test(cfg.arriveBy)) fail(`profile.commute.arriveBy must look like "09:00" (got "${cfg.arriveBy}")`);
  const date = C.typicalWeekday(TZ);
  const arrive = C.zonedToUtc(date, cfg.arriveBy, TZ);
  const lead = C.lenientMinutes(cfg) || 60;
  const depart = new Date(arrive.getTime() - lead * 60000);
  return { date, arriveBy: cfg.arriveBy, timeZone: TZ, arrive, depart };
}

/** Default routeFn: the only caller of the global fetch. */
/** The limits block stored with a route (from the current rules, also for cached routes). */
function limitsFor(cfg) {
  const MODE = modeOf(cfg);
  return { mode: MODE, maxMinutes: cfg.maxMinutes === undefined ? C.lenientMinutes(cfg) : cfg.maxMinutes,
    ...(cfg.maxMiles != null ? { maxMiles: cfg.maxMiles } : {}), ...(MODE === 'TRANSIT' ? { maxTransfers: C.transfersLimit(cfg) } : {}) };
}

/** route() through the applicant's route cache. -> { routeFn, stats: { hits, calls } } */
function cachedRoute(paths, cfg, { refresh = false, routeFn = route, now } = {}) {
  const c = RouteCache.wrap(routeFn, { paths, cfg, refresh, now });
  return { routeFn: async (destination, callCfg) => ({ ...(await c.route(destination, callCfg)), limits: limitsFor(callCfg) }), stats: c.stats };
}

/**
 * What a job run would cost, without any request:
 * { jobs, requests, fromCache, noRequest, tier, text }.
 */
function dryRun(paths, jobs, toCheck, cfg, { refresh = false, now } = {}) {
  let requests = 0, fromCache = 0, noRequest = 0;
  const seen = new Set();
  for (const job of toCheck) {
    const { destination } = C.destinationFor(job, boardKindOf(job), cfg);
    if (destination == null) { noRequest++; continue; }
    if (!refresh && (seen.has(destination) || RouteCache.peek(paths, destination, cfg, now))) fromCache++;
    else requests++;
    seen.add(destination);
  }
  const tier = RouteCache.billingTier(cfg);
  const text = `Would check ${toCheck.length} job(s): ${requests} Routes request(s), ${fromCache} from the cache, billed at the ${tier} tier.` +
    (noRequest ? ` ${noRequest} job(s) without a street address get no request (commute.requireStreetAddress).` : '');
  return { jobs: toCheck.length, requests, fromCache, noRequest, tier, text };
}

async function route(destination, cfg) {
  const MODE = modeOf(cfg), TZ = tzOf(cfg), ORIGIN = cfg.origin, API_KEY = process.env.GOOGLE_MAPS_API_KEY;
  const t = timing(cfg);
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
  const limits = limitsFor(cfg);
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

const boardKindOf = job => {
  try { const b = Boards.get(job.board); return b && b.kind === 'feed' ? 'feed' : 'browser'; } catch { return 'browser'; }
};

async function checkAndStore(jobs, job, cfg, routeFn) {
  const MODE = modeOf(cfg);
  const { destination, precision } = C.destinationFor(job, boardKindOf(job), cfg);
  let result;
  if (destination == null) {
    // Strict_Rejection: no street address, so no routing call is made.
    result = { mode: MODE, minutes: null, miles: null, reachable: false, needsAddress: true, precision: null, destination: null,
      reason: 'No street address; excluded because commute.requireStreetAddress is true', checkedAt: new Date().toISOString() };
    for (const j of jobs) if (j.jobId === job.jobId) j.commute = result;
    return result;
  }
  try {
    const measured = await routeFn(destination, cfg);
    result = { ...measured, ...C.judgeDestination(cfg, measured, C.workplaceOf(job), precision), precision, destination, checkedAt: new Date().toISOString() };
  } catch (e) {
    result = precision === 'city-centroid'
      ? { mode: MODE, reachable: null, needsAddress: true, reason: `Provisional: ${e.message}`, precision, destination, checkedAt: new Date().toISOString() }
      : { mode: MODE, reachable: null, reason: e.message, precision, destination, checkedAt: new Date().toISOString() };
  }
  for (const j of jobs) if (j.jobId === job.jobId) j.commute = result;
  return result;
}

const isStrictRejection = r => !!r && r.precision === null && r.needsAddress === true;
const isProvisional = r => !!r && r.needsAddress === true && r.reachable === null;
const strictOn = cfg => !!cfg && cfg.requireStreetAddress === true;

const isRemote = j => j.workplace === 'remote' || /^\s*remote\b/i.test(j.location || '');

/** Default/explicit scope of a commute run. */
function selectToCheck(jobs, ids, recheck, cfg) {
  return S.uniqueJobs(jobs).filter(j => {
    if (ids.length) return ids.includes(j.jobId) && !(strictOn(cfg) && isRemote(j));
    if (S.CLOSED.has(S.statusOf(j))) return false;
    if (isRemote(j)) return false;
    if (!recheck && j.commute && !(j.resolvedAddress && j.commute.precision !== 'street')) return false;
    return j.resolvedAddress || j.address || j.location;
  });
}
function describe(r) {
  const when = r.timing ? (r.timing.departAt ? ` (leave ${r.timing.departAt} → ${r.timing.arriveAt || '?'}, ${r.timing.date})` : ` (arrive by ${r.timing.arriveBy}, ${r.timing.date})`) : '';
  const zip = r.precision === 'zip-centroid' ? '  [ZIP-CENTROID: provisional]' : r.precision === 'city-centroid' ? '  [CITY-CENTROID: provisional]' : '';
  const per = r.reachableFor ? `  [onsite ${r.reachableFor.onsite ? '✓' : '✗'} / hybrid ${r.reachableFor.hybrid ? '✓' : '✗'}]` : '';
  if (r.reachable === true) return `✓ ${r.minutes} min${r.miles != null ? ` / ${r.miles} mi` : ''}${r.lines ? `, ${r.lines}` : ''}${when}${per}${zip}`;
  if (isStrictRejection(r)) return `✗ excluded: no street address (commute.requireStreetAddress is true)`;
  if (r.reachable === false) return `✗ ${r.reason}${when}${per}${zip}`;
  return `? ${r.reason}`;
}

function ruleText(cfg) {
  const MODE = modeOf(cfg), TZ = tzOf(cfg);
  const m = cfg.maxMinutes;
  const mins = m !== null && typeof m === 'object' ? Object.entries(m).map(([k, v]) => `${k} ≤${v} min`).join(', ')
    : (C.lenientMinutes(cfg) != null ? `≤${C.lenientMinutes(cfg)} min` : null);
  return [mins, cfg.maxMiles != null ? `≤${cfg.maxMiles} mi` : null, MODE === 'TRANSIT' ? `≤${C.transfersLimit(cfg)} transfer(s)` : null,
    cfg.arriveBy ? `arriving by ${cfg.arriveBy} on a weekday (${TZ})` : 'leaving now'].filter(Boolean).join(', ');
}

async function main() {
  const ctx = getContext();
  const cfg = ctx.profile.commute || {};
  const MODE = modeOf(cfg);
  const ORIGIN = cfg.origin;
  const API_KEY = process.env.GOOGLE_MAPS_API_KEY;
  const all = [...ctx.argv];
  const refresh = all.includes('--refresh');
  const dry = all.includes('--dry-run');
  const args = all.filter(a => a !== '--refresh' && a !== '--dry-run');
  if (MODE === 'OFF') { console.log(`Commute filter is OFF for applicant "${ctx.id}" (profile.commute.mode). Nothing to check.`); return; }
  if (!MODES.includes(MODE)) fail(`profile.commute.mode must be one of ${MODES.join(', ')} or OFF (got "${MODE}").`);
  if (!ORIGIN || /TODO/i.test(ORIGIN)) fail(`Set profile.commute.origin for applicant "${ctx.id}" first.`);
  if (dry) {
    if (args[0] === '--test' || args[0] === '--set-address') fail('--dry-run previews a job run; --test and --set-address route one address.');
    const jobs = S.loadJobs(ctx.paths);
    const toCheck = selectToCheck(jobs, args.filter(a => !a.startsWith('--')), args.includes('--all'), cfg);
    console.log(dryRun(ctx.paths, jobs, toCheck, cfg, { refresh }).text);
    return;
  }
  if (!API_KEY) fail('Missing GOOGLE_MAPS_API_KEY. Put it in the repo-root .env (shared) or applicants/<id>/.env (per applicant).');

  if (args[0] === '--test') {
    const address = args.slice(1).join(' ');
    if (!address) fail('usage: check_commute.js --test "<full street address>"');
    const measured = await route(address, cfg); // never cached: a what-if check writes nothing
    require('./lib/out').out({ applicant: ctx.id, rule: ruleText(cfg), from: '(profile.commute.origin)', to: address,
      ...measured, ...C.judge(cfg, measured, null) });
    return;
  }

  Locks.exitIfBusy(() => S.holdJobsLock(ctx.paths));
  const jobs = S.loadJobs(ctx.paths);
  const { routeFn, stats } = cachedRoute(ctx.paths, cfg, { refresh });

  if (args[0] === '--set-address') {
    const [, jobId, ...rest] = args;
    const address = rest.join(' ').trim();
    if (!jobId || !address) fail('usage: check_commute.js --set-address <jobId> "<full street address>"');
    const job = jobs.find(j => j.jobId === jobId);
    if (!job) fail(`No job ${jobId}`);
    for (const j of jobs) if (j.jobId === jobId) { j.resolvedAddress = address; j.addressResolved = true; j.addressSource = 'manual-lookup'; }
    const r = await checkAndStore(jobs, job, cfg, routeFn);
    S.saveJobs(ctx.paths, jobs);
    console.log(`${job.title} @ ${job.company} → ${address}: ${describe(r)}${stats.hits ? ' (from the route cache; --refresh to re-check)' : ''}`);
    return;
  }

  const recheck = args.includes('--all');
  const ids = args.filter(a => !a.startsWith('--'));
  const toCheck = selectToCheck(jobs, ids, recheck, cfg);
  if (!toCheck.length) { console.log('No jobs to check.'); return; }

  const remoteSkipped = S.uniqueJobs(jobs).filter(j => !S.CLOSED.has(S.statusOf(j)) && isRemote(j)).length;
  console.log(`Applicant ${ctx.id}: ${MODE}, ${ruleText(cfg)}. Checking ${toCheck.length} job(s)${remoteSkipped ? ` (${remoteSkipped} remote job(s) skipped)` : ''}...\n`);
  const tally = { reachable: 0, unreachable: 0, error: 0, excluded: 0, zipCentroid: 0, cityCentroid: 0 };
  for (const job of toCheck) {
    process.stdout.write(`  ${job.title} @ ${job.company} (${job.resolvedAddress || job.location}) ... `);
    const r = await checkAndStore(jobs, job, cfg, routeFn);
    console.log(describe(r));
    if (isStrictRejection(r)) tally.excluded++;
    else if (r.reachable === true) tally.reachable++; else if (r.reachable === false) tally.unreachable++; else tally.error++;
    if (r.precision === 'zip-centroid') tally.zipCentroid++;
    if (r.precision === 'city-centroid') tally.cityCentroid++;
    if (!r.fromCache && r.precision !== null) await new Promise(res => setTimeout(res, 300));
  }
  S.saveJobs(ctx.paths, jobs);
  console.log(`\n=== Commute check complete ===\n  ✓ reachable: ${tally.reachable}\n  ✗ not reachable: ${tally.unreachable}` +
    `\n  Routes requests: ${stats.calls}, from the route cache: ${stats.hits}` +
    (tally.error ? `\n  ? errors: ${tally.error}` : '') +
    (tally.excluded ? `\n  excluded (no street address, commute.requireStreetAddress): ${tally.excluded}` : '') +
    (tally.zipCentroid ? `\n  ⚠ ${tally.zipCentroid} routed to a ZIP centroid only (provisional; resolve the street address before shortlisting)` : '') +
    (tally.cityCentroid ? `\n  ⚠ ${tally.cityCentroid} routed to a city centroid only (provisional; supply a street address with --set-address before shortlisting)` : ''));
}

module.exports = { checkAndStore, describe, ruleText, timing, route, cachedRoute, dryRun, limitsFor, isRemote, isStrictRejection, isProvisional, strictOn, modeOf, boardKindOf, selectToCheck };

if (require.main === module) main().catch(e => fail(`FATAL: ${e.message}`));
