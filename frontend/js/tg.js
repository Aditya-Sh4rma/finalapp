const tg = window.Telegram?.WebApp;

export function isTelegram() {
  return !!(tg && tg.initData);
}

export function initData() {
  return tg ? (tg.initData || '') : '';
}

/* native Telegram chrome follows the app theme (dark bars on dark
   themes, paper bars on light themes) */
const CHROME = {
  sakura: ['#0E0D12', '#0E0D12'],
  dark: ['#0E0D12', '#0E0D12'],
  oni: ['#0B0B18', '#0B0B18'],
  kitsune: ['#100C08', '#100C08'],
  ivory: ['#F6F1E7', '#F6F1E7'],
  light: ['#F6F1E7', '#F6F1E7'],
  soda: ['#EAF6F1', '#EAF6F1'],
};

export function syncChrome(themeId) {
  if (!tg) return;
  const [header, bg] = CHROME[themeId] || CHROME.sakura;
  try {
    tg.setHeaderColor(header);
    tg.setBackgroundColor(bg);
  } catch (_) {}
}

export function init() {
  if (!tg) return;
  try {
    tg.ready();
    tg.expand();
    let t = 'sakura';
    try { t = localStorage.getItem('wr_theme') || 'sakura'; } catch (_) {}
    if (t === 'dark') t = 'sakura';
    if (t === 'light') t = 'ivory';
    syncChrome(t);
    if (tg.disableVerticalSwipes) tg.disableVerticalSwipes();
  } catch (e) {
    console.warn('Telegram init warning', e);
  }
}

export function haptic(type = 'light') {
  try {
    if (!tg || !tg.HapticFeedback) return;
    if (['error', 'success', 'warning'].includes(type)) {
      tg.HapticFeedback.notificationOccurred(type);
    } else {
      tg.HapticFeedback.impactOccurred(type);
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
  return !!(tg && typeof tg.requestFullscreen === 'function');
}

/* abhi fullscreen me hai? */
export function isTgFullscreen() {
  return !!(tg && tg.isFullscreen);
}

/* on=true  -> header hide (fullscreen)
   on=false -> header wapas (exit fullscreen)
   Returns: true agar call hua, false agar unsupported/failed */
export function tgFullscreen(on) {
  if (!supportsTgFullscreen()) return false;
  try {
    if (on && !tg.isFullscreen) {
      const r = tg.requestFullscreen();
      /* kuch versions promise return karte hain, kuch void —
         dono handle (unhandled rejection se bachne ke liye) */
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } else if (!on && tg.isFullscreen) {
      const r = tg.exitFullscreen();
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
  if (!tg || typeof tg.onEvent !== 'function') return () => {};
  try {
    tg.onEvent('fullscreenChanged', cb);
    return () => {
      try { tg.offEvent('fullscreenChanged', cb); } catch (_) {}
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
  if (!tg || !tg.BackButton || typeof tg.BackButton.onClick !== 'function') {
    return () => {};
  }
  try {
    tg.BackButton.onClick(handler);
    tg.BackButton.show();
    return () => {
      try { tg.BackButton.offClick(handler); } catch (_) {}
      try { tg.BackButton.hide(); } catch (_) {}
    };
  } catch (_) {
    return () => {};
  }
}
