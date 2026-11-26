function tgApp() {
  return (window.Telegram && window.Telegram.WebApp) || null;
}

function launchInitData() {
  return window.__WR_TG_INIT_DATA || '';
}

export function initData() {
  const app = tgApp();
  return (app && app.initData) || launchInitData() || '';
}

export function isTelegram() {
  return !!initData();
}

/* Browsers cannot set an Authorization header on new WebSocket(). Send the
   signed initData as a base64url subprotocol instead so it never appears in
   the URL, access logs or browser history. The server selects only "tma" in
   the handshake response, so the credential is not echoed back. */
export function wsAuthProtocols() {
  const data = initData();
  if (!data) return null;
  const bytes = new TextEncoder().encode(data);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  const token = btoa(binary)
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return ['tma', 'auth.' + token];
}

/* Deep-link payload from https://t.me/<bot>/<app>?startapp=VALUE.
   Telegram exposes it as initDataUnsafe.start_param and also appends
   tgWebAppStartParam to the launch URL. Browser/dev launches may pass
   ?startapp=VALUE directly. */
export function startParam() {
  const app = tgApp();
  try {
    const fromApp = app && app.initDataUnsafe && app.initDataUnsafe.start_param;
    if (fromApp) return String(fromApp);
  } catch (_) {}
  try {
    const qs = new URLSearchParams(location.search);
    const fromUrl = qs.get('tgWebAppStartParam') || qs.get('startapp');
    if (fromUrl) return String(fromUrl);
    const hashQuery = (location.hash || '').split('?')[1] || '';
    const hq = new URLSearchParams(hashQuery);
    return String(hq.get('tgWebAppStartParam') || hq.get('startapp') || '');
  } catch (_) {
    return '';
  }
}

/* Telegram injects a native bridge before/while the SDK loads. If the SDK
   request is blocked, this still tells us we are inside Telegram so we can
   wait briefly and then show a useful recovery screen. */
export function looksLikeTelegram() {
  return !!(
    window.TelegramWebviewProxy
    || (window.external && 'notify' in window.external)
  );
}

export function waitForTelegram(timeout = 2000) {
  if (isTelegram()) return Promise.resolve(true);
  if (!looksLikeTelegram()) return Promise.resolve(false);
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      if (isTelegram()) return resolve(true);
      if (Date.now() - started >= timeout) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
}

/* native Telegram chrome follows the app theme (dark bars on dark
   themes, paper bars on light themes) */
const CHROME = {
  sakura: ['#0E0D12', '#0E0D12'],
  dark: ['#0E0D12', '#0E0D12'],
  oni: ['#0B0B18', '#0B0B18'],
  kitsune: ['#100C08', '#100C08'],
  platinum: ['#0A0A0A', '#0A0A0A'],
  ivory: ['#F6F1E7', '#F6F1E7'],
  light: ['#F6F1E7', '#F6F1E7'],
  soda: ['#EAF6F1', '#EAF6F1'],
};

export function syncChrome(themeId) {
  const [header, bg] = CHROME[themeId] || CHROME.sakura;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', bg);
  const app = tgApp();
  if (!app) return;
  try {
    app.setHeaderColor(header);
    app.setBackgroundColor(bg);
    if (app.setBottomBarColor) {
      app.setBottomBarColor(themeId === 'platinum' ? '#161616' : bg);
    }
  } catch (_) {}
}

export function init() {
  const app = tgApp();
  if (!app) return;
  try {
    app.ready();
    app.expand();
    let t = 'sakura';
    try { t = localStorage.getItem('wr_theme') || 'sakura'; } catch (_) {}
    if (t === 'dark') t = 'sakura';
    if (t === 'light') t = 'ivory';
    syncChrome(t);
    if (app.disableVerticalSwipes) app.disableVerticalSwipes();
  } catch (e) {
    console.warn('Telegram init warning', e);
  }
}

let routerBackHandler = null;

/* Telegram's native BackButton is the reliable hardware/gesture back path
   inside the Mini App. Browser history alone is often swallowed by the
   Telegram host. */
export function setBackButton(visible, handler = null) {
  const app = tgApp();
  if (!app || !app.BackButton) return;
  try {
    if (routerBackHandler) {
      app.BackButton.offClick(routerBackHandler);
      routerBackHandler = null;
    }
    if (visible && typeof handler === 'function') {
      routerBackHandler = handler;
      app.BackButton.onClick(routerBackHandler);
      app.BackButton.show();
    } else {
      app.BackButton.hide();
    }
  } catch (_) {}
}

export function haptic(type = 'light') {
  const app = tgApp();
  try {
    if (!app || !app.HapticFeedback) return;
    if (['error', 'success', 'warning'].includes(type)) {
      app.HapticFeedback.notificationOccurred(type);
    } else {
      app.HapticFeedback.impactOccurred(type);
    }
  } catch (_) {}
}

/* ============================================================
   TELEGRAM FULLSCREEN (Bot API 7.7+)
   Ye "Miniapp" header HIDE karta hai — wahi jo dusri music
   app karti hai. Sirf Fullsize/Fullscreen launch mode wali
   apps me kaam karta hai (tumhari Fullsize hai ✅).
   Purane Telegram clients pe request chupchap ignore —
   kabhi crash/error nahi.
   ============================================================ */

/* capability check — purana client? */
export function supportsTgFullscreen() {
  const app = tgApp();
  return !!(app && typeof app.requestFullscreen === 'function');
}

/* abhi fullscreen me hai? */
export function isTgFullscreen() {
  const app = tgApp();
  return !!(app && app.isFullscreen);
}

/* on=true  -> header hide (fullscreen)
   on=false -> header wapas (exit fullscreen)
   Returns: true agar call hua, false agar unsupported/failed */
export function tgFullscreen(on) {
  const app = tgApp();
  if (!app || typeof app.requestFullscreen !== 'function') return false;
  try {
    if (on && !app.isFullscreen) {
      const r = app.requestFullscreen();
      /* kuch versions promise return karte hain, kuch void —
         dono handle (unhandled rejection se bachne ke liye) */
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } else if (!on && app.isFullscreen) {
      const r = app.exitFullscreen();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    }
    return true;
  } catch (_) {
    return false;
  }
}

/* user Telegram gesture/header se fullscreen toggle kare to
   notify — state sync ke liye. Unsubscribe function return hota hai. */
export function onTgFullscreenChange(cb) {
  const app = tgApp();
  if (!app || typeof app.onEvent !== 'function') return () => {};
  try {
    app.onEvent('fullscreenChanged', cb);
    return () => {
      try { app.offEvent('fullscreenChanged', cb); } catch (_) {}
    };
  } catch (_) {
    return () => {};
  }
}

/* ============================================================
   TELEGRAM BACK BUTTON — Android hardware back
   Telegram back ko intercept karta hai — bina iske back press
   miniapp BAND kar deta hai. Bind karne pe JS handler me aata hai.
   Returns: unbind function (cleanup me call karo).
   ============================================================ */
export function bindBackButton(handler) {
  const app = tgApp();
  if (!app || !app.BackButton || typeof app.BackButton.onClick !== 'function') {
    return () => {};
  }
  try {
    app.BackButton.onClick(handler);
    app.BackButton.show();
    return () => {
      try { app.BackButton.offClick(handler); } catch (_) {}
      try { app.BackButton.hide(); } catch (_) {}
    };
  } catch (_) {
    return () => {};
  }
}

/* Open a Telegram Stars invoice. Resolves 'paid' | 'cancelled' | 'failed' |
   'pending' | 'unsupported'. The status is only a hint — the caller must
   verify Premium with the server before showing anything. */
export function openInvoice(url) {
  return new Promise((resolve) => {
    const app = tgApp();
    if (!app || typeof app.openInvoice !== 'function' || !url) {
      resolve('unsupported');
      return;
    }
    let settled = false;
    const done = (status) => {
      if (settled) return;
      settled = true;
      resolve(String(status || 'failed'));
    };
    try {
      const result = app.openInvoice(url, done);
      if (result && typeof result.then === 'function') {
        result.then(done).catch(() => done('failed'));
      }
    } catch (_) {
      done('failed');
    }
  });
}
