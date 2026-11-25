/* Profile-wide Premium backdrops.
 *
 * The server only returns a whitelisted theme id; CSS owns the actual
 * gradient and pattern so every theme stays readable without inline styles.
 */

export function profileThemeId(style) {
  if (!style || !(style.premium || style.staff)) return '';
  const id = style.profile_theme_id;
  return (typeof id === 'string' && id !== 'default') ? id : '';
}

export function applyProfileTheme(root, style) {
  if (!root) return;
  const id = profileThemeId(style);
  if (id) root.dataset.profileTheme = id;
  else delete root.dataset.profileTheme;
}
