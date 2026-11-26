import { coin } from '../js/coin.js?v=20261126aa';
import { api } from '../js/api.js?v=20261126aa';
import { el } from '../js/ui.js?v=20261126aa';
import { navigate } from '../js/router.js?v=20261126aa';
import { haptic } from '../js/tg.js?v=20261126aa';

export function renderEntry() {
  const metaEl = el('div', { class: 'bs-entry-meta' });

  api.get('/brickstacker/config').then(cfg => {
    if (!metaEl.isConnected || !cfg) return;
    if (cfg.cost > 0) {
      metaEl.append(
        coin(12),
        el('span', { text: String(cfg.cost) }),
      );
    } else {
      metaEl.append(el('span', { text: 'FREE PLAY' }));
    }
    if (cfg.best_height > 0) {
      metaEl.append(
        el('span', { text: '•' }),
        el('span', { text: `BEST ${cfg.best_height}` }),
      );
    }
  }).catch(() => {});

  const sparkles = el('div', { class: 'bs-entry-fx' });
  for (let i = 0; i < 3; i++) {
    sparkles.append(el('i', {
      class: 'bs-entry-spark',
      style: `left:${15 + i * 30}%;animation-delay:${(i * 0.6).toFixed(1)}s`,
    }));
  }

  return el('button', {
    class: 'bs-entry game-card',
    'aria-label': 'Open Brick Stacker',
    onclick: () => {
      haptic('medium');
      navigate('/brickstacker');
    },
  },
    el('div', { class: 'bs-entry-art' },
      sparkles,
      el('div', { class: 'bs-holder-line' }),
      el('div', { class: 'bs-falling-brick' }),
      el('div', { class: 'bs-brick-stack' },
        el('div', { class: 'bs-mini-brick b4' }),
        el('div', { class: 'bs-mini-brick b3' }),
        el('div', { class: 'bs-mini-brick b2' }),
        el('div', { class: 'bs-mini-brick b1' }),
      ),
    ),
    el('div', { class: 'bs-entry-body' },
      el('div', { class: 'bs-entry-kicker' }, 'STACK & SCORE'),
      el('div', { class: 'bs-entry-title', text: 'BRICK STACKER' }),
      el('div', { class: 'bs-entry-sub' }, 'Stack high • Earn coins'),
      metaEl,
    ),
    el('div', { class: 'bs-entry-chev', 'aria-hidden': 'true' }),
  );
}
