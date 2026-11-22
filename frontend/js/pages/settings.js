import { api } from '../api.js?v=20261122a';
import { store } from '../store.js?v=20261122a';
import * as theme from '../theme.js?v=20261122a';
import { navigate } from '../router.js?v=20261122a';
import { haptic, syncChrome } from '../tg.js?v=20261122a';
import { el, icon, openSheet } from '../ui.js?v=20261122a';

const THEME_ORBS = {
  sakura: ['linear-gradient(135deg,#D63359,#8E2342)', 'rgba(214,51,89,.5)'],
  ivory: ['linear-gradient(135deg,#FFFDF7,#E4D5BC)', 'rgba(179,36,75,.35)'],
  oni: ['linear-gradient(135deg,#8B5CF6,#22D3EE)', 'rgba(139,92,246,.5)'],
  soda: ['linear-gradient(135deg,#5EEAD4,#0D9488)', 'rgba(13,148,136,.4)'],
  kitsune: ['linear-gradient(135deg,#FBBF24,#B45309)', 'rgba(245,158,11,.5)'],
};

function subpageBar(title, backPath) {
  return el('div', { class: 'subpage-bar' },
    el('button', {
      class: 'subpage-back',
      type: 'button',
      'aria-label': 'Back',
      onclick: () => { haptic(); navigate(backPath); },
    }, icon('back')),
    el('h1', { class: 'subpage-title', text: title }),
    el('span', { class: 'subpage-spacer' }),
  );
}

function setRow(ic, label, sub, onClick) {
  return el('button', {
    class: 'set-row',
    type: 'button',
    onclick: onClick,
  },
    el('span', { class: 'set-ic' }, icon(ic)),
    el('span', { class: 'set-body' },
      el('span', { class: 'set-label', text: label }),
      sub ? el('span', { class: 'set-sub', text: sub }) : null,
    ),
    el('span', { class: 'set-chev' }, icon('chevron')),
  );
}

export async function render(container) {
  const meta = await api.get('/meta').catch(() => ({}));
  const supportUrl = meta.support_chat_url;
  const currentTheme = theme.themeById(theme.getTheme());
  const isStaff = !!store.me?.is_staff;
  const roleLabel = store.me?.role_label || 'Staff';

  container.append(
    subpageBar('Settings', '/profile'),
    el('div', { class: 'set-card' },
      setRow('sun', 'Theme', currentTheme.name, () => { haptic(); navigate('/settings/theme'); }),
      setRow('coins', 'History', 'Coins, spins & rewards', () => { haptic(); navigate('/transactions'); }),
      setRow('chat', 'Support Chat', '', () => {
        if (supportUrl) window.open(supportUrl, '_blank');
      }),
      setRow('list', 'Game Rules & Info', '', rulesSheet),
      isStaff ? setRow('key-round', 'Admin Panel', `${roleLabel} tools`, () => {
        haptic();
        navigate('/admin');
      }) : null,
    ),
  );

  function rulesSheet() {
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
  }

  function p(text) {
    return el('p', { class: 'mb-8', text });
  }
}

export async function renderTheme(container) {
  const active = theme.getTheme();
  const list = el('div', { class: 'thm-list' });

  theme.THEMES.forEach((t) => {
    const [bg, glow] = THEME_ORBS[t.id] || [null, null];
    const row = el('button', {
      class: 'thm-row' + (active === t.id ? ' active' : ''),
      type: 'button',
      'aria-pressed': active === t.id ? 'true' : 'false',
    },
      el('span', { class: 'thm-orb', style: `--tb:${bg};--tg:${glow}` }),
      el('span', { class: 'thm-name', text: t.name }),
      el('span', { class: 'thm-check' }, icon('check')),
    );
    row.onclick = async () => {
      haptic();
      const id = theme.setTheme(t.id);
      if (!id) return;
      syncChrome(id);
      list.querySelectorAll('.thm-row').forEach((x) => {
        x.classList.remove('active');
        x.setAttribute('aria-pressed', 'false');
      });
      row.classList.add('active');
      row.setAttribute('aria-pressed', 'true');

      const serverVal = theme.serverValue(id);
      if (serverVal) {
        try {
          await api.post('/me/theme', { theme_preference: serverVal });
        } catch (err) { console.warn('theme save failed', err); }
      }
    };
    list.append(row);
  });

  container.append(
    subpageBar('Theme', '/settings'),
    el('p', { class: 'thm-lead', text: 'Choose how Waifu Realm looks on this device.' }),
    list,
    el('p', { class: 'thm-note', text: 'Violet Night, Mint Light and Golden Dark stay on this device only.' }),
  );
}
