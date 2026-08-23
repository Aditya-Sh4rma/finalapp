import { api } from '../api.js';
import { store } from '../store.js';
import { el, icon, toast, confirmDialog } from '../ui.js';

export async function render(container) {
  const me = store.me;

  container.append(
    el('button', { class: 'btn btn-ghost btn-sm mb-12', onclick: () => history.back() }, icon('back'), 'Back'),
    el('div', { class: 'sheet-title', text: 'Settings' }),

    el('div', { class: 'menu-list mt-16' },
      menuItem('bell', 'Notifications are managed by Telegram', null),
      menuItem('chat', 'Support Chat', () => {
        window.open('https://t.me/CatchEmWaifus_Bot', '_blank');
      }),
      menuItem('list', 'Game Rules & Info', rulesSheet),
    ),

    el('div', { class: 'card card-2 mt-20 fs-12 muted center', style: 'padding:14px' },
      el('div', {}, '🌸 Waifu Realm Mini App'),
      el('div', { style: 'margin-top:4px' }, `Signed in as ID ${me?.id ?? '?'}`),
      el('div', { style: 'margin-top:4px' }, 'Coins, spins and trades are processed securely on our servers.'),
    ),
  );

  function menuItem(ic, label, onClick) {
    return el('button', {
      class: 'menu-item',
      onclick: onClick || (() => {}),
    },
      el('span', { class: 'mi-ic' }, icon(ic)),
      label,
      onClick ? el('span', { class: 'chev' }, icon('back')) : null,
    );
  }

  function rulesSheet() {
    import('../ui.js').then(({ openSheet }) => {
      openSheet(el('div', {},
        el('div', { class: 'sheet-title', text: 'How it works' }),
        el('div', { class: 'fs-13', style: 'line-height:1.8' },
          p('⚡ Spin costs coins and grants a random character — odds favor rare pulls being rarer.'),
          p('🔒 Characters committed to auctions or trades are locked and can\'t be sold or re-traded until resolved.'),
          p('🏛 Auctions hold the highest bidder\'s coins as escrow. Lose a bid? Instantly refunded.'),
          p('⏱ Auction expiry is decided by the server, not your phone clock.'),
          p('🤝 Trades escrow the sender\'s offer until accepted, declined or expired.'),
          p('💰 Selling pays fixed values per rarity — check any character page.'),
        ),
      ));
    });
  }

  function p(text) {
    return el('p', { class: 'mb-8', text });
  }
}
