import { api } from '../api.js';
import { store } from '../store.js';
import { navigate } from '../router.js';
import { el, icon, fmt, avatarEl, emptyState } from '../ui.js';

const ACH_LABELS = {
  first_character: 'First Character',
  top_1000_global: 'Top 1000 Global',
  top_100_global: 'Top 100 Global',
  top_10_global: 'Top 10 Global',
  collector: 'Collector',
  streak_7: '7-Day Streak',
};

export async function render(container) {
  container.append(el('div', { class: 'skeleton', style: 'height:180px;border-radius:20px' }));
  const me = await store.refreshMe();
  container.innerHTML = '';

  if (!me) {
    container.append(emptyState('x', 'Not signed in', 'Please reopen the Mini App.'));
    return;
  }

  /* Head */
  container.append(
    el('div', { class: 'profile-head' },
      (() => {
        if (me.avatar_token) {
          const img = el('img', {
            class: 'profile-av',
            src: `/api/v1/users/${me.id}/avatar?t=${me.avatar_token}`,
            alt: '', referrerpolicy: 'no-referrer',
          });
          img.addEventListener('error', () => {
            const fb = avatarEl(me.first_name || me.username || '?', null, 92);
            img.replaceWith(fb);
          });
          return img;
        }
        return avatarEl(me.first_name || me.username || '?', null, 92);
      })(),
      el('h1', { text: me.first_name || me.username || 'Player' }),
      me.username ? el('span', { class: 'uname', text: '@' + me.username }) : null,
      el('button', {
        class: 'pid-chip',
        onclick: () => {
          navigator.clipboard?.writeText(String(me.id));
          import('../ui.js').then(({ toast }) => toast('Player ID copied'));
        },
        title: 'Copy ID',
      }, `🆔 ${me.id}`, icon('list')),
    ),
  );

  /* Stats */
  container.append(
    el('div', { class: 'profile-stats' },
      stat(fmt(me.coins), 'Coins', 'gold'),
      stat(fmt(me.character_count), 'Characters'),
      stat(fmt(me.collection_value ?? 0), 'Net Value', 'green'),
      stat(fmt(me.spin_count || 0), 'Spins', 'cyan'),
      stat(`${me.streak_count || 0}🔥`, 'Streak'),
      stat(fmt(me.unlocked_achievements?.length || 0), 'Awards'),
    ),
  );

  /* Achievements */
  if (me.unlocked_achievements?.length) {
    container.append(
      el('div', { class: 'section-head' }, el('h2', { text: '🏅 Achievements' })),
      el('div', { class: 'ach-grid' },
        me.unlocked_achievements.map((a) =>
          el('span', { class: 'ach-chip', text: ACH_LABELS[a] || a.replace(/_/g, ' ') })),
      ),
    );
  }

  /* Menu */
  const menu = el('div', { class: 'menu-list mt-20' });
  menu.append(
    menuItem('gavel', 'My Auctions', () => navigate('/auction?tab=mine')),
    menuItem('swap', 'My Trades', () => navigate('/trades')),
    menuItem('coins', 'Transaction History', () => navigate('/transactions')),
    menuItem('trophy', 'Leaderboard', () => navigate('/leaderboard')),
    menuItem('settings', 'Settings', () => navigate('/settings')),
  );
  container.append(menu);
}

function stat(v, label, color = '') {
  return el('div', { class: `ps-cell ${color}` }, el('b', { text: v }), el('span', { text: label }));
}

function menuItem(ic, label, onClick) {
  return el('button', { class: 'menu-item', onclick: onClick },
    el('span', { class: 'mi-ic' }, icon(ic)),
    label,
    el('span', { class: 'chev' }, icon('back')),
  );
}
