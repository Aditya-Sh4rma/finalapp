import { el, icon, fmt } from './ui.js';
import { store } from './store.js';
import { navigate, startRouter, registerRoutes } from './router.js';
import { init as tgInit, isTelegram, haptic } from './tg.js';
import { initTheme, syncFromServer } from './theme.js';
import { api } from './api.js';

import * as home from './pages/home.js';
import * as lounge from './pages/lounge.js';
import * as market from './pages/market.js';
import * as harem from './pages/harem.js';
import * as character from './pages/character.js';
import * as search from './pages/search.js';
import * as spin from './pages/spin.js';
import * as auction from './pages/auction.js';
import * as auctionDetail from './pages/auctionDetail.js';
import * as createAuction from './pages/createAuction.js';
import * as trades from './pages/trades.js';
import * as tradeNew from './pages/tradeNew.js';
import * as globalChat from './pages/globalChat.js';
import * as notifications from './pages/notifications.js';
import * as profile from './pages/profile.js';
import * as leaderboard from './pages/leaderboard.js';
import * as transactions from './pages/transactions.js';
import * as settings from './pages/settings.js';
import * as unoLobby from '../uno/lobby.js';
import * as unoRoom from '../uno/room.js';
import * as brickStacker from '../brickstacker/game.js';
import * as mines from '../mines/game.js';
import * as musicLobby from '../music/lobby.js';
import * as musicRoom from '../music/room.js';

function renderTopbar() {
  const bar = document.getElementById('topbar');
  bar.innerHTML = '';

  const brand = el('a', { class: 'brand', href: '#/' },
    el('span', { class: 'logo' }, icon('gem')),
    el('div', {},
      el('span', { text: 'Character Realm' }),
      el('small', { text: 'COLLECT · TRADE · WIN' }),
    ),
  );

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

  bar.append(brand, el('div', { class: 'top-actions' }, coinsPill, bellBtn));
}

function coinIconSpan() {
  return el('span', { class: 'coin-ic' });
}

function renderTabbar() {
  const bar = document.getElementById('tabbar');
  bar.innerHTML = '';

  const mk = (key, href, ic, label) =>
    el('a', { class: 'tab-item', 'data-key': key, href }, icon(ic), label);

  bar.append(
    mk('/', '#/', 'home', 'Home'),
    mk('/lounge', '#/lounge', 'sofa', 'Lounge'),
    (() => {
      const wrap = el('div', { class: 'tab-spin-wrap' });
      wrap.append(el('button', {
        class: 'tab-spin',
        onclick: () => { haptic(); navigate('/spin'); },
      }, icon('zap')));
      return wrap;
    })(),
    mk('/market', '#/market', 'market', 'Market'),
    mk('/profile', '#/profile', 'user', 'Profile'),
  );
}

async function bootstrap() {
  initTheme();
  tgInit();
  registerRoutes([
    { pattern: '/', page: home },
    { pattern: '/lounge', page: lounge },
    { pattern: '/market', page: market },
    { pattern: '/harem', page: harem },
    { pattern: '/char/:id', page: character },
    { pattern: '/search', page: search },
    { pattern: '/spin', page: spin },
    { pattern: '/spin/play', page: { render: spin.renderPlay } },
    { pattern: '/uno', page: unoLobby },
    { pattern: '/uno/room/:id', page: unoRoom },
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
    { pattern: '/leaderboard', page: leaderboard },
    { pattern: '/transactions', page: transactions },
    { pattern: '/settings', page: settings },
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

window.addEventListener('error', (ev) => {
  const pre = document.createElement('pre');
  pre.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#900;color:#fff;padding:12px;font-size:11px;white-space:pre-wrap;word-break:break-all;margin:0';
  pre.textContent = 'JS ERROR: ' + (ev.message || 'unknown') + ' | ' + (ev.filename || '?') + ':' + (ev.lineno || '?');
  document.body.prepend(pre);
});
window.addEventListener('unhandledrejection', (ev) => {
  const pre = document.createElement('pre');
  pre.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#960;color:#fff;padding:12px;font-size:11px;white-space:pre-wrap;word-break:break-all;margin:0';
  pre.textContent = 'PROMISE FAIL: ' + ((ev.reason && (ev.reason.message || ev.reason)) || 'unknown');
  document.body.prepend(pre);
});

bootstrap();
