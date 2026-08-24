import { api } from '../api.js';
import * as theme from '../theme.js';
import { store } from '../store.js';
import { haptic } from '../tg.js';
import { el, icon } from '../ui.js';

export async function render(container) {
  const me = store.me;

  container.append(
    el('button', { class: 'btn btn-ghost btn-sm mb-12', onclick: () => history.back() }, icon('back'), 'Back'),
    el('div', { class: 'sheet-title', text: 'Settings' }),

    el('div', { class: 'form-label', text: 'Appearance' }),
    (() => {
      const cur = theme.getTheme();
      const seg = el('div', { class: 'theme-seg' });
      [['light', 'sun', 'Light'], ['dark', 'moon', 'Dark']].forEach(([val, ic, label]) => {
        seg.append(el('button', {
          class: `seg-btn${cur === val ? ' active' : ''}`,
          onclick: async (e) => {
            haptic();
            theme.setTheme(val);
            seg.querySelectorAll('.seg-btn').forEach(x => x.classList.remove('active'));
            e.currentTarget.classList.add('active');
            try {
              await api.post('/me/theme', { theme_preference: val });
            } catch (err) { console.warn('theme save failed', err); }
          },
        }, icon(ic), label));
      });
      return seg;
    })(),

    el('div', { class: 'menu-list mt-16' },
      menuItem('bell', 'Notifications are managed by Telegram', null),
      menuItem('chat', 'Support Chat', () => {
        window.open('https://t.me/CatchEmWaifus_Bot', '_blank');
      }),
      menuItem('list', 'Game Rules & Info', rulesSheet),
    ),

    el('div', { class: 'card card-2 mt-20 fs-12 muted center', style: 'padding:14px' },
      el('div', {}, 'Waifu Realm Mini App'),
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
          p('Spin costs coins and grants a random character — rarer pulls are less common.'),
          p('Characters committed to auctions or trades stay locked until resolved.'),
          p('Auction bids are held as escrow - outbid players are refunded instantly.'),
          p('⏱ Auction expiry is decided by the server, not your phone clock.'),
          p('Trades hold the offered items until accepted, declined or expired.'),
          p('💰 Selling pays fixed values per rarity — check any character page.'),
        ),
      ));
    });
  }

  function p(text) {
    return el('p', { class: 'mb-8', text });
  }
}
