/**
 * Route cache for check_commute.js: a route measured in the last 30 days is reused
 * instead of a new Google Routes request.
 *
 * File: paths.routeCache (applicants/<id>/jobs/route-cache.json), { <key>: { at, result } }.
 * Key: sha256 of mode | origin | destination | arriveBy | timeZone | routing preference.
 * The trip date is not in the key, so a weekly run reuses last week's routes.
 * Errors are never cached.
 *
 *   const { route, stats } = wrap(routeFn, { paths, cfg, refresh, now });
 *   await route(destination, cfg)   // cached or fresh; stats = { hits, calls }
 *   peek(paths, destination, cfg, now) -> true when a fresh entry exists (no request)
 */
const crypto = require('crypto');
const path = require('path');
const { readJson, writeJson } = require('./jobstore');
const C = require('./commute');

const TTL_MS = 30 * 24 * 60 * 60 * 1000;

const fileOf = paths => paths.routeCache || path.join(paths.jobsDir || path.join(paths.dir, 'jobs'), 'route-cache.json');
const nowMs = now => typeof now === 'function' ? now() : now != null ? Number(now) : Date.now();
const modeOf = cfg => String((cfg && cfg.mode) || 'TRANSIT').toUpperCase();

/** What check_commute.js asks Google for beyond the places and the time (see its route()). */
function routingPreference(cfg) {
  const mode = modeOf(cfg);
  if (mode === 'TRANSIT') return 'FEWER_TRANSFERS';
  if (mode === 'DRIVE') {
    // Traffic-aware trips leave arriveBy minus the most lenient limit, so that lead is part of the request.
    return cfg && cfg.arriveBy ? `TRAFFIC_AWARE@${C.lenientMinutes(cfg) || 60}` : 'TRAFFIC_UNAWARE';
  }
  return cfg && cfg.arriveBy ? `DEPART@${C.lenientMinutes(cfg) || 60}` : '';
}

/** 'traffic-aware' for DRIVE with arriveBy (a higher Routes billing tier), else 'basic'. */
function billingTier(cfg) {
  return modeOf(cfg) === 'DRIVE' && cfg && cfg.arriveBy ? 'traffic-aware' : 'basic';
}

function keyOf(destination, cfg) {
  const tz = (cfg && cfg.timeZone) || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parts = [modeOf(cfg), (cfg && cfg.origin) || '', destination || '', (cfg && cfg.arriveBy) || '', tz, routingPreference(cfg)];
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex');
}

const load = paths => readJson(fileOf(paths), {}) || {};
const fresh = (entry, now) => !!entry && Number.isFinite(Date.parse(entry.at)) && nowMs(now) - Date.parse(entry.at) < TTL_MS;

/** Drop expired entries and write the cache. */
function save(paths, cache, now) {
  const kept = Object.fromEntries(Object.entries(cache).filter(([, e]) => fresh(e, now)));
  writeJson(fileOf(paths), kept);
}

function peek(paths, destination, cfg, now) {
  return fresh(load(paths)[keyOf(destination, cfg)], now);
}

function wrap(routeFn, { paths, cfg, refresh = false, now } = {}) {
  const stats = { hits: 0, calls: 0 };
  let cache = null;
  async function route(destination, callCfg = cfg) {
    if (!cache) cache = load(paths);
    const key = keyOf(destination, callCfg);
    if (!refresh && fresh(cache[key], now)) {
      stats.hits++;
      return { ...cache[key].result, fromCache: cache[key].at };
    }
    stats.calls++;
    const result = await routeFn(destination, callCfg);
    cache[key] = { at: new Date(nowMs(now)).toISOString(), result };
    save(paths, cache, now);
    return result;
  }
  return { route, stats };
}

module.exports = { TTL_MS, fileOf, keyOf, routingPreference, billingTier, peek, wrap };
