/* Brick Stacker entry post for the Game Page.
   Stacked brick artwork + text, navigates to /brickstacker. */
import { el } from '../js/ui.js';
import { navigate } from '../js/router.js';
import { haptic } from '../js/tg.js';

export function renderEntry() {
  return el('button', {
    class: 'bs-entry',
    'aria-label': 'Open Brick Stacker',
    onclick: () => {
      haptic('medium');
      navigate('/brickstacker');
    },
  },
    el('div', { class: 'bs-entry-art' },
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
      el('div', { class: 'bs-entry-kicker' }, 'ARCADE'),
      el('div', { class: 'bs-entry-title', text: 'BRICK STACKER' }),
      el('div', { class: 'bs-entry-sub' }, 'Stack high • Earn coins'),
    ),
    el('div', { class: 'bs-entry-chev', 'aria-hidden': 'true' }, '›'),
  );
}
