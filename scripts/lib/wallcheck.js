/**
 * Anti-bot wall detection that tolerates a self-clearing screen (e.g. Cloudflare's
 * "Just a moment"). A wall counts only when board.blockedText matches the page title or the
 * first HEAD_CHARS of the body text, and still matches after one more read WALL_RECHECK_MS
 * later. The recheck never reloads or navigates (a reload costs page budget).
 */
const WALL_RECHECK_MS = 9000;     // wait before the one re-read
const HEAD_CHARS = 300;           // how much of the body text is tested and quoted
const delay = ms => new Promise(r => setTimeout(r, ms));
const recheckMs = () => {
  const n = Number(process.env.AUTOJOB_WALL_RECHECK_MS);
  return Number.isFinite(n) && n >= 0 && process.env.AUTOJOB_WALL_RECHECK_MS !== undefined && process.env.AUTOJOB_WALL_RECHECK_MS !== '' ? n : WALL_RECHECK_MS;
};
/** A short quote with emails and long digit runs removed. */
function cleanSnippet(s) {
  return String(s || '').replace(/\s+/g, ' ').replace(/[^\s@]+@[^\s@]+/g, '[email]').replace(/\d[\d\s().-]{6,}\d/g, '[number]').trim().slice(0, HEAD_CHARS);
}
/** { phrase, snippet } when board.blockedText matches the title or the body's first chars, else null. */
function matchWall(board, title, text) {
  const head = `${title || ''}\n${String(text || '').slice(0, HEAD_CHARS)}`;
  const re = board.blockedText;
  const m = re && (re.lastIndex = 0, re.exec(head));
  return m ? { phrase: m[0].toLowerCase(), snippet: cleanSnippet(head) } : null;
}
/**
 * `read()` returns { title, text }; `first` is an optional reading already taken. Returns the
 * evidence { phrase, snippet } if the wall is still there after the wait, else null.
 */
async function confirmWall(board, read, first) {
  const a = first || await read();
  if (!matchWall(board, a.title, a.text)) return null;
  await delay(recheckMs());
  const b = await read();
  return matchWall(board, b.title, b.text);
}
module.exports = { WALL_RECHECK_MS, HEAD_CHARS, matchWall, confirmWall, cleanSnippet };
