/**
 * Years of paid experience with one skill, from the workHistory dates of the jobs
 * that used it (applicant-setup.md A.4).
 *
 *   skillYears(workHistory, [0, 2], today) ->
 *     { years: 5, months: 61, lastUsed: '2024-07', text: '2019-03 to 2021-06 plus 2021-09 to 2024-07 = 5 years 1 month, so 5' }
 *
 * Rules, so the years are never overstated:
 *   - overlapping jobs count once (the ranges are merged);
 *   - 'present' is this month;
 *   - a year-only start ('2019') counts from December of that year, and a year-only end
 *     until January of that year; the text says so;
 *   - months are whole months, end minus start; years round down.
 */
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const YEAR_RE = /^(\d{4})$/;

const monthIndex = (y, m) => y * 12 + (m - 1);
const label = i => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** -> { index, yearOnly, present } for a workHistory date; side 'start' | 'end'. */
function parseDate(value, side, today) {
  const v = String(value == null ? '' : value).trim();
  if (side === 'end' && /^present$/i.test(v)) return { index: monthIndex(today.getFullYear(), today.getMonth() + 1), present: true };
  let m = MONTH_RE.exec(v);
  if (m) {
    const month = Number(m[2]);
    if (month < 1 || month > 12) throw new Error(`"${v}" is not a valid month`);
    return { index: monthIndex(Number(m[1]), month) };
  }
  m = YEAR_RE.exec(v);
  if (m) return { index: monthIndex(Number(m[1]), side === 'start' ? 12 : 1), yearOnly: true };
  throw new Error(`${side} "${v}" must be 'YYYY-MM', 'YYYY'${side === 'end' ? " or 'present'" : ''}`);
}

/** Merge [start, end) ranges that overlap or touch. */
function merge(ranges) {
  const sorted = ranges.filter(r => r.end > r.start).sort((a, b) => a.start - b.start);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) {
      if (r.end > last.end) { last.end = r.end; last.present = r.present; }
    } else out.push({ ...r });
  }
  return out;
}

function skillYears(workHistory, jobIndexes, today = new Date()) {
  if (!Array.isArray(workHistory)) throw new Error('workHistory must be an array');
  if (!Array.isArray(jobIndexes) || !jobIndexes.length) throw new Error('Name at least one job by its workHistory index (0 = most recent)');
  let yearOnly = false;
  let latest = null;
  const ranges = jobIndexes.map(i => {
    const job = workHistory[i];
    if (!Number.isInteger(i) || !job) throw new Error(`No job at workHistory index ${i} (there are ${workHistory.length})`);
    const s = parseDate(job.start, 'start', today);
    const e = parseDate(job.end, 'end', today);
    yearOnly = yearOnly || !!s.yearOnly || !!e.yearOnly;
    if (!latest || e.present || (!latest.present && e.index > latest.index)) latest = { ...e, raw: e.present ? 'present' : String(job.end).trim() };
    return { start: s.index, end: e.index, present: !!e.present };
  });
  const merged = merge(ranges);
  const months = merged.reduce((n, r) => n + (r.end - r.start), 0);
  const years = Math.floor(months / 12);
  const parts = merged.map(r => `${label(r.start)} to ${r.present ? 'present' : label(r.end)}`);
  const rest = months % 12;
  const span = `${plural(years, 'year')}${rest ? ` ${plural(rest, 'month')}` : ''}`;
  let text = `${parts.length ? parts.join(' plus ') : 'no time'} = ${span}, so ${years}`;
  if (yearOnly) text += ' (a year-only start counts from December and a year-only end until January, so the years are not overstated)';
  return { years, months, lastUsed: latest ? latest.raw : null, text };
}

module.exports = { skillYears, parseDate, merge };
