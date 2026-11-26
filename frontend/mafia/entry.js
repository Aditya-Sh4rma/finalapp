import { api } from '../js/api.js?v=20261126af';
import { el } from '../js/ui.js?v=20261126af';
import { navigate } from '../js/router.js?v=20261126af';
import { haptic } from '../js/tg.js?v=20261126af';

export function renderEntry() {
  const metaEl = el('div', { class: 'mf-entry-meta' });

  api.get('/mafia/config').then(cfg => {
    if (!metaEl.isConnected || !cfg) return;
    metaEl.append(
      el('span', { class: 'mf-entry-coin' }),
      el('span', { text: `${cfg.entry_fee} entry` }),
    );
    if (cfg.stats && cfg.stats.players_live > 0) {
      metaEl.append(
        el('span', { text: '•' }),
        el('span', { class: 'mf-entry-live',
          text: `${cfg.stats.players_live} online` }),
      );
      metaEl.classList.add('has-live');
    }
  }).catch(() => {});

  const art = el('div', { class: 'mf-entry-art' },
    el('div', { class: 'mf-entry-moon' }),
    el('i', { class: 'mf-entry-star s1' }),
    el('i', { class: 'mf-entry-star s2' }),
    el('i', { class: 'mf-entry-star s3' }),
    el('div', { class: 'mf-entry-town' },
      el('span', { class: 'mf-entry-house h1' }),
      el('span', { class: 'mf-entry-house h2 tall' }),
      el('span', { class: 'mf-entry-house h3' }),
      el('span', { class: 'mf-entry-house h4 tall' }),
    ),
    el('div', { class: 'mf-entry-figure' }, '🕵️'),
  );

  return el('button', {
    class: 'mf-entry',
    'aria-label': 'Open Mafia',
    onclick: () => {
      haptic('medium');
      navigate('/mafia');
    },
  },
    art,
    el('div', { class: 'mf-entry-body' },
      el('div', { class: 'mf-entry-kicker' }, 'SOCIAL DEDUCTION'),
      el('div', { class: 'mf-entry-title', text: 'MAFIA' }),
      el('div', { class: 'mf-entry-sub' }, 'Deceive • Deduce • Survive'),
      metaEl,
    ),
    el('div', { class: 'mf-entry-chev', 'aria-hidden': 'true' }, '›'),
  );
}
