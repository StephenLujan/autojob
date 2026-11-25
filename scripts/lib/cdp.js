/**
 * Attach to the applicant's debug Chrome over CDP, with a useful error.
 *
 * A JavaScript alert()/confirm() that opens while no script is attached blocks
 * that tab, and every later connect times out until a person clicks the box
 * in the Chrome window. Tell the agent that, instead of "Chrome is down".
 */
async function connectCdp(chromium, ctx) {
  try {
    return await chromium.connectOverCDP(ctx.cdpUrl, { timeout: 15000 });
  } catch (e) {
    let running = false;
    try {
      const r = await fetch(`${ctx.cdpUrl}/json/version`, { signal: AbortSignal.timeout(1500) });
      running = r.ok;
    } catch {}
    const err = new Error(running
      ? `Chrome is running at ${ctx.cdpUrl} but a tab is not responding. Most likely a JavaScript alert/confirm box is open in ${ctx.id}'s Chrome window. Ask the user to click OK on it (or Cancel if it asks to confirm something unintended), then retry.`
      : `Cannot reach ${ctx.id}'s debug Chrome at ${ctx.cdpUrl}. Start it with: node scripts/launch_chrome.js`);
    err.detail = String(e.message).split('\n')[0];
    throw err;
  }
}

module.exports = { connectCdp };
