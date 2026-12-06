import { el, icon, brandMark, toast } from './ui.js?v=20261205b';
import { store } from './store.js?v=20261205b';
import { navigate, startRouter, registerRoutes } from './router.js?v=20261205b';
import { init as tgInit, isTelegram, looksLikeTelegram, waitForTelegram, haptic, syncChrome, startParam } from './tg.js?v=20261205b';
import { initTheme, syncFromServer } from './theme.js?v=20261205b';
import { api, devAuth } from './api.js?v=20261205b';
import { openUserSearch } from './userDirectory.js?v=20261205b';
import { initMediaShield } from './mediaShield.js?v=20261205b';

import * as home from './pages/home.js?v=20261205b';
import * as tasks from './pages/tasks.js?v=20261205c';
import * as lounge from './pages/lounge.js?v=20261206fix3';
import * as market from './pages/market.js?v=20261205b';
import * as character from './pages/character.js?v=20261205b';
import * as search from './pages/search.js?v=20261205b';
import * as spin from './pages/spin.js?v=20261205b';
import * as auction from './pages/auction.js?v=20261205b';
import * as auctionDetail from './pages/auctionDetail.js?v=20261205b';
import * as createAuction from './pages/createAuction.js?v=20261205b';
import * as trades from './pages/trades.js?v=20261205b';
import * as tradeNew from './pages/tradeNew.js?v=20261205b';
import * as globalChat from './pages/globalChat.js?v=20261206fix4';
import * as announcements from './pages/announcements.js?v=20261205b';
import * as notifications from './pages/notifications.js?v=20261205b';
import * as profile from './pages/profile.js?v=20261205b';
import * as editProfile from './pages/editProfile.js?v=20261205b';
import * as userProfile from './pages/userProfile.js?v=20261205b';
import * as leaderboard from './pages/leaderboard.js?v=20261205b';
import * as transactions from './pages/transactions.js?v=20261205b';
import * as wallet from './pages/wallet.js?v=20261205b';
import * as settings from './pages/settings.js?v=20261205b';
import * as premium from './premium.js?v=20261205b';
import * as admin from './pages/admin.js?v=20261205b';
import * as brickStacker from '../brickstacker/game.js?v=20261205b';
import * as mines from '../mines/game.js?v=20261205b';
import * as pacman from '../pacman/page.js?v=20261205b';
import * as musicLobby from '../music/lobby.js?v=20261205b';
import * as musicRoom from '../music/room.js?v=20261205b';

/* Keep native copy/save menus out of the app. Text fields stay editable so
   paste and normal keyboard editing still work. */
function lockNativeMenus() {
  const isEditable = (target) => target instanceof Element
    && !!target.closest('input, textarea, [contenteditable=""], [contenteditable="true"]');

  document.addEventListener('contextmenu', (e) => {
    if (!isEditable(e.target)) e.preventDefault();
  }, { capture: true });

  document.addEventListener('dragstart', (e) => {
    const target = e.target;
    if (target instanceof Element && target.closest('img, a')) e.preventDefault();
  });
}

function renderTopbar() {
  const bar = document.getElementById('topbar');
  bar.innerHTML = '';

  const brand = el('button', {
    class: 'brand',
    type: 'button',
    'aria-label': 'Waifu Realm home',
    onclick: () => navigate('/'),
  },
    el('div', { class: 'brand-copy' },
      el('span', { text: 'Waifu Realm' }),
    ),
  );

  const searchBtn = el('button', {
    class: 'icon-btn top-search-btn',
    type: 'button',
    title: 'Search players',
    'aria-label': 'Search players',
    onclick: () => { haptic(); openUserSearch(); },
  }, icon('search'));

  const walletBtn = el('button', {
    class: 'wallet-pill',
    type: 'button',
    title: 'Wallet',
    'aria-label': 'Open wallet',
    onclick: () => { haptic(); navigate('/wallet'); },
  }, icon('wallet', 'wallet-pill-ic', 2),
  el('span', { class: 'wallet-pill-label', text: 'Wallet' }));

  const bellBtn = el('button', {
    class: 'icon-btn',
    title: 'Notifications',
    onclick: () => { haptic(); navigate('/notifications'); },
  }, icon('bell'));

  if (store.me?.unread_notifications) {
    bellBtn.append(el('span', {
      class: 'badge-dot',
      text: store.me.unread_notifications > 99 ? '99+' : String(store.me.unread_notifications),
    }));
  }

  bar.append(brand, el('div', { class: 'top-actions' }, searchBtn, walletBtn, bellBtn));
}

function renderTabbar() {
  const bar = document.getElementById('tabbar');
  bar.innerHTML = '';

  const mk = (key, path, ic, label) =>
    el('button', {
      class: 'tab-item',
      type: 'button',
      'data-key': key,
      'aria-label': label,
      onclick: () => navigate(path),
    },
      el('span', { class: 'tab-ic' }, icon(ic)),
      el('span', { class: 'tab-label', text: label }),
    );

  bar.append(
    mk('/', '/', 'house', 'Home'),
    mk('/lounge', '/lounge', 'sofa', 'Lounge'),
    mk('/spin', '/spin', 'gamepad-2', 'Game'),
    mk('/market', '/market', 'shopping-cart', 'Market'),
    mk('/profile', '/profile', 'user-round', 'Profile'),
  );
}

function devKeyUrl(devId, key) {
  const search = new URLSearchParams(location.search);
  const hash = location.hash || '';
  if (search.get('dev_id') || !hash.includes('dev_id')) {
    search.set('dev_id', devId);
    search.set('dev_key', key);
    return `${location.pathname}?${search.toString()}${hash}`;
  }
  const [routePart, queryPart] = hash.split('?');
  const hp = new URLSearchParams(queryPart || '');
  hp.set('dev_id', devId);
  hp.set('dev_key', key);
  return `${location.pathname}${location.search}#${routePart.replace(/^#/, '')}?${hp.toString()}`;
}

function renderGate(devId = '') {
  const app = document.getElementById('app');
  let openUrl = '';
  const open = el('button', {
    class: 'btn btn-primary gate-open',
    type: 'button',
    hidden: true,
    onclick: () => { if (openUrl) location.href = openUrl; },
  }, 'Open Mini App');
  const retry = el('button', {
    class: 'btn btn-ghost gate-retry',
    type: 'button',
    onclick: () => location.reload(),
  }, 'Retry');

  app.innerHTML = '';
  const hint = el('p', {
    class: 'gate-hint muted',
    text: devId
      ? 'Dev access needs the server DEV_KEY. Paste it above to continue.'
      : 'If you opened this link inside Telegram, tap “Open Mini App”.',
  });
  const keyForm = devId ? (() => {
    const keyInput = el('input', {
      type: 'password',
      class: 'gate-dev-input',
      placeholder: 'DEV_KEY',
      autocomplete: 'current-password',
      'aria-label': 'Dev key',
      required: true,
    });
    const form = el('form', { class: 'gate-dev-form' },
      el('label', { class: 'gate-dev-label', text: 'Dev key' }),
      keyInput,
      el('button', { class: 'btn btn-primary', type: 'submit' }, 'Continue'),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const key = keyInput.value.trim();
      if (key) location.replace(devKeyUrl(devId, key));
    });
    return form;
  })() : null;

  app.append(
    el('div', { class: 'gate' },
      el('div', { class: 'g-logo' }, brandMark(76)),
      el('h1', { style: 'font-size:22px', text: 'Open Waifu Realm in Telegram' }),
      el('p', {
        class: 'muted gate-copy',
        text: 'Launch the Mini App from the bot to start collecting.',
      }),
      keyForm,
      el('div', { class: 'gate-actions' }, open, retry),
      hint,
    ),
  );

  fetch('/api/v1/public-config', {
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((cfg) => {
      const bot = String((cfg && cfg.bot_username) || '').replace(/^@/, '').trim();
      if (!bot) return;
      /* Main Mini App link — no short name needed (short-name links only
         work when that exact BotFather app exists). */
      openUrl = `https://t.me/${encodeURIComponent(bot)}?startapp=chat`;
      open.hidden = false;
    })
    .catch(() => {});
}

async function applyStartParam() {
  const raw = startParam().trim();
  if (!raw) return;

  let target = '';
  if (raw === 'chat') {
    target = '/chat';
  } else if (raw === 'notifications') {
    target = '/notifications';
  } else if (raw.startsWith('join_')) {
    const rid = raw.slice(5);
    try {
      const res = await api.post(
        `/music/rooms/${encodeURIComponent(rid)}/join`, {}, { timeout: 15000 });
      target = `/music/room/${res.room_id || rid}`;
    } catch (e) {
      toast(e.message || 'Could not join that room', 'error');
      target = '/music';
    }
  } else if (raw.startsWith('decline_')) {
    const rid = raw.slice(8);
    try {
      await api.post(
        `/music/rooms/${encodeURIComponent(rid)}/invite/decline`, {});
      toast('Invite declined');
    } catch (e) {
      toast(e.message || 'Could not decline invite', 'error');
    }
    target = '/notifications';
  } else if (raw.startsWith('room_')) {
    target = `/music/room/${raw.slice(5)}`;
  } else if (raw.startsWith('/')) {
    target = raw;
  }
  if (!target) return;

  /* URL se start payload hatao — page refresh par action dobara na chale. */
  try {
    const u = new URL(location.href);
    u.searchParams.delete('startapp');
    u.searchParams.delete('tgWebAppStartParam');
    history.replaceState(null, '', u.pathname + u.search + u.hash);
  } catch (_) {}
  navigate(target);
}

async function bootstrap() {
  const initialTheme = initTheme();
  tgInit();
  syncChrome(initialTheme);
  registerRoutes([
    { pattern: '/', page: home },
    { pattern: '/tasks', page: tasks },
    { pattern: '/lounge', page: lounge },
    { pattern: '/market', page: market },
    {
      pattern: '/harem',
      page: {
        render: (container, params, query) => {
          try {
            history.replaceState(null, '', location.pathname + location.search + '#/market');
          } catch (_) {}
          return market.render(container, params, { ...query, tab: 'harem' });
        },
      },
    },
    { pattern: '/char/:id', page: character },
    { pattern: '/search', page: search },
    { pattern: '/spin', page: spin },
    { pattern: '/spin/play', page: { render: spin.renderPlay } },
    { pattern: '/music', page: musicLobby },
    { pattern: '/music/room/:id', page: musicRoom },
    { pattern: '/auction', page: auction },
    { pattern: '/auction/:id', page: auctionDetail },
    { pattern: '/create-auction', page: createAuction },
    { pattern: '/trades', page: trades },
    { pattern: '/trades/new', page: tradeNew },
    { pattern: '/chat', page: globalChat },
    { pattern: '/updates', page: announcements },
    { pattern: '/notifications', page: notifications },
    { pattern: '/profile', page: profile },
    { pattern: '/profile/edit', page: editProfile },
    { pattern: '/user/:id', page: userProfile },
    { pattern: '/leaderboard', page: leaderboard },
    { pattern: '/wallet', page: wallet },
    { pattern: '/transactions', page: transactions },
    { pattern: '/settings', page: settings },
    { pattern: '/settings/theme', page: { render: settings.renderTheme } },
    { pattern: '/settings/notifications', page: { render: settings.renderNotifications } },
    { pattern: '/settings/about', page: { render: settings.renderAbout } },
    { pattern: '/premium', page: premium },
    { pattern: '/admin', page: admin },
    { pattern: '/brickstacker', page: brickStacker },
    { pattern: '/mines', page: mines },
    { pattern: '/pacman', page: pacman },
  ]);

  if (!isTelegram()) {
    const dev = devAuth();
    if (!(dev?.id && dev?.key)) {
      if (!dev?.id) {
        if (looksLikeTelegram()) await waitForTelegram(1800);
        if (!isTelegram()) {
          renderGate();
          return;
        }
      } else {
        renderGate(dev.id);
        return;
      }
    }
  }

  renderTabbar();
  store.onChange(renderTopbar);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) store.refreshMe();
  });
  await store.refreshMe();
  syncFromServer(store.me?.theme_preference);
  renderTopbar();
  await applyStartParam();
  startRouter();
  setInterval(() => store.refreshMe(), 30000);
}

lockNativeMenus();
initMediaShield();
bootstrap();
