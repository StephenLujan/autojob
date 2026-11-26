/**
 * Resume text for one applicant:
 *
 *   resume_raw.txt  the text as extracted from the resume, untouched. PDF page
 *                   markers ("-- 1 of 2 --") are kept so page edges stay visible.
 *   resume.md       cleanText(raw), then structured by the agent with markdown
 *                   headings (applicant-setup.md, A.3). This is the file the agent
 *                   reads for experience, dates and wording.
 *
 * compareWords(raw, md) proves resume.md adds and drops nothing: it compares the
 * words of both files, ignoring case, punctuation, markdown symbols, line order
 * and page furniture (page markers, page numbers). Rejoining a word the PDF split
 * ("ef fi cient" -> "efficient") is allowed and reported.
 */
const fs = require('fs');

const PAGE_MARKER_RE = /^-- \d+ of \d+ --$/;
const PAGE_NUMBER_RE = /^(?:page\s*)?\d{1,3}(?:\s*(?:of|\/)\s*\d{1,3})?$|^[-–]\s*\d{1,3}\s*[-–]$/i;
const BULLET_RE = /^[●•▪◦■□◆◇►▸‣⁃∙·]\s*/;
const MD_BULLET_RE = /^[-*+]\s+/;
const HEADING_RE = /^#{1,6}\s+\S/;
const LIGATURES = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' };
// A line ending in one of these words almost always continues on the next line.
const JOIN_AFTER_WORDS = new Set(('a an the and or nor of to for in on at by with via from into onto as using including ' +
  'such than that which who whose their its our your my his her both either between across through within without ' +
  'over under per plus').split(' '));
// A line is only treated as wrapped when it runs close to the page's text width.
const WRAP_RATIO = 0.6;

function normalize(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ﬀﬁﬂﬃﬄﬅﬆ]/g, c => LIGATURES[c])
    .replace(/[\u200b\u200c\u200d\ufeff]/g, '')
    .replace(/\u00a0/g, ' ');
}

/**
 * The resume's lines without page furniture: pdf-parse page markers go, and so
 * does a lone page number ("2", "Page 2 of 3", "- 2 -") at the top or bottom of
 * a page. Pages are joined without a blank line, so text that runs across a page
 * break can be rejoined.
 */
function bodyLines(raw) {
  const pages = [[]];
  for (const line of normalize(raw).split('\n').map(l => l.replace(/\s+$/, ''))) {
    if (PAGE_MARKER_RE.test(line.trim())) pages.push([]);
    else pages[pages.length - 1].push(line);
  }
  const paged = pages.length > 1;
  const out = [];
  for (const page of pages) {
    let lines = trimBlankEdges(page);
    if (paged && lines.length && PAGE_NUMBER_RE.test(lines[0].trim())) lines = trimBlankEdges(lines.slice(1));
    if (paged && lines.length && PAGE_NUMBER_RE.test(lines[lines.length - 1].trim())) lines = trimBlankEdges(lines.slice(0, -1));
    out.push(...lines);
  }
  return out;
}

function trimBlankEdges(lines) {
  let a = 0, b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b);
}

/**
 * A line with tab-separated cells came from a multi-column layout. When every
 * cell is a bullet ("● A<TAB>● B"), each becomes its own line; otherwise the
 * cells stay on one line, separated by " | ".
 */
function splitCells(line) {
  if (!line.includes('\t')) return [line];
  const cells = line.split('\t').map(c => c.trim()).filter(Boolean);
  if (cells.length > 1 && cells.every(c => BULLET_RE.test(c))) return cells;
  return [cells.join(' | ')];
}

function shouldJoin(prev, cur, width) {
  if (!prev || !cur || HEADING_RE.test(prev)) return false;
  if (prev.length < width * WRAP_RATIO) return false;
  if (/^\S+@\S+\.\S+$/.test(cur) || /^(?:https?:\/\/|www\.)/i.test(cur)) return false;
  if (/^\p{Ll}/u.test(cur) || /^[)\]},;]/.test(cur)) return true;
  if (/[,;(/&+–—-]$/.test(prev)) return true;
  const last = (prev.match(/(\p{L}+)$/u) || [])[1];
  return !!last && JOIN_AFTER_WORDS.has(last.toLowerCase());
}

function joinLines(prev, cur) {
  return /\p{L}-$/u.test(prev) ? prev + cur : `${prev} ${cur}`;
}

/**
 * Mechanical cleanup of extracted resume text into the starting point for
 * resume.md. Changes layout only, never wording: page furniture removed,
 * bullet glyphs turned into "- ", multi-column lines split, lines that wrapped
 * at the page edge rejoined (conservatively: a missed join is left for the
 * agent, a wrong join would merge two entries).
 */
function cleanText(raw) {
  const lines = bodyLines(raw).flatMap(splitCells).map(l => l.trim().replace(/ {2,}/g, ' '));
  const width = Math.max(0, ...bodyLines(raw).filter(l => !l.includes('\t')).map(l => l.trim().length));
  const out = [];
  let pendingBullet = false;
  for (const line of lines) {
    if (!line) { out.push(''); pendingBullet = false; continue; }
    let text = line;
    let bullet = false;
    if (BULLET_RE.test(text)) {
      text = text.replace(BULLET_RE, '');
      if (!text) { pendingBullet = true; continue; } // glyph alone on its line: the text follows
      bullet = true;
    } else if (pendingBullet || MD_BULLET_RE.test(text)) {
      text = text.replace(MD_BULLET_RE, '');
      bullet = true;
    }
    pendingBullet = false;
    const prev = out[out.length - 1];
    if (!bullet && shouldJoin(prev, text, width)) out[out.length - 1] = joinLines(prev, text);
    else out.push(bullet ? `- ${text}` : text);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/** Words with their line numbers (1-based): lowercase letters/digits runs. */
function words(text) {
  const out = [];
  String(text).normalize('NFKC').toLowerCase().split('\n').forEach((line, i) => {
    for (const w of line.match(/[\p{L}\p{N}]+/gu) || []) out.push({ w, line: i + 1 });
  });
  return out;
}

function counts(list) {
  const m = new Map();
  for (const { w } of list) m.set(w, (m.get(w) || 0) + 1);
  return m;
}

/** Words in `a` beyond their count in `b`: Map word -> extra count. */
function excess(a, b) {
  const m = new Map();
  for (const [w, n] of a) if (n > (b.get(w) || 0)) m.set(w, n - (b.get(w) || 0));
  return m;
}

/**
 * Explain each word in `extra` as 2-4 consecutive words of `seq` that are all
 * in `spare` (a word the PDF split, rejoined; or the reverse). Mutates both maps.
 */
function explainJoins(extra, spare, seq, arrow) {
  const found = [];
  for (const [w, n] of [...extra]) {
    for (let k = 0; k < n; k++) {
      let hit = null;
      for (let i = 0; i < seq.length && !hit; i++) {
        let s = '';
        for (let len = 1; len <= 4 && i + len <= seq.length; len++) {
          s += seq[i + len - 1].w;
          if (s.length > w.length || !w.startsWith(s)) break;
          if (len > 1 && s === w) {
            const parts = seq.slice(i, i + len).map(x => x.w);
            const need = counts(parts.map(p => ({ w: p })));
            if ([...need].every(([p, c]) => (spare.get(p) || 0) >= c)) hit = parts;
            break;
          }
        }
      }
      if (!hit) break;
      for (const p of hit) { spare.set(p, spare.get(p) - 1); if (!spare.get(p)) spare.delete(p); }
      extra.set(w, extra.get(w) - 1);
      if (!extra.get(w)) extra.delete(w);
      found.push(arrow(hit, w));
    }
  }
  return found;
}

/**
 * Compare resume.md with resume_raw.txt word by word.
 * Returns { ok, added: [{ word, count, line }], removed: [{ word, count, line }], joined: [...] }:
 *   added    words in resume.md that aren't in the resume (line = first line in resume.md)
 *   removed  resume words missing from resume.md (line = first line in resume_raw.txt)
 *   joined   split words that were rejoined, or merged words that were split (allowed)
 */
function compareWords(raw, md) {
  const rawWords = words(bodyLines(raw).join('\n'));
  const rawLines = words(normalize(raw)); // for line numbers in resume_raw.txt itself
  const mdWords = words(md);
  const rawCount = counts(rawWords);
  const mdCount = counts(mdWords);
  const added = excess(mdCount, rawCount);
  const removed = excess(rawCount, mdCount);
  const joined = [
    ...explainJoins(added, removed, rawWords, (parts, w) => `${parts.join(' ')} -> ${w}`),
    ...explainJoins(removed, added, mdWords, (parts, w) => `${w} -> ${parts.join(' ')}`),
  ];
  const firstLine = (list, w) => (list.find(x => x.w === w) || {}).line || null;
  const report = (m, list) => [...m].map(([word, count]) => ({ word, count, line: firstLine(list, word) }))
    .sort((a, b) => (a.line || 0) - (b.line || 0));
  const a = report(added, mdWords);
  const r = report(removed, rawLines);
  return { ok: a.length === 0 && r.length === 0, added: a, removed: r, joined };
}

function countHeadings(md) {
  return String(md).split(/\r?\n/).filter(l => HEADING_RE.test(l)).length;
}

/** Problems with an applicant's resume files, for `applicant.js show`. */
function resumeProblems(paths) {
  if (!fs.existsSync(paths.resumeMd)) {
    const legacy = fs.existsSync(paths.resumeLegacy) ? ' resume_text.txt is the old name and is no longer read.' : '';
    return [`resume.md missing (run: node scripts/extract_resume.js).${legacy}`];
  }
  if (!fs.existsSync(paths.resumeRaw)) return ['resume_raw.txt missing, so resume.md can\'t be checked (run: node scripts/extract_resume.js)'];
  const md = fs.readFileSync(paths.resumeMd, 'utf8');
  const problems = [];
  if (!countHeadings(md)) problems.push('resume.md has no headings yet. Structure it as in applicant-setup.md A.3.');
  const cmp = compareWords(fs.readFileSync(paths.resumeRaw, 'utf8'), md);
  if (!cmp.ok) {
    const list = xs => xs.slice(0, 8).map(x => x.word).join(', ') + (xs.length > 8 ? ', ...' : '');
    problems.push('resume.md doesn\'t match the resume' +
      (cmp.added.length ? `; words not on the resume: ${list(cmp.added)}` : '') +
      (cmp.removed.length ? `; resume words missing: ${list(cmp.removed)}` : '') +
      ' (details: node scripts/extract_resume.js --check)');
  }
  return problems;
}

module.exports = { bodyLines, splitCells, cleanText, words, compareWords, countHeadings, resumeProblems };
