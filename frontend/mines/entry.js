import { api } from '../js/api.js?v=20261031d';
import { el } from '../js/ui.js?v=20261031d';
import { navigate } from '../js/router.js?v=20261031d';
import { haptic } from '../js/tg.js?v=20261031d';

export function renderEntry() {
  const metaEl = el('div', { class: 'mn-entry-meta' });

  api.get('/mines/config').then(cfg => {
    if (!metaEl.isConnected || !cfg) return;
    metaEl.append(
      el('span', { class: 'mn-entry-coin' }),
      el('span', { text: `from ${cfg.min_bet}` }),
    );
    if (cfg.max_multiplier) {
      metaEl.append(
        el('span', { text: '•' }),
        el('span', { text: `up to ${Math.round(cfg.max_multiplier)}×` }),
      );
    }
  }).catch(() => {});

  const sparkles = el('div', { class: 'mn-entry-fx' });
  for (let i = 0; i < 3; i++) {
    sparkles.append(el('i', {
      class: 'mn-entry-spark',
      style: `left:${15 + i * 30}%;animation-delay:${(i * 0.6).toFixed(1)}s`,
    }));
  }

  const artGrid = el('div', { class: 'mn-entry-grid' });
  const mineAt = Math.floor(Math.random() * 9);
  for (let i = 0; i < 9; i++) {
    artGrid.append(el('span', {
      class: 'mn-entry-cell' + (i === mineAt ? ' is-mine' : ''),
      text: i === mineAt ? '💣' : '💎',
    }));
  }

  return el('button', {
    class: 'mn-entry game-card',
    'aria-label': 'Open Mines',
    onclick: () => {
      haptic('medium');
      navigate('/mines');
    },
  },
    el('div', { class: 'mn-entry-art' },
      sparkles,
      artGrid,
    ),
    el('div', { class: 'mn-entry-body' },
      el('div', { class: 'mn-entry-kicker' }, 'GEM HUNT'),
      el('div', { class: 'mn-entry-title', text: 'MINES' }),
      el('div', { class: 'mn-entry-sub' }, 'Gems • Mines • Cash out'),
      metaEl,
    ),
    el('div', { class: 'mn-entry-chev', 'aria-hidden': 'true' }, '›'),
  );
}
