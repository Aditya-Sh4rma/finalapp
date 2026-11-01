import { el, icon, fmt } from './ui.js?v=20261101a';
import { store } from './store.js?v=20261101a';
import { navigate, startRouter, registerRoutes } from './router.js?v=20261101a';
import { init as tgInit, isTelegram, haptic, syncChrome } from './tg.js?v=20261101a';
import { initTheme, syncFromServer } from './theme.js?v=20261101a';
import { api } from './api.js?v=20261101a';
import { openUserSearch } from './userDirectory.js?v=20261101a';

import * as home from './pages/home.js?v=20261101a';
import * as lounge from './pages/lounge.js?v=20261101a';
import * as market from './pages/market.js?v=20261101a';
import * as character from './pages/character.js?v=20261101a';
import * as search from './pages/search.js?v=20261101a';
import * as spin from './pages/spin.js?v=20261101a';
import * as auction from './pages/auction.js?v=20261101a';
import * as auctionDetail from './pages/auctionDetail.js?v=20261101a';
import * as createAuction from './pages/createAuction.js?v=20261101a';
import * as trades from './pages/trades.js?v=20261101a';
import * as tradeNew from './pages/tradeNew.js?v=20261101a';
import * as globalChat from './pages/globalChat.js?v=20261101a';
import * as notifications from './pages/notifications.js?v=20261101a';
import * as profile from './pages/profile.js?v=20261101a';
import * as userProfile from './pages/userProfile.js?v=20261101a';
import * as leaderboard from './pages/leaderboard.js?v=20261101a';
import * as transactions from './pages/transactions.js?v=20261101a';
import * as settings from './pages/settings.js?v=20261101a';
import * as brickStacker from '../brickstacker/game.js?v=20261101a';
import * as mines from '../mines/game.js?v=20261101a';
import * as musicLobby from '../music/lobby.js?v=20261101a';
import * as musicRoom from '../music/room.js?v=20261101a';

function renderTopbar() {
  const bar = document.getElementById('topbar');
  bar.innerHTML = '';
  bar.oncontextmenu = (e) => e.preventDefault();

  const brand = el('button', {
    class: 'brand',
    type: 'button',
    'aria-label': 'Waifu Realm home',
    onclick: () => navigate('/'),
  },
    el('div', {},
      el('span', { text: 'Waifu Realm' }),
      el('small', { text: 'COLLECT · TRADE · WIN' }),
    ),
  );

  const searchBtn = el('button', {
    class: 'icon-btn top-search-btn',
    type: 'button',
    title: 'Search players',
    'aria-label': 'Search players',
    onclick: () => { haptic(); openUserSearch(); },
  }, icon('search'));

  const coinsPill = el('button', {
    class: 'coin-pill',
    onclick: () => navigate('/transactions'),
  }, coinIconSpan(), el('span', { id: 'topbar-coins', text: fmt(store.coins) }));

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

  bar.append(brand, el('div', { class: 'top-actions' }, searchBtn, coinsPill, bellBtn));
}

function coinIconSpan() {
  return el('span', { class: 'coin-ic' });
}

function renderTabbar() {
  const bar = document.getElementById('tabbar');
  bar.innerHTML = '';
  bar.oncontextmenu = (e) => e.preventDefault();

  const mk = (key, path, ic, label) =>
    el('button', {
      class: 'tab-item',
      type: 'button',
      'data-key': key,
      onclick: () => navigate(path),
    }, icon(ic), label);

  bar.append(
    mk('/', '/', 'home', 'Home'),
    mk('/lounge', '/lounge', 'sofa', 'Lounge'),
    (() => {
      const wrap = el('div', { class: 'tab-spin-wrap' });
      wrap.append(el('button', {
        class: 'tab-spin',
        type: 'button',
        'aria-label': 'Spin',
        onclick: () => { haptic(); navigate('/spin'); },
      }, icon('zap')));
      return wrap;
    })(),
    mk('/market', '/market', 'market', 'Market'),
    mk('/profile', '/profile', 'user', 'Profile'),
  );
}

async function bootstrap() {
  const initialTheme = initTheme();
  tgInit();
  syncChrome(initialTheme);
  registerRoutes([
    { pattern: '/', page: home },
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
    { pattern: '/notifications', page: notifications },
    { pattern: '/profile', page: profile },
    { pattern: '/user/:id', page: userProfile },
    { pattern: '/leaderboard', page: leaderboard },
    { pattern: '/transactions', page: transactions },
    { pattern: '/settings', page: settings },
    { pattern: '/settings/theme', page: { render: settings.renderTheme } },
    { pattern: '/brickstacker', page: brickStacker },
    { pattern: '/mines', page: mines },
  ]);

  if (!isTelegram()) {
    const devId = new URLSearchParams(location.search).get('dev_id');
    if (!devId) {
      document.getElementById('app').innerHTML = `
        <div class="gate">
          <div class="g-logo">WR</div>
          <h1 style="font-size:22px">Waifu Realm</h1>
          <p class="muted" style="max-width:280px;font-size:14px">
            This game runs inside Telegram. Open the bot and launch the Mini App to start collecting.
          </p>
        </div>`;
      return;
    }
  }

  renderTabbar();
  store.onChange(renderTopbar);
  await store.refreshMe();
  syncFromServer(store.me?.theme_preference);
  renderTopbar();
  startRouter();
  setInterval(() => store.refreshMe(), 30000);
}

bootstrap();
