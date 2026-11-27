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

module.exports = { STOP_EXIT, LAYOUT_EXIT, stop, exitCodeFor };
