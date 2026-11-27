/**
 * Page-load pacing for batch scripts.
 *
 * Each board module sets pageDelayMs: [min, max]. PAGE_DELAY_MIN_MS and
 * PAGE_DELAY_MAX_MS (in .env) can only slow pacing: they never take a delay
 * below the board's minimum, because faster loads trip anti-bot walls.
 */

/** [min, max] milliseconds for this board, with env overrides clamped to the board minimum. */
function delayRange(board, env = process.env) {
  const [boardMin, boardMax] = board.pageDelayMs;
  const min = Math.max(boardMin, Number(env.PAGE_DELAY_MIN_MS) || 0);
  const max = Math.max(min, Number(env.PAGE_DELAY_MAX_MS) || boardMax);
  return [min, max];
}

/** A random delay in [min, max) for this board. */
function jitterMs(board, env = process.env, rand = Math.random) {
  const [min, max] = delayRange(board, env);
  return Math.floor(min + rand() * (max - min));
}

module.exports = { delayRange, jitterMs };
