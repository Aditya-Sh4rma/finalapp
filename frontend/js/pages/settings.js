import { api } from '../api.js?v=20261126ag';
import { store } from '../store.js?v=20261126ag';
import * as theme from '../theme.js?v=20261126ag';
import { navigate } from '../router.js?v=20261126ag';
import { haptic, syncChrome } from '../tg.js?v=20261126ag';
import { avatarEl, el, icon, openSheet, toast } from '../ui.js?v=20261126ag';
import { badgeEl } from '../badges.js?v=20261126ag';
import { openBadgeSheet } from '../premium.js?v=20261126ag';

const APP_VERSION = '1.0.0';

const THEME_ORBS = {
  sakura: ['linear-gradient(135deg,#D63359,#8E2342)', 'rgba(214,51,89,.5)'],
  ivory: ['linear-gradient(135deg,#FFFDF7,#E4D5BC)', 'rgba(179,36,75,.35)'],
  oni: ['linear-gradient(135deg,#8B5CF6,#22D3EE)', 'rgba(139,92,246,.5)'],
  soda: ['linear-gradient(135deg,#5EEAD4,#0D9488)', 'rgba(13,148,136,.4)'],
  kitsune: ['linear-gradient(135deg,#FBBF24,#B45309)', 'rgba(245,158,11,.5)'],
  platinum: ['#ECECF0', 'transparent'],
};

function formatUntil(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const opts = { day: 'numeric', month: 'short' };
  if (date.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return date.toLocaleDateString('en-GB', opts);
}

function pageHead(title, backPath = '/profile', backLabel = 'Back') {
  return el('header', { class: 'st-head' },
    el('button', {
      class: 'st-back',
      type: 'button',
      'aria-label': backLabel,
      onclick: () => { haptic(); navigate(backPath); },
    }, icon('back', '', 1.9)),
    el('h1', { class: 'st-head-title', text: title }),
  );
}

function plainRow({
  label, sub = '', value = '', chevron = false, onClick = null, trailing = null,
}) {
  return el('button', {
    class: 'st-row',
    type: 'button',
    ...(onClick ? { onclick: onClick } : {}),
  },
    el('span', { class: 'st-row-main' },
      el('span', { class: 'st-row-label', text: label }),
      sub ? el('span', { class: 'st-row-sub', text: sub }) : null,
    ),
    trailing,
    value ? el('span', { class: 'st-row-value', text: value }) : null,
    chevron ? el('span', { class: 'st-row-chev' }, icon('chevron', '', 1.9)) : null,
  );
}

function sectionLabel(text) {
  return el('h2', { class: 'st-label', text });
}

function plainList(rows) {
  return el('div', { class: 'st-list' }, ...rows.filter(Boolean));
}

async function ensureMe() {
  /* Premium can be granted from the admin panel while this app is open, so
     Settings always asks the server instead of trusting the module cache. */
  try {
    const fresh = await store.refreshMe();
    if (fresh) return fresh;
  } catch (_) { /* fall through to cache */ }
  return store.me;
}

async function supportUrl() {
  const fromMe = store.me?.support_chat_url;
  if (fromMe) return fromMe;
  const meta = await api.get('/meta').catch(() => ({}));
  return meta.support_chat_url || '';
}

function rulesSheet() {
  const h = (t) => el('div', { class: 'st-sheet-h', text: t });
  const p = (text) => el('p', { class: 'st-sheet-p', text });
  openSheet(el('div', { class: 'st-sheet' },
    el('h2', { class: 'st-sheet-title', text: 'Game Rules & Info' }),

    h('Getting Started'),
    p('Welcome to Waifu Realm! Every new player receives a starting balance of 2,500 coins — just open the app and they are yours. Your coins and your collection are tied to your Telegram account, so nothing is lost between sessions.'),

    h('Spinning'),
    p('A spin costs 500 coins and gives you one random character. Every character has a rarity — Common, Rare, Legendary, Mythic, Astral or Seraphic — and the rarer the character, the lower the chance of pulling it. Results are decided the moment you spin, so what you see is what you get.'),

    h('Your Harem'),
    p('Every character you win is added to your Harem. Duplicates stack as copies, and you can browse, search, sort and favourite your collection at any time. Your Harem page also shows how many copies you own and what each character is worth.'),

    h('Selling'),
    p('Need coins? You can sell spare copies straight from a character page. Each rarity has a fixed sell value — the price is always shown before you confirm, so there are never surprises.'),

    h('Auctions'),
    p('List a character copy on the auction house and let other players bid on it. While your copy is listed it is locked and cannot be sold or traded elsewhere. When you bid on someone else\u2019s auction, the coins are held safely — if another player outbids you, your coins come back instantly. Auctions end on a fixed timer, the highest bidder wins the character, and the seller receives the coins automatically. You can also cancel your own auction any time before the first bid.'),

    h('Trades'),
    p('Trades let you swap characters and coins directly with another player. Both sides are locked while the offer is pending — nobody can back out and keep the items. A trade is completed the moment the other player accepts, and it simply expires if there is no answer in time.'),

    h('Leaderboards'),
    p('Compete with the whole community on two boards: Richest (top coin balances) and Collectors (biggest collections). Rankings update as you play.'),

    h('Global Chat'),
    p('Hang out with other collectors in the Global Chat — share your latest pulls and trade talk. Keep it friendly: be respectful, no spam, and no advertising. Old messages clean up automatically after a while.'),

    h('Fair Play'),
    p('One account per player. Exploiting bugs, using alts to farm coins or manipulating auctions and trades can lead to losing access to the app. If something looks wrong or you get stuck, reach out through Support Chat — we are happy to help.'),
  ), { sheetClass: 'st-sheet-wrap' });
}

function legalSheet(title, body) {
  openSheet(el('div', { class: 'st-sheet' },
    el('h2', { class: 'st-sheet-title', text: title }),
    el('p', { class: 'st-sheet-p', text: body }),
  ), { sheetClass: 'st-sheet-wrap' });
}

function userStrip(me, refresh) {
  const name = me?.name || me?.display_name || me?.first_name
    || `Player ${me?.id || ''}`;
  const style = me?.premium_style || null;
  const nameColor = (style?.premium || style?.staff)
    ? (['ivory', 'soda'].includes(theme.getTheme())
      ? (style.name_color_light || style.name_color)
      : style.name_color)
    : null;
  const avatar = avatarEl(name, me?.avatar_url || me?.photo_url || null, 52);
  const nameSpan = el('span', { class: 'st-user-name', text: name });
  if (nameColor) nameSpan.style.color = nameColor;
  const nameLine = el('span', { class: 'st-user-name-line' },
    nameSpan,
    me?.badge
      ? badgeEl(me.badge, {
        size: 16,
        onClick: me.available_badges?.length
          ? () => openBadgeSheet({
            badge: me.badge, name, isSelf: true, me, onUpdated: () => refresh?.(),
          })
          : null,
      })
      : null,
  );
  return el('div', { class: 'st-user' },
    el('span', { class: 'st-user-avatar' }, avatar),
    el('span', { class: 'st-user-copy' },
      nameLine,
      el('span', { class: 'st-user-id', text: `ID ${me?.id ?? ''}` }),
    ),
    el('button', {
      class: 'st-user-edit',
      type: 'button',
      text: 'Edit profile',
      onclick: () => { haptic(); navigate('/profile/edit'); },
    }),
  );
}

function premiumCard(me) {
  const active = !!me?.is_premium;
  const staff = !!me?.is_staff;
  const lifetime = active && !me?.premium_expires_at;
  const status = active
    ? (lifetime ? 'Active, no end date' : `Active until ${formatUntil(me.premium_expires_at)}`)
    : staff
      ? 'Staff cosmetics and badge'
      : 'Badge, name colors and more';
  const manage = active || staff;
  return el('button', {
    class: 'st-premium-card',
    type: 'button',
    'aria-label': `Premium. ${status}`,
    onclick: () => { haptic(); navigate('/premium'); },
  },
    el('span', { class: 'st-premium-ic' }, badgeEl('star', { size: 24 })),
    el('span', { class: 'st-premium-copy' },
      el('span', { class: 'st-premium-title', text: 'Premium' }),
      el('span', { class: 'st-premium-sub', text: status }),
    ),
    el('span', {
      class: `st-premium-btn${manage ? ' is-manage' : ''}`,
      text: manage ? 'Manage' : 'Get',
    }),
  );
}

export async function render(container) {
  container.classList.add('st-page');
  const me = await ensureMe();
  if (!me) {
    container.append(
      pageHead('Settings'),
      el('div', { class: 'st-error' },
        el('p', { text: "Couldn't load your account" }),
        el('button', {
          class: 'pm-btn pm-btn-secondary',
          type: 'button',
          text: 'Try again',
          onclick: () => { container.innerHTML = ''; render(container); },
        })),
    );
    return;
  }

  const currentTheme = theme.themeById(theme.getTheme());
  const prefs = me.notification_prefs || {};
  const notificationsOn = ['auctions', 'trades', 'messages', 'music']
    .every((key) => prefs[key] !== false);
  const isAdmin = !!me.is_admin;
  const refresh = () => {
    container.innerHTML = '';
    render(container);
  };

  container.append(
    pageHead('Settings'),
    userStrip(me, refresh),
    premiumCard(me),
    sectionLabel('App'),
    plainList([
      plainRow({
        label: 'Theme',
        value: currentTheme.name,
        onClick: () => { haptic(); navigate('/settings/theme'); },
      }),
      plainRow({
        label: 'Notifications',
        value: notificationsOn ? 'On' : 'Off',
        onClick: () => { haptic(); navigate('/settings/notifications'); },
      }),
    ]),
    sectionLabel('Activity'),
    plainList([
      plainRow({
        label: 'History',
        sub: 'Coins, spins & rewards',
        chevron: true,
        onClick: () => { haptic(); navigate('/transactions'); },
      }),
    ]),
    sectionLabel('Help'),
    plainList([
      plainRow({
        label: 'Support Chat',
        chevron: true,
        onClick: async () => {
          haptic();
          const url = await supportUrl();
          if (url) window.open(url, '_blank', 'noopener');
          else toast('Support chat is not available right now', 'error');
        },
      }),
      plainRow({
        label: 'Game Rules & Info',
        chevron: true,
        onClick: () => { haptic(); rulesSheet(); },
      }),
      plainRow({
        label: 'About',
        chevron: true,
        onClick: () => { haptic(); navigate('/settings/about'); },
      }),
    ]),
  );

  if (isAdmin) {
    container.append(
      sectionLabel('Admin'),
      plainList([
        plainRow({
          label: 'Admin Panel',
          sub: 'Owner tools',
          chevron: true,
          onClick: () => { haptic(); navigate('/admin'); },
        }),
      ]),
    );
  }
}

export async function renderTheme(container) {
  container.classList.add('st-page');
  const active = theme.getTheme();
  const list = el('div', { class: 'thm-list' });

  theme.THEMES.filter((t) => !t.hidden).forEach((t) => {
    const [bg, glow] = THEME_ORBS[t.id] || [null, null];
    const row = el('button', {
      class: 'thm-row' + (active === t.id ? ' active' : '') + (t.id === 'platinum' ? ' is-platinum' : ''),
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
    pageHead('Theme', '/settings', 'Back to Settings'),
    el('p', { class: 'thm-lead', text: 'Choose how Waifu Realm looks on this device.' }),
    list,
    el('p', { class: 'thm-note', text: 'Violet Night, Mint Light and Platinum stay on this device only.' }),
  );
}

const NOTIFICATION_ROWS = [
  { key: 'auctions', label: 'Auctions', sub: 'Outbid, won, sold and ending soon' },
  { key: 'trades', label: 'Trades', sub: 'Requests, accepts and declines' },
  { key: 'messages', label: 'Messages', sub: 'New private messages and chat replies' },
  { key: 'music', label: 'Music invites', sub: 'Room invitations from other players' },
];

function switchControl(checked, onToggle, label = 'Notifications') {
  const btn = el('button', {
    class: 'st-switch',
    type: 'button',
    role: 'switch',
    'aria-checked': String(checked),
    'aria-label': `${label} notifications`,
  });
  const paint = (on) => {
    btn.setAttribute('aria-checked', String(on));
    btn.classList.toggle('is-on', on);
  };
  paint(checked);
  btn.onclick = async () => {
    if (btn.disabled) return;
    const next = btn.getAttribute('aria-checked') !== 'true';
    paint(next);
    btn.disabled = true;
    const ok = await onToggle(next);
    btn.disabled = false;
    if (!ok) paint(!next);
  };
  return btn;
}

export async function renderNotifications(container) {
  container.classList.add('st-page');
  container.append(pageHead('Notifications', '/settings', 'Back to Settings'));

  let prefs;
  try {
    const res = await api.get('/me/notification-prefs');
    prefs = res.prefs || {};
  } catch (e) {
    container.append(
      el('div', { class: 'st-error' },
        el('p', { text: e.message || "Couldn't load notification settings" }),
        el('button', {
          class: 'pm-btn pm-btn-secondary',
          type: 'button',
          text: 'Try again',
          onclick: () => { container.innerHTML = ''; renderNotifications(container); },
        })),
    );
    return;
  }

  const list = el('div', { class: 'st-list' });
  const save = async (next) => {
    try {
      await api.put('/me/notification-prefs', next);
      prefs = next;
      return true;
    } catch (e) {
      toast(e.message || 'Could not save that setting', 'error');
      return false;
    }
  };

  NOTIFICATION_ROWS.forEach((row) => {
    const control = switchControl(prefs[row.key] !== false, async (on) => {
      const next = { ...prefs, [row.key]: on };
      return save(next);
    }, row.label);
    list.append(el('div', { class: 'st-row st-row-static' },
      el('span', { class: 'st-row-main' },
        el('span', { class: 'st-row-label', text: row.label }),
        el('span', { class: 'st-row-sub', text: row.sub }),
      ),
      control,
    ));
  });

  container.append(
    el('p', { class: 'st-lead', text: 'Choose which in-app alerts appear in your notification centre.' }),
    list,
    el('p', { class: 'st-footnote', text: 'Telegram system notifications are controlled by Telegram, not this app.' }),
  );
}

export async function renderAbout(container) {
  container.classList.add('st-page');
  const openSupport = async () => {
    haptic();
    const url = await supportUrl();
    if (url) window.open(url, '_blank', 'noopener');
    else toast('Support chat is not available right now', 'error');
  };

  container.append(
    pageHead('About', '/settings', 'Back to Settings'),
    el('div', { class: 'st-about-head' },
      el('h2', { class: 'st-about-name', text: 'Waifu Realm' }),
      el('p', { class: 'st-about-version', text: `Version ${APP_VERSION}` }),
    ),
    sectionLabel('Links'),
    plainList([
      plainRow({ label: 'Rules', chevron: true, onClick: () => { haptic(); rulesSheet(); } }),
      plainRow({
        label: 'Terms',
        chevron: true,
        onClick: () => legalSheet(
          'Terms',
          'Use Waifu Realm fairly. One account per player. Exploiting bugs, farming with alternate accounts or manipulating auctions and trades can lead to losing access. Purchases are handled by Telegram Stars and are not refunded automatically. For anything unclear, contact Support Chat.'),
      }),
      plainRow({
        label: 'Privacy',
        chevron: true,
        onClick: () => legalSheet(
          'Privacy',
          'Waifu Realm stores the Telegram account data needed to run the game: your Telegram ID, display name, username, avatar, collection, coins, trades, messages and settings. We never sell your data. Support and moderation only see what is needed to help you or keep the game fair.'),
      }),
      plainRow({ label: 'Support Chat', chevron: true, onClick: openSupport }),
    ]),
    sectionLabel('Credits'),
    el('p', {
      class: 'st-about-credits',
      text: 'Waifu Realm is built and maintained by the Waifu Realm team.',
    }),
    el('p', { class: 'st-footnote', text: 'Waifu Realm Mini App · Collect, trade and win.' }),
  );
}
