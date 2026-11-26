const KEY = 'wr_theme';

/* 5 human-picked themes. sakura/ivory map to the server's
   dark/light values; oni/soda/kitsune are frontend-only. */
export const THEMES = [
  { id: 'sakura', name: 'Rose Dark', server: 'dark' },
  { id: 'ivory', name: 'Pearl White', server: 'light' },
  { id: 'oni', name: 'Violet Night', server: null },
  { id: 'soda', name: 'Mint Light', server: null },
  { id: 'platinum', name: 'Platinum', server: null, requires_premium: false },
  // Kept only so existing Golden Dark users are not broken; it is hidden
  // from the picker and no longer offered to new users.
  { id: 'kitsune', name: 'Golden Dark', server: null, hidden: true },
];

const IDS = new Set(THEMES.map((t) => t.id));

function migrate(v) {
  if (v === 'dark') return 'sakura';
  if (v === 'light') return 'ivory';
  return IDS.has(v) ? v : null;
}

export function initTheme() {
  let t = null;
  try { t = localStorage.getItem(KEY); } catch (_) {}
  t = migrate(t);
  if (!t) {
    const cs = window.Telegram?.WebApp?.colorScheme;
    t = cs === 'light' ? 'ivory' : 'sakura';   // system / Telegram preference
  }
  apply(t);
  return t;
}

export function apply(t) {
  const id = migrate(t) || 'sakura';
  document.documentElement.dataset.theme = id;
}

export function setTheme(t) {
  const id = migrate(t);
  if (!id) return null;
  try { localStorage.setItem(KEY, id); } catch (_) {}
  apply(id);                                   // manual choice overrides system
  return id;
}

export function getTheme() {
  return migrate(document.documentElement.dataset.theme) || 'sakura';
}

/** Theme record for an id (defaults to sakura). */
export function themeById(id) {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

/** Server value (dark/light) for ids that sync; null = local-only. */
export function serverValue(id) {
  return themeById(id).server;
}

/** Sync from server-side preference after /me loads.
    Never overrides an explicit local pick of a frontend-only theme. */
export function syncFromServer(prefs) {
  if (prefs !== 'light' && prefs !== 'dark') return;
  let local = null;
  try { local = localStorage.getItem(KEY); } catch (_) {}
  if (local && migrate(local) && !['light', 'dark'].includes(local)) return;
  const id = prefs === 'light' ? 'ivory' : 'sakura';
  apply(id);
  try { localStorage.setItem(KEY, id); } catch (_) {}
}
