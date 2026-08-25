/* UNO entry post for the Game page — uses the SAME card visual system as
   the game board (frontend/uno/cards.js), just miniaturized. */
import { el } from '../js/ui.js';
import { navigate } from '../js/router.js';
import { haptic } from '../js/tg.js';
import { cardEl } from './cards.js';

export function renderEntry() {
  return el('button', {
    class: 'uo-entry',
    'aria-label': 'Open UNO',
    onclick: () => {
      haptic('medium');
      navigate('/uno');
    },
  },
    el('div', { class: 'uo-entry-art' },
      fan()),
    el('div', { class: 'uo-entry-body' },
      el('div', { class: 'uo-entry-kicker' }, 'MULTIPLAYER'),
      el('div', { class: 'uo-entry-title', text: 'UNO' }),
      el('div', { class: 'uo-entry-sub' }, '2–4 players • Real-time rooms')),
    el('div', { class: 'uo-entry-chev', 'aria-hidden': 'true' }, '›'),
  );

  function fan() {
    const cards = [
      cardEl({ c: 'r', v: '7' }, { size: 'xs', classes: ['fan', 'f1'] }),
      cardEl({ c: 'g', v: 'S' }, { size: 'xs', classes: ['fan', 'f2'] }),
      cardEl({ c: 'b', v: 'D2' }, { size: 'xs', classes: ['fan', 'f3'] }),
      cardEl({ c: 'w', v: 'W4' }, { size: 'xs', classes: ['fan', 'front'] }),
    ];
    const wrap = el('div', { class: 'uo-mini-fan' });
    cards.forEach((c) => wrap.append(c));
    return wrap;
  }
}
