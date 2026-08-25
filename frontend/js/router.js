import { el, icon } from './ui.js';

const routes = [];
const pageEl = () => document.getElementById('page');
let cleanupFns = [];
let navSeq = 0; // monotonically increasing navigation generation
let navController = new AbortController();

/** Signal for the CURRENT navigation. GET requests issued by a page are
 *  aborted automatically when the user navigates away, so stale pages can
 *  never saturate the backend queue and delay the active page. */
export function currentNavSignal() {
  return navController.signal;
}

export function registerRoutes(defs) {
  defs.forEach(({ pattern, page }) => {
    // Accept either a bare render function or a page module exporting render().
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

export function navigate(hash) {
  location.hash = hash;
}

function parseHash() {
  let raw = location.hash || '';

  // Every internal route starts with "#/". Anything else in the fragment is a
  // launch parameter blob injected by Telegram (tgWebAppData=… on some clients,
  // or raw auth_date=/query_id=/user=… on others) -> resolve to Home and
  // normalize the address bar so refresh/reopen behave identically.
  if (!raw || !raw.startsWith('#/')) {
    try {
      history.replaceState(null, '', location.pathname + location.search + '#/');
    } catch (_) {}
    return { path: '/', query: {} };
  }

  return parseHashFrom(raw);
}

function parseHashFrom(raw) {
  let h = raw.slice(1); // drop leading '#'
  const qIdx = h.indexOf('?');
  let query = {};
  if (qIdx >= 0) {
    const qs = new URLSearchParams(h.slice(qIdx + 1));
    for (const [k, v] of qs.entries()) {
      if (!/^tg[A-Z]/.test(k)) query[k] = v; // never treat Telegram params as app state
    }
    h = h.slice(0, qIdx);
  }
  return { path: h || '/', query };
}

export async function renderRoute() {
  navController.abort();                 // kill stale pages' in-flight GETs
  navController = new AbortController();
  const gen = ++navSeq;                    // this navigation's generation id
  import('./ui.js').then((m) => m.stopAllPageTimers());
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

  setActiveTab(path);                      // nav state always follows the LAST event

  // Each navigation renders into its OWN view node. A superseded page keeps
  // mutating its orphaned node - which is no longer in the document - so a
  // slow async render can never overwrite the currently displayed page.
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
    if (gen !== navSeq && view.parentNode) view.remove(); // stale finish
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
  document.querySelectorAll('.tab-item').forEach((t) => t.classList.remove('active'));
  let key = '/';
  if (path.startsWith('/harem') || path.startsWith('/char')) key = '/harem';
  else if (path.startsWith('/spin') || path.startsWith('/uno')) key = '/spin';
  else if (path.startsWith('/auction')) key = '/auction';
  else if (path === '/profile') key = '/profile';
  else if (path === '/' ) key = '/';
  const tab = document.querySelector(`.tab-item[data-key="${key}"]`);
  if (tab) tab.classList.add('active');
}

export function startRouter() {
  window.addEventListener('hashchange', renderRoute);
  return renderRoute();
}
