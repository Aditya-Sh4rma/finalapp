import { api } from '../api.js';
import * as theme from '../theme.js';
import { store } from '../store.js';
import { haptic } from '../tg.js';
import { el, icon } from '../ui.js';

export async function render(container) {
  const me = store.me;
  const meta = await api.get('/meta').catch(() => ({}));
  const supportUrl = meta.support_chat_url;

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
      menuItem('chat', 'Support Chat', () => {
        if (supportUrl) window.open(supportUrl, '_blank');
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
      const h = (t) => el('div', { class: 'fw-800 fs-13 mt-14', style: 'color:var(--gold)' }, t);
      openSheet(el('div', {},
        el('div', { class: 'sheet-title', text: 'Game Rules & Info' }),

        h('Getting Started'),
        el('div', { class: 'fs-13', style: 'line-height:1.75' },
          p('Welcome to Waifu Realm! Every new player receives a starting balance of 5,000 coins — just open the app and they are yours. Your coins and your collection are tied to your Telegram account, so nothing is lost between sessions.'),
        ),

        h('Spinning'),
        el('div', { class: 'fs-13', style: 'line-height:1.75' },
          p('A spin costs 500 coins and gives you one random character. Every character has a rarity — Common, Rare, Legendary, Mythic, Astral or Seraphic — and the rarer the character, the lower the chance of pulling it. Results are decided the moment you spin, so what you see is what you get.'),
        ),

        h('Your Harem'),
        el('div', { class: 'fs-13', style: 'line-height:1.75' },
          p('Every character you win is added to your Harem. Duplicates stack as copies, and you can browse, search, sort and favourite your collection at any time. Your Harem page also shows how many copies you own and what each character is worth.'),
        ),

        h('Selling'),
        el('div', { class: 'fs-13', style: 'line-height:1.75' },
          p('Need coins? You can sell spare copies straight from a character page. Each rarity has a fixed sell value — the price is always shown before you confirm, so there are never surprises.'),
        ),

        h('Auctions'),
        el('div', { class: 'fs-13', style: 'line-height:1.75' },
          p('List a character copy on the auction house and let other players bid on it. While your copy is listed it is locked and cannot be sold or traded elsewhere. When you bid on someone else\u2019s auction, the coins are held safely — if another player outbids you, your coins come back instantly. Auctions end on a fixed timer, the highest bidder wins the character, and the seller receives the coins automatically. You can also cancel your own auction any time before the first bid.'),
        ),

        h('Trades'),
        el('div', { class: 'fs-13', style: 'line-height:1.75' },
          p('Trades let you swap characters and coins directly with another player. Both sides are locked while the offer is pending — nobody can back out and keep the items. A trade is completed the moment the other player accepts, and it simply expires if there is no answer in time.'),
        ),

        h('Leaderboards'),
        el('div', { class: 'fs-13', style: 'line-height:1.75' },
          p('Compete with the whole community on two boards: Richest (top coin balances) and Collectors (biggest collections). Rankings update as you play.'),
        ),

        h('Global Chat'),
        el('div', { class: 'fs-13', style: 'line-height:1.75' },
          p('Hang out with other collectors in the Global Chat — share your latest pulls and trade talk. Keep it friendly: be respectful, no spam, and no advertising. Old messages clean up automatically after a while.'),
        ),

        h('Fair Play'),
        el('div', { class: 'fs-13', style: 'line-height:1.75' },
          p('One account per player. Exploiting bugs, using alts to farm coins or manipulating auctions and trades can lead to losing access to the app. If something looks wrong or you get stuck, reach out through Support Chat — we are happy to help.'),
        ),
      ));
    });
  }

  function p(text) {
    return el('p', { class: 'mb-8', text });
  }
}
