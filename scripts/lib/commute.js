/**
 * Commute rules shared by check_commute.js (measuring) and jobs.js annotate
 * (re-judging when a job's workplace type is confirmed).
 *
 * profile.commute:
 *   mode         TRANSIT | DRIVE | BICYCLE | WALK | OFF
 *   arriveBy     'HH:MM' local time on a typical weekday (e.g. '09:00'), or null = "now"
 *   timeZone     IANA zone for arriveBy, e.g. 'America/New_York' (default: this machine's)
 *   maxMinutes   number, null (no time limit), or per workplace type:
 *                { onsite: 40, hybrid: 60 }  (a missing type uses the most lenient value)
 *   maxMiles     route-distance limit, or null
 *   maxTransfers TRANSIT only
 */

const WORKPLACES = ['onsite', 'hybrid'];

function perWorkplace(cfg) {
  return cfg.maxMinutes !== null && typeof cfg.maxMinutes === 'object';
}

/** The lenient (largest) minute limit: used when the workplace type isn't known yet. */
function lenientMinutes(cfg) {
  if (perWorkplace(cfg)) {
    const vals = Object.values(cfg.maxMinutes).map(Number).filter(n => n > 0);
    return vals.length ? Math.max(...vals) : null;
  }
  if (cfg.maxMinutes === null) return null;
  return Number(cfg.maxMinutes) || (cfg.maxMiles ? null : 45);
}

function minutesFor(cfg, workplace) {
  if (!perWorkplace(cfg)) return lenientMinutes(cfg);
  const v = cfg.maxMinutes[workplace];
  return v == null ? lenientMinutes(cfg) : Number(v);
}

function transfersLimit(cfg) {
  return cfg.maxTransfers === undefined || cfg.maxTransfers === null ? 0 : Number(cfg.maxTransfers);
}

/** Workplace type to judge by: verified, else the card hint, else null (lenient). */
function workplaceOf(job) {
  const w = job.workplace && job.workplace !== 'unknown' ? job.workplace : job.workplaceHint;
  return WORKPLACES.includes(w) ? w : null;
}

/** Decide reachable/reason from measured minutes/miles/transfers. */
function judge(cfg, measured, workplace) {
  const mode = String(cfg.mode || 'TRANSIT').toUpperCase();
  const maxMin = workplace ? minutesFor(cfg, workplace) : lenientMinutes(cfg);
  const maxMiles = cfg.maxMiles == null ? null : Number(cfg.maxMiles);
  const maxT = transfersLimit(cfg);
  let reason = '';
  if (measured.minutes == null) reason = measured.reason || 'no route';
  else if (maxMin != null && measured.minutes > maxMin) reason = `Too far (${measured.minutes} min > ${maxMin}${workplace ? ` for ${workplace}` : ''})`;
  else if (maxMiles != null && measured.miles != null && measured.miles > maxMiles) reason = `Too far (${measured.miles} mi > ${maxMiles})`;
  else if (mode === 'TRANSIT' && measured.transfers > maxT) reason = `Requires ${measured.transfers} transfer(s)`;
  const basis = perWorkplace(cfg)
    ? (workplace ? `${workplace} limit (${maxMin} min)` : `workplace not confirmed: most lenient limit (${maxMin} min)`)
    : (maxMin != null ? `${maxMin} min limit` : 'no time limit');
  const out = { reachable: measured.minutes == null ? false : !reason, reason, basis };
  if (perWorkplace(cfg) && measured.minutes != null) {
    out.reachableFor = Object.fromEntries(WORKPLACES.map(w => [w, measured.minutes <= minutesFor(cfg, w) &&
      !(maxMiles != null && measured.miles > maxMiles) && !(mode === 'TRANSIT' && measured.transfers > maxT)]));
  }
  return out;
}

/**
 * Pure: choose the routing destination and its precision. boardKind is 'feed'
 * or 'browser'. With no street address and cfg.requireStreetAddress === true
 * (Strict_Mode) the destination and precision are null for every board.
 */
function destinationFor(job, boardKind, cfg) {
  if (job.resolvedAddress) return { destination: job.resolvedAddress, precision: 'street', hasStreetAddress: true };
  if (job.address) return { destination: `${job.address}, ${job.location || ''}`.replace(/,\s*$/, ''), precision: 'street', hasStreetAddress: true };
  if (cfg && cfg.requireStreetAddress === true) return { destination: null, precision: null, hasStreetAddress: false };
  if (boardKind === 'feed') return { destination: job.location, precision: 'city-centroid', hasStreetAddress: false };
  return { destination: `${job.company}, ${job.location}`, precision: 'zip-centroid', hasStreetAddress: false };
}

/** judge() plus the rule that a city-centroid estimate is never "unreachable". */
function judgeDestination(cfg, measured, workplace, precision) {
  const judged = judge(cfg, measured, workplace);
  if (precision === 'city-centroid' && judged.reachable === false) {
    return {
      ...judged, reachable: null, needsAddress: true,
      reason: `Provisional: ${measured.minutes != null ? `${measured.minutes} min estimate` : judged.reason} to city center only; supply a street address with check_commute.js --set-address`,
    };
  }
  return judged;
}

/** Re-judge a stored commute record for a (newly confirmed) workplace type. No API call. */
function rejudge(cfg, commute, workplace) {
  if (!commute || commute.minutes == null) return commute;
  if (commute.precision === null) return commute; // Strict_Rejection
  const wp = WORKPLACES.includes(workplace) ? workplace : null;
  return { ...commute, ...judgeDestination(cfg, commute, wp, commute.precision) };
}

// ── Time helpers ──────────────────────────────────────────────────────────

function partsIn(tz, date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
  }).formatToParts(date).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, s: +p.second, weekday: p.weekday };
}

/** UTC instant for a wall-clock date/time in tz. */
function zonedToUtc(ymd, hhmm, tz) {
  const [y, m, d] = ymd.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  let guess = Date.UTC(y, m - 1, d, h, min);
  for (let i = 0; i < 2; i++) {
    const p = partsIn(tz, new Date(guess));
    const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
    guess += Date.UTC(y, m - 1, d, h, min) - asUtc;
  }
  return new Date(guess);
}

const ymdOf = dt => `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;

function fourthThursdayOfNov(year) {
  const first = new Date(Date.UTC(year, 10, 1)).getUTCDay(); // 0 = Sun
  return 1 + ((4 - first + 7) % 7) + 21;
}

/**
 * A typical weekday for traffic: the next Tue/Wed/Thu at least 2 days out,
 * avoiding fixed-date federal holidays, Thanksgiving week and Dec 22–Jan 2.
 */
function typicalWeekday(tz, now = new Date()) {
  const t = partsIn(tz, now);
  let dt = new Date(Date.UTC(t.y, t.m - 1, t.d));
  for (let i = 0; i < 40; i++) {
    dt = new Date(dt.getTime() + 86400000);
    if (i < 1) continue; // at least 2 days out
    const dow = dt.getUTCDay(), mo = dt.getUTCMonth() + 1, day = dt.getUTCDate();
    if (![2, 3, 4].includes(dow)) continue;
    const md = `${mo}-${day}`;
    if (['1-1', '6-19', '7-4', '11-11', '12-31'].includes(md)) continue;
    if ((mo === 12 && day >= 22) || (mo === 1 && day <= 2)) continue;
    const tg = fourthThursdayOfNov(dt.getUTCFullYear());
    if (mo === 11 && day >= tg - 3 && day <= tg + 1) continue;
    return ymdOf(dt);
  }
  return ymdOf(dt);
}

function localHHMM(tz, date) {
  const p = partsIn(tz, date);
  return `${String(p.h).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`;
}

module.exports = {
  WORKPLACES, perWorkplace, lenientMinutes, minutesFor, transfersLimit, workplaceOf,
  judge, destinationFor, judgeDestination, rejudge, zonedToUtc, typicalWeekday, localHHMM, partsIn,
};
