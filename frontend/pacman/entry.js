import { api } from '../js/api.js?v=20261126ah';
import { el } from '../js/ui.js?v=20261126ah';
import { navigate } from '../js/router.js?v=20261126ah';
import { haptic } from '../js/tg.js?v=20261126ah';
import { coin } from '../js/coin.js?v=20261126ah';

export function renderEntry() {
  const metaEl = el('div', { class: 'pm-entry-meta' });
  api.get('/pacman/config').then((cfg) => {
    if (!metaEl.isConnected || !cfg) return;
    metaEl.append(coin(cfg.cost), el('span', { text: String(cfg.cost) }));
    if (cfg.best_score > 0) {
      metaEl.append(el('span', { text: '•' }), el('span', { text: `BEST ${cfg.best_score}` }));
    }
  }).catch(() => {});

  const pellets = el('div', { class: 'pm-pellets' });
  [[20, 18], [55, 18], [80, 30], [30, 50], [70, 52], [22, 78], [58, 76], [82, 72]]
    .forEach(([x, y]) => pellets.append(el('i', { style: `left:${x}%;top:${y}%` })));

  return el('button', {
    class: 'pm-entry game-card',
    type: 'button',
    'aria-label': 'Open Pac-Man',
    onclick: () => { haptic('medium'); navigate('/pacman'); },
  },
    el('div', { class: 'pm-entry-art' },
      el('div', { class: 'pm-maze' }),
      pellets,
      el('div', { class: 'pm-ghost g1' }),
      el('div', { class: 'pm-ghost g2' }),
      el('div', { class: 'pm-pac' }),
    ),
    el('div', { class: 'pm-entry-body' },
      el('div', { class: 'pm-entry-kicker' }, 'MAZE CHASE'),
      el('div', { class: 'pm-entry-title', text: 'PAC-MAN' }),
      el('div', { class: 'pm-entry-sub' }, 'Clear the maze • Chase the high score'),
      metaEl,
    ),
    el('div', { class: 'pm-entry-chev', 'aria-hidden': 'true' }),
  );
}
