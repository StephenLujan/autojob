/**
 * The dated shortlist file (jobs/shortlist-YYYY-MM-DD.md), written from tracker
 * data by `node scripts/jobs.js shortlist-file`.
 *
 * Sections:
 *   Shortlisted             jobs with shortlistDate = the date, by shortlistRank.
 *                           Status is the first column and every row has the jobId,
 *                           so jobstore.updateShortlistRow can rewrite the Status cell.
 *   Reachable but weak fit  `new` jobs with a verified workplace and a fit note,
 *                           reachable by the commute rule (or remote), not shortlisted.
 *   Dropped, with reasons   jobs that became skipped, expired or failed-abandoned that day.
 */
const fs = require('fs');
const path = require('path');
const S = require('./jobstore');
const { localDate } = require('./applicant');

const DROPPED = new Set(['skipped', 'expired', 'failed-abandoned']);
const SHORTLIST_COLUMNS = ['Status', '#', 'Job', 'Company', 'Board', 'Workplace', 'Pay', 'Commute', 'Address', 'Fit', 'Link', 'jobId'];
const WEAK_COLUMNS = ['Job', 'Company', 'Board', 'Pay', 'Commute', 'Why flagged', 'Link'];

const fileFor = (paths, date) => path.join(paths.jobsDir, `shortlist-${date}.md`);

/** A table cell: one line, no bare pipes. */
const cell = v => String(v == null ? '' : v).replace(/\s*\r?\n\s*/g, ' ').replace(/\|/g, '\\|').trim();
const row = cells => `| ${cells.map(cell).join(' | ')} |`;
const header = cols => [row(cols), `|${cols.map(() => '---').join('|')}|`];

const isRemote = j => j.workplace === 'remote' || /^\s*remote\b/i.test(j.location || '');
const dayOf = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? null : localDate(d); };

function statusCell(j) {
  const st = S.statusOf(j);
  const day = S.CLOSED.has(st) && j.statusDate ? dayOf(j.statusDate) : null;
  return day ? `${st} ${day}` : st;
}

function commuteCell(j) {
  if (isRemote(j)) return 'n/a (remote)';
  const c = j.commute;
  if (!c) return 'unchecked';
  if (c.reachable === true) {
    const transfers = c.mode === 'TRANSIT' && c.transfers != null ? `, ${c.transfers} transfer${c.transfers === 1 ? '' : 's'}` : '';
    const precision = c.precision && c.precision !== 'street' ? ` (${c.precision}, provisional)` : '';
    return `${c.minutes} min${transfers}${c.lines ? `, ${c.lines}` : ''}${precision}`;
  }
  if (c.reachable === false) return `not reachable: ${c.reason || 'over the limit'}`;
  return `unknown: ${c.reason || 'not checked'}`;
}

const addressCell = j => isRemote(j) ? 'n/a' : (j.resolvedAddress || j.address || j.location || '');
const linkCell = j => j.url ? `[open](${j.url})` : '';

/** Board ids for the header: profile.search.boards, then feed boards that have tracked jobs. */
function boardList(searchBoards, jobs, isFeed = () => false) {
  const list = Array.isArray(searchBoards) ? [...searchBoards] : [];
  for (const j of jobs || []) if (j.board && isFeed(j.board) && !list.includes(j.board)) list.push(j.board);
  return list;
}

/** The three sections' jobs for a date. */
function select(jobs, date) {
  const uniq = S.uniqueJobs(jobs || []);
  const shortlisted = uniq.filter(j => j.shortlistDate === date)
    .sort((a, b) => (a.shortlistRank ?? 999) - (b.shortlistRank ?? 999));
  const weak = uniq.filter(j => S.statusOf(j) === 'new' && j.workplace && j.workplace !== 'unknown' && j.fitNote &&
    (isRemote(j) || (j.commute && j.commute.reachable === true)) && j.shortlistDate !== date);
  const dropped = uniq.filter(j => DROPPED.has(S.statusOf(j)) && j.statusDate && dayOf(j.statusDate) === date);
  return { shortlisted, weak, dropped };
}

/**
 * The markdown text. opts: { date, applicant, boards: [ids], rule: 'TRANSIT, ≤60 min, ...' | null
 * (null = commute filter off), summary, jobs }.
 */
function render({ date, applicant, boards = [], rule = null, summary = '', jobs = [] }) {
  const { shortlisted, weak, dropped } = select(jobs, date);
  const lines = [`# Job Shortlist: ${date} (${applicant})`];
  lines.push(`Boards: ${boards.length ? boards.join(', ') : '(none)'}. Commute rule: ${rule ? `${rule}, street-verified` : 'off'}.`);
  if (summary) lines.push(`> ${cell(summary)}`);
  lines.push('', '## Shortlisted');
  if (shortlisted.length) {
    lines.push(...header(SHORTLIST_COLUMNS));
    shortlisted.forEach((j, i) => lines.push(row([
      statusCell(j), j.shortlistRank ?? i + 1, `**${cell(j.title)}**`, j.company, j.board, j.workplace || 'unverified',
      j.salary || '', commuteCell(j), addressCell(j), j.fitNote || '', linkCell(j), j.jobId,
    ])));
  } else lines.push('None.');
  lines.push('', '## Reachable but weak fit (not recommended)');
  if (weak.length) {
    lines.push(...header(WEAK_COLUMNS));
    for (const j of weak) lines.push(row([j.title, j.company, j.board, j.salary || '', commuteCell(j), j.fitNote, linkCell(j)]));
  } else lines.push('None.');
  lines.push('', '## Dropped, with reasons');
  if (dropped.length) {
    for (const j of dropped) {
      lines.push(`- ${cell(j.title)} @ ${cell(j.company)} (${j.board}, ${j.jobId}): ${S.statusOf(j)}${j.statusNote ? `, ${cell(j.statusNote)}` : ', no reason recorded'}`);
    }
  } else lines.push('None.');
  return lines.join('\n') + '\n';
}

/**
 * Write the file. Refuses an existing file unless replace is true.
 * -> { ok: true, file, counts } | { ok: false, error, file }
 */
function write(paths, opts, { replace = false } = {}) {
  const date = opts.date || localDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: `--date must look like YYYY-MM-DD (got "${date}").` };
  const file = fileFor(paths, date);
  if (fs.existsSync(file) && !replace) {
    return { ok: false, file, error: `${path.basename(file)} already exists. Add --replace to write it again from the tracker (hand edits in it are lost).` };
  }
  const text = render({ ...opts, date });
  fs.mkdirSync(paths.jobsDir, { recursive: true });
  fs.writeFileSync(file, text);
  const { shortlisted, weak, dropped } = select(opts.jobs, date);
  return { ok: true, file, counts: { shortlisted: shortlisted.length, weakFit: weak.length, dropped: dropped.length } };
}

module.exports = { SHORTLIST_COLUMNS, WEAK_COLUMNS, fileFor, boardList, select, render, write, commuteCell };
