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

/**
 * Pure part of windowCheck: is `profilePath` (chrome://version's "Profile Path",
 * <user-data-dir>/<profile name>) inside the applicant's own Chrome profile folder?
 * -> { ok, detail }.
 */
function profileMatch(profilePath, chromeProfile, platform = process.platform) {
  const path = require('path');
  if (!profilePath) return { ok: false, detail: 'could not read the profile path from chrome://version' };
  const real = p => { try { return require('fs').realpathSync(p); } catch { return path.resolve(p); } };
  const fold = p => (platform === 'win32' ? p.toLowerCase() : p);
  const userDataDir = fold(real(path.dirname(profilePath.trim())));
  const want = fold(real(chromeProfile));
  return userDataDir === want
    ? { ok: true, detail: 'the Chrome on this port runs from the applicant\'s own profile folder' }
    : { ok: false, detail: 'the Chrome on this port runs from a different profile folder' };
}

/** chrome://version's "Profile Path", read in a background tab that is closed again. */
async function profilePathOf(browser) {
  const context = browser.contexts()[0];
  const cdp = await browser.newBrowserCDPSession();
  const { targetId } = await cdp.send('Target.createTarget', { url: 'chrome://version', background: true });
  try {
    let page = null;
    for (let i = 0; i < 50 && !page; i++) {
      page = context.pages().find(p => { try { return p.url().startsWith('chrome://version'); } catch { return false; } }) || null;
      if (!page) await new Promise(r => setTimeout(r, 100));
    }
    if (!page) return '';
    await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
    return await page.evaluate(() => {
      const el = document.getElementById('profile_path');
      if (el) return el.innerText.trim();
      const m = /Profile Path\s+(.+)/.exec(document.body.innerText || '');
      return m ? m[1].trim() : '';
    });
  } finally {
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
  }
}

/**
 * Is the Chrome on the applicant's CDP port running from the applicant's own
 * profile folder (ctx.paths.chromeProfile)? Asks that Chrome for chrome://version's
 * profile path. The caller holds the CDP lock. -> { ok, running, detail }.
 */
async function windowCheck(ctx, { chromium = require('playwright').chromium } = {}) {
  let browser;
  try { browser = await chromium.connectOverCDP(ctx.cdpUrl, { timeout: 15000 }); }
  catch { return { ok: false, running: false, detail: `nothing answers at ${ctx.cdpUrl}` }; }
  try {
    const profilePath = await profilePathOf(browser).catch(() => '');
    return { running: true, ...profileMatch(profilePath, ctx.paths.chromeProfile) };
  } finally {
    await browser.close().catch(() => {});
  }
}

/**
 * The tab batch scripts (resolve_addresses.js, verify_shortlist.js) navigate: the last open
 * http(s) tab that is not chrome:, chrome-extension:, blob:, devtools: or a recaptcha/gstatic
 * frame; else the last open tab; else null.
 */
function pickPage(context) {
  const isJunk = u => !u || /^(chrome|chrome-extension|blob|devtools):/.test(u) || /recaptcha|gstatic/i.test(u);
  const cands = context.pages().filter(p => { try { return !p.isClosed(); } catch { return false; } });
  const real = cands.filter(p => { let u = ''; try { u = p.url(); } catch {} return !isJunk(u) && /^https?:/.test(u); });
  const list = real.length ? real : cands;
  return list[list.length - 1] || null;
}

module.exports = { connectCdp, profileMatch, windowCheck, pickPage };
