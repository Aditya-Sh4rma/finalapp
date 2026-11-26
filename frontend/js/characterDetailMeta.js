/* Pure presentation helpers for the character detail page. */

const LIGHT_THEMES = new Set(['ivory', 'soda', 'platinum']);

export function isLightTheme(theme) {
  return LIGHT_THEMES.has(String(theme || ''));
}

export function copiesLabel(count) {
  const n = Number(count);
  return `×${Number.isFinite(n) ? n.toLocaleString('en-US') : 0}`;
}

export function lockedCopiesMessage(count) {
  const n = Number(count);
  return `No free copy right now. ${Number.isFinite(n) ? n.toLocaleString('en-US') : 0} locked in a trade or auction.`;
}

/* The catalog has legacy rows like "Shikimori'S Not Just A Cutie".
   Only repair that apostrophe pattern; never retitle the series. */
export function normalizeSeries(name) {
  return String(name || '').replace(/([a-z])'([A-Z])(?=\s|$)/g,
    (_, before, after) => `${before}'${after.toLowerCase()}`);
}

export function rarityColorFor(rarity, theme, fallback) {
  if (Number(rarity) === 1) {
    return isLightTheme(theme) ? '#3B5BDB' : '#9DB4FF';
  }
  return fallback || '#9DB4FF';
}
