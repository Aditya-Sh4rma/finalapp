/* AdsGram integration — the ONLY file to touch when the ad account is ready.
 *
 * Set ADSGRAM_BLOCK_ID to the Reward block id from partner.adsgram.ai.
 * Keep debug false in production. The server issues a one-time claim token
 * before show() and grants the spin only after a successful claim.
 */

export const ADSGRAM_BLOCK_ID = ''; // e.g. "12345"
const SDK_URL = 'https://sad.adsgram.ai/js/sad.min.js';

let sdkPromise = null;
let controller = null;

export function adsConfigured() {
  return !!String(ADSGRAM_BLOCK_ID || '').trim();
}

function loadSdk() {
  if (window.Adsgram) return Promise.resolve(window.Adsgram);
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.async = true;
    script.onload = () => {
      if (window.Adsgram) resolve(window.Adsgram);
      else reject(new Error('ADS_SDK_MISSING'));
    };
    script.onerror = () => reject(new Error('ADS_SDK_FAILED'));
    document.head.append(script);
  }).catch((err) => {
    sdkPromise = null;
    throw err;
  });
  return sdkPromise;
}

function getController(Adsgram) {
  if (controller) return controller;
  controller = Adsgram.init({
    blockId: String(ADSGRAM_BLOCK_ID).trim(),
    debug: false,
  });
  return controller;
}

/* Resolves { ok, reason }. Never grants anything on its own. */
export async function showRewardedAd() {
  if (!adsConfigured()) return { ok: false, reason: 'not_configured' };
  try {
    const Adsgram = await loadSdk();
    const result = await getController(Adsgram).show();
    // AdsGram resolves after a completed Reward ad. Some SDK builds return
    // no payload at all, so only an explicit done=false is a failure.
    if (result && result.done === false) {
      return { ok: false, reason: 'not_completed' };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      reason: String((err && (err.description || err.message)) || 'failed'),
    };
  }
}
