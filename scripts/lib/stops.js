/**
 * Stop results: a script's deliberate refusal, as opposed to an error.
 *
 *   { ok: false, stop: '<code>', error: '<plain sentence>',
 *     personMustDo?: '<one sentence>', until?: '<ISO time>' }
 *
 * Scripts exit with STOP_EXIT (3) for a stop and LAYOUT_EXIT (4) for
 * stop: 'layout-changed', so a caller can tell "refused on purpose" from
 * "crashed". Other ok:false results keep their usual exit codes.
 */
const STOP_EXIT = 3;
const LAYOUT_EXIT = 4;

function stop(code, error, extra = {}) {
  return { ok: false, stop: code, error, ...extra };
}

/** 3 or 4 for a stop result; null for anything else (leave the exit code alone). */
function exitCodeFor(result) {
  if (!result || result.ok !== false || !result.stop) return null;
  return result.stop === 'layout-changed' ? LAYOUT_EXIT : STOP_EXIT;
}

/** Stop 'layout-changed' for a board whose pages no longer match its module (exit 4). */
function layoutChanged(board, extra = {}) {
  return stop('layout-changed',
    `The ${board.name} page layout changed. A developer must update scripts/boards/${board.id}.js (adding-a-job-board.md). Don't improvise selectors.`,
    { board: board.id, ...extra });
}
module.exports = { STOP_EXIT, LAYOUT_EXIT, stop, exitCodeFor, layoutChanged };
