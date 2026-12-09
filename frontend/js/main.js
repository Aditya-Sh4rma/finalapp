import { el, icon, brandMark, toast } from './ui.js?v=20261209a';
import { store } from './store.js?v=20261209a';
import { navigate, startRouter, registerRoutes } from './router.js?v=20261209a';
import { init as tgInit, isTelegram, looksLikeTelegram, waitForTelegram, haptic, syncChrome, startParam } from './tg.js?v=20261209a';
import { initTheme, syncFromServer, getTheme } from './theme.js?v=20261209a';
import { api, devAuth } from './api.js?v=20261209a';
import { openUserSearch } from './userDirectory.js?v=20261209a';
import { initMediaShield } from './mediaShield.js?v=20261209a';
import { homeBgm } from './homeBgm.js?v=20261209a';

/* Home stays eager (first screen). Every other page is split into its own
   module so launch only downloads the code the user can see right now. */
import * as home from './pages/home.js?v=20261209a';

const lazyPage = (loader, name = 'render') => ({
  render: async (container, params, query) => {
    const slot = el('div', { class: 'route-loading' },
      el('span', { class: 'spinner', 'aria-hidden': 'true' }));
    container.append(slot);
    try {
      const mod = await loader();
      slot.remove();
      return mod[name](container, params, query);
    } catch (err) {
      slot.remove();
      throw err;
    }
  },
});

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

function paintHomeBgmButton(btn, isMuted) {
  btn.innerHTML = '';
  btn.append(icon(isMuted ? 'volumeOff' : 'volumeOn'));
  const label = isMuted ? 'Unmute background music' : 'Mute background music';
  btn.setAttribute('aria-label', label);
  btn.setAttribute('aria-pressed', isMuted ? 'true' : 'false');
  btn.title = label;
  btn.classList.toggle('is-muted', isMuted);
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

  const bgmBtn = el('button', {
    class: 'icon-btn home-bgm-btn',
    type: 'button',
  });
  paintHomeBgmButton(bgmBtn, homeBgm.muted);
  bgmBtn.hidden = !document.body.classList.contains('home-bg-active');
  bgmBtn.addEventListener('click', () => {
    haptic();
    paintHomeBgmButton(bgmBtn, homeBgm.toggleMute());
  });

  if (store.me?.unread_notifications) {
    bellBtn.append(el('span', {
      class: 'badge-dot',
      text: store.me.unread_notifications > 99 ? '99+' : String(store.me.unread_notifications),
    }));
  }

  bar.append(brand, el('div', { class: 'top-actions' }, searchBtn, walletBtn, bgmBtn, bellBtn));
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

  /* URL se start payload hatao — page refresh par action dobara na chale.
     Hash bhi yahin set karo: router abhi start hua hai, isliye ek hi render
     hona chahiye (navigate() ek extra hashchange render trigger karta hai). */
  try {
    const u = new URL(location.href);
    u.searchParams.delete('startapp');
    u.searchParams.delete('tgWebAppStartParam');
    u.hash = `#${target}`;
    history.replaceState(null, '', u.pathname + u.search + u.hash);
    return;
  } catch (_) {}
  navigate(target);
}

/* Keep the boot curtain up until the first route has painted its data and the
   app stylesheets are active. Timeouts make sure a dead request can never
   trap the user on the loader. */
async function revealApp() {
  try {
    await Promise.race([
      window.__WR_CSS_READY || Promise.resolve(),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
  } catch (_) {}
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (typeof window.__WR_HIDE_BOOT === 'function') window.__WR_HIDE_BOOT();
  }));
}

async function bootstrap() {
  const initialTheme = initTheme();
  tgInit();
  syncChrome(initialTheme);
  registerRoutes([
    { pattern: '/', page: home },
    { pattern: '/tasks', page: lazyPage(() => import('./pages/tasks.js?v=20261209a')) },
    { pattern: '/lounge', page: lazyPage(() => import('./pages/lounge.js?v=20261209a')) },
    { pattern: '/market', page: lazyPage(() => import('./pages/market.js?v=20261209a')) },
    {
      pattern: '/harem',
      page: {
        render: async (container, params, query) => {
          try {
            history.replaceState(null, '', location.pathname + location.search + '#/market');
          } catch (_) {}
          const mod = await import('./pages/market.js?v=20261209a');
          return mod.render(container, params, { ...query, tab: 'harem' });
        },
      },
    },
    { pattern: '/char/:id', page: lazyPage(() => import('./pages/character.js?v=20261209a')) },
    { pattern: '/search', page: lazyPage(() => import('./pages/search.js?v=20261209a')) },
    { pattern: '/spin', page: lazyPage(() => import('./pages/spin.js?v=20261209a')) },
    { pattern: '/spin/play', page: lazyPage(() => import('./pages/spin.js?v=20261209a'), 'renderPlay') },
    { pattern: '/music', page: lazyPage(() => import('../music/lobby.js?v=20261209a')) },
    { pattern: '/music/room/:id', page: lazyPage(() => import('../music/room.js?v=20261209a')) },
    { pattern: '/auction', page: lazyPage(() => import('./pages/auction.js?v=20261209a')) },
    { pattern: '/auction/:id', page: lazyPage(() => import('./pages/auctionDetail.js?v=20261209a')) },
    { pattern: '/create-auction', page: lazyPage(() => import('./pages/createAuction.js?v=20261209a')) },
    { pattern: '/trades', page: lazyPage(() => import('./pages/trades.js?v=20261209a')) },
    { pattern: '/trades/new', page: lazyPage(() => import('./pages/tradeNew.js?v=20261209a')) },
    { pattern: '/chat', page: lazyPage(() => import('./pages/globalChat.js?v=20261209a')) },
    { pattern: '/updates', page: lazyPage(() => import('./pages/announcements.js?v=20261209a')) },
    { pattern: '/notifications', page: lazyPage(() => import('./pages/notifications.js?v=20261209a')) },
    { pattern: '/profile', page: lazyPage(() => import('./pages/profile.js?v=20261209a')) },
    { pattern: '/profile/edit', page: lazyPage(() => import('./pages/editProfile.js?v=20261209a')) },
    { pattern: '/user/:id', page: lazyPage(() => import('./pages/userProfile.js?v=20261209a')) },
    { pattern: '/leaderboard', page: lazyPage(() => import('./pages/leaderboard.js?v=20261209a')) },
    { pattern: '/wallet', page: lazyPage(() => import('./pages/wallet.js?v=20261209a')) },
    { pattern: '/transactions', page: lazyPage(() => import('./pages/transactions.js?v=20261209a')) },
    { pattern: '/settings', page: lazyPage(() => import('./pages/settings.js?v=20261209a')) },
    { pattern: '/settings/theme', page: lazyPage(() => import('./pages/settings.js?v=20261209a'), 'renderTheme') },
    { pattern: '/settings/notifications', page: lazyPage(() => import('./pages/settings.js?v=20261209a'), 'renderNotifications') },
    { pattern: '/settings/about', page: lazyPage(() => import('./pages/settings.js?v=20261209a'), 'renderAbout') },
    { pattern: '/premium', page: lazyPage(() => import('./premium.js?v=20261209a')) },
    { pattern: '/admin', page: lazyPage(() => import('./pages/admin.js?v=20261209a')) },
    { pattern: '/brickstacker', page: lazyPage(() => import('../brickstacker/game.js?v=20261209a')) },
    { pattern: '/mines', page: lazyPage(() => import('../mines/game.js?v=20261209a')) },
    { pattern: '/pacman', page: lazyPage(() => import('../pacman/page.js?v=20261209a')) },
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
  renderTopbar();

  /* /me is not required for the first screen. Load it in parallel and let
     the topbar pick up wallet/badge data when it arrives. */
  store.refreshMe()
    .then((me) => {
      syncFromServer(me?.theme_preference);
      syncChrome(getTheme());
    })
    .catch(() => {});

  await applyStartParam();
  setInterval(() => store.refreshMe(), 30000);
  return { route: startRouter() };
}

async function boot() {
  let routeReady = null;
  try {
    const started = await bootstrap();
    routeReady = started?.route || null;
  } catch (e) {
    console.error('Bootstrap error:', e);
  } finally {
    if (routeReady) {
      await Promise.race([
        routeReady.catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 9000)),
      ]);
    }
    await revealApp();
  }
}

lockNativeMenus();
initMediaShield();
boot();
