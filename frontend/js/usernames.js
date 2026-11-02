const SYNTHETIC_USERNAME = /^k(\d+)$/i;

/**
 * Normalize a Telegram username for display.
 *
 * Some legacy bot records contain placeholders like `k71762268`, where the
 * suffix is the player's Telegram ID. Those are not real usernames and must
 * never be shown as `@k71762268`. A handle is only suppressed when its numeric
 * suffix matches the player's own ID, so genuinely different handles survive.
 */
export function cleanUsername(value, userId = null) {
  const raw = String(value == null ? '' : value).trim().replace(/^@+/, '');
  if (!raw) return '';
  if (userId !== null && userId !== undefined && userId !== '') {
    const match = raw.match(SYNTHETIC_USERNAME);
    if (match && match[1] === String(userId)) return '';
  }
  return raw;
}

export function handleText(value, userId = null) {
  const username = cleanUsername(value, userId);
  return username ? `@${username}` : '';
}
