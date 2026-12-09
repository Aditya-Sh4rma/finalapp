import { el, icon } from './ui.js?v=20261209a';
import { setBackButton } from './tg.js?v=20261209a';
import { homeBgm } from './homeBgm.js?v=20261209a';

const routes = [];
const pageEl = () => document.getElementById('page');
let cleanupFns = [];
let navSeq = 0;
let navController = new AbortController();

export function currentNavSignal() {
  return navController.signal;
}

export function registerRoutes(defs) {
  defs.forEach(({ pattern, page }) => {
    const fn = typeof page === 'function' ? page : page && page.render;
    if (typeof fn !== 'function') {
      throw new Error(
        `Route "${pattern}": page must be a function or export render()`
      );
    }
    const keys = [];
    const rx = new RegExp(
      '^' + pattern.replace(/:[^/]+/g, (m) => { keys.push(m.slice(1)); return '([^/]+)'; }) + '$'
    );
    routes.push({ rx, keys, page: fn });
  });
}

function isGameRoute(path) {
  return path === '/brickstacker' || path === '/mines' || path === '/pacman'
    || path.startsWith('/spin/play') || path.startsWith('/music/room/');
}

export function navigate(hash) {
  const target = hash.replace(/^#/, '').split('?')[0];
  const current = parseHash().path;
  /* Leaving an immersive game replaces its history entry. Otherwise the
     native back button would drop the player straight back into a game they
     already exited. */
  if (isGameRoute(current) && !isGameRoute(target)) {
    const next = hash.startsWith('#') ? hash : `#${hash}`;
    try {
      history.replaceState(null, '', location.pathname + location.search + next);
    } catch (_) {
      location.hash = hash;
      return;
    }
    renderRoute();
    return;
  }
  location.hash = hash;
}

function parseHash() {
  let raw = location.hash || '';

  if (!raw || !raw.startsWith('#/')) {
    try {
      history.replaceState(null, '', location.pathname + location.search + '#/');
    } catch (_) {}
    return { path: '/', query: {} };
  }

  return parseHashFrom(raw);
}

function parseHashFrom(raw) {
  let h = raw.slice(1);
  const qIdx = h.indexOf('?');
  let query = {};
  if (qIdx >= 0) {
    const qs = new URLSearchParams(h.slice(qIdx + 1));
    for (const [k, v] of qs.entries()) {
      if (!/^tg[A-Z]/.test(k)) query[k] = v;
    }
    h = h.slice(0, qIdx);
  }
  return { path: h || '/', query };
}

export async function renderRoute() {
  navController.abort();
  navController = new AbortController();
  const gen = ++navSeq;
  import('./ui.js?v=20261209a').then((m) => m.stopAllPageTimers());
  runCleanups();
  const { path, query } = parseHash();

  let match = null, params = {};
  for (const r of routes) {
    const m = path.match(r.rx);
    if (m) {
      match = r;
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      break;
    }
  }

  setActiveTab(path);
  setChrome(path);
  setBackButton(path !== '/', () => {
    if (window.history.length > 1) history.back();
    else navigate('/');
  });

  const host = pageEl();
  host.innerHTML = '';
  window.scrollTo(0, 0);
  const view = el('div', { class: 'page-view', 'data-gen': String(gen) });
  host.append(view);

  if (!match) {
    view.append(el('div', { class: 'empty-state' },
      el('h3', { text: 'Page not found' }),
      el('p', { text: 'This page does not exist.' }),
    ));
    return;
  }

  try {
    await match.page(view, params, query);
    if (gen !== navSeq && view.parentNode) view.remove();
  } catch (e) {
    console.error('Page error:', e);
    if (gen !== navSeq) return;
    view.innerHTML = '';
    view.append(el('div', { class: 'empty-state' },
      el('div', { class: 'es-icon' }, icon('x')),
      el('h3', { text: 'Something went wrong' }),
      el('p', { text: e.message || 'Please try again.' }),
    ));
  }
}

export function onCleanup(fn) {
  cleanupFns.push(fn);
}

function runCleanups() {
  cleanupFns.forEach((fn) => { try { fn(); } catch (_) {} });
  cleanupFns = [];
}

function setActiveTab(path) {
  document.querySelectorAll('.tab-item').forEach((t) => {
    t.classList.remove('active');
    t.removeAttribute('aria-current');
  });
  let key = '/';
  if (path.startsWith('/lounge') || path.startsWith('/chat')
      || path.startsWith('/music') || path.startsWith('/updates')) key = '/lounge';
  else if (path.startsWith('/spin') || path.startsWith('/brickstacker') || path.startsWith('/mines')) key = '/spin';
  else if (path.startsWith('/market') || path.startsWith('/harem') || path.startsWith('/char') || path.startsWith('/auction') || path.startsWith('/trades')) key = '/market';
  else if (path.startsWith('/profile') || path.startsWith('/settings') || path.startsWith('/transactions') || path.startsWith('/user/') || path.startsWith('/admin')) key = '/profile';
  else if (path === '/') key = '/';
  const tab = document.querySelector(`.tab-item[data-key="${key}"]`);
  if (tab) {
    tab.classList.add('active');
    tab.setAttribute('aria-current', 'page');
  }
}

/* ============================================================
   CHROME CONTROL:
   - /music/*                 -> TOPBAR hidden
   - /music/room/*            -> TABBAR bhi hidden (immersive)
   - /profile + /settings/*   -> custom headers, TOPBAR hidden
   - /transactions            -> custom header, TOPBAR hidden
   - baaki pages              -> sab wapas visible
   ============================================================ */

function setChrome(path) {
  const inHome = path === '/' || path === '/home';
  const inMusic = path.startsWith('/music');
  const inRoom = path.startsWith('/music/room/');
  const inProfile = path === '/profile';
  const inProfileEdit = path === '/profile/edit';
  const inPublicProfile = path.startsWith('/user/');
  const inCharDetail = path.startsWith('/char/');
  const inSpinPlay = path === '/spin/play';
  const inPacman = path === '/pacman';
  const inSettings = path.startsWith('/settings');
  const inPremium = path === '/premium';
  const inAdmin = path.startsWith('/admin');
  const inTransactions = path === '/transactions';
  const inWallet = path === '/wallet';
  const inUpdates = path === '/updates';
  const hideTopbar = inMusic || inProfile || inProfileEdit || inPublicProfile
    || inCharDetail || inSpinPlay || inPacman || inSettings || inPremium || inAdmin
    || inTransactions || inWallet || inUpdates;

  document.body.classList.toggle('immersive-page', inRoom);
  document.body.classList.toggle('home-bg-active', inHome);
  homeBgm.setHomeActive(inHome);

  /* Assign the wallpaper only when Home has actually been reached. The empty
     <img> in index.html keeps the boot path and every other route free of the
     extra decode + memory cost. */
  const homeBg = document.getElementById('home-bg');
  if (homeBg) {
    const bgImg = homeBg.querySelector('.home-bg-img');
    if (inHome && bgImg && bgImg.dataset.bgAssigned !== '1') {
      bgImg.dataset.bgAssigned = '1';
      bgImg.src = '/assets/home/home-bg.webp';
    }
  }
  const bgmBtn = document.querySelector('.home-bgm-btn');
  if (bgmBtn) bgmBtn.hidden = !inHome;

  document.body.classList.toggle('profile-shell',
    inProfile || inProfileEdit || inPublicProfile);
  document.body.classList.toggle('settings-shell', inSettings || inPremium || inWallet);
  document.body.classList.toggle('char-detail-shell', inCharDetail);
  document.body.classList.toggle('spin-play-shell', inSpinPlay);
  document.body.classList.toggle('pacman-shell', inPacman);
  document.body.classList.toggle('no-topbar',
    inProfile || inProfileEdit || inPublicProfile || inSettings || inAdmin
    || inTransactions || inWallet || inUpdates);

  const tabbar = document.getElementById('tabbar');
  if (tabbar) tabbar.style.display = (inRoom || inPremium || inPacman) ? 'none' : '';

  const topbar = document.getElementById('topbar');
  if (topbar) topbar.style.display = hideTopbar ? 'none' : '';
}

export function startRouter() {
  window.addEventListener('hashchange', renderRoute);
  return renderRoute();
}
