const KEY = 'wr_theme';

export function initTheme() {
  let t = null;
  try { t = localStorage.getItem(KEY); } catch (_) {}
  if (t !== 'light' && t !== 'dark') {
    t = 'light';   // new users default to Light
  }
  apply(t);
  return t;
}

/** Sync from server-side preference after /me loads */
export function syncFromServer(prefs) {
  if (prefs && (prefs === 'light' || prefs === 'dark')) {
    apply(prefs);
    try { localStorage.setItem(KEY, prefs); } catch (_) {}
  }
}

export function apply(t) {
  document.documentElement.dataset.theme = t;
}

export function setTheme(t) {
  if (t !== 'light' && t !== 'dark') return;
  try { localStorage.setItem(KEY, t); } catch (_) {}
  apply(t);                                   // manual choice overrides system
}

export function getTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}
