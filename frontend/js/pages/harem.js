import { api } from '../api.js?v=20261126ah';
import { store } from '../store.js?v=20261126ah';
import { navigate, onCleanup } from '../router.js?v=20261126ah';
import {
  el, icon, fmt, toast, charCard, skeletonGrid, emptyState,
  openSheet, artImg, rarityGem,
} from '../ui.js?v=20261126ah';
import { haptic } from '../tg.js?v=20261126ah';
import { openOptionSheet } from '../filterSheet.js?v=20261126ah';

const RARITIES = [
  { v: null, label: 'All rarities', color: '#9691AE' },
  { v: 1, label: 'Common', color: '#5B8DEF' },
  { v: 2, label: 'Rare', color: '#FF9E45' },
  { v: 3, label: 'Legendary', color: '#FFD166' },
  { v: 4, label: 'Mythic', color: '#5EE7F7' },
  { v: 5, label: 'Astral', color: '#B18CFF' },
  { v: 6, label: 'Seraphic', color: '#FF9ECF' },
];

const SCOPES = [
  ['all', 'All'],
  ['favorites', 'Favorites'],
];

const SORTS = [
  ['recent', 'Recent'],
  ['count', 'Copies'],
  ['value', 'Value'],
  ['rarity', 'Rarity'],
  ['name', 'Name'],
];

const VIEW_KEY = 'wr_harem_view';
const SCROLL_KEY = 'wr_harem_scroll';

// Keep the default harem on screen when the page is reopened. A silent
// refresh keeps it current without clearing the grid or showing skeletons.
let listCache = null; // { owner, items, total, stats, page, done }

function rememberScroll() {
  try {
    sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ y: window.scrollY, t: Date.now() }));
  } catch (_) {}
}

function takeSavedScroll() {
  try {
    const raw = sessionStorage.getItem(SCROLL_KEY);
    sessionStorage.removeItem(SCROLL_KEY);
    if (!raw) return 0;
    const saved = JSON.parse(raw);
    if (!saved || !saved.y || Date.now() - saved.t > 60000) return 0;
    return saved.y;
  } catch (_) { return 0; }
}

function savedView() {
  try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'; }
  catch (_) { return 'grid'; }
}

export async function render(container) {
  container.classList.add('hm-page');
  document.body.classList.add('perf-list-page');
  onCleanup(() => document.body.classList.remove('perf-list-page'));

  const cacheOwner = String(store.me?.id ?? '');
  const cachedList = listCache && listCache.owner === cacheOwner ? listCache : null;

  let rarity = null;
  let sort = 'recent';
  let scope = 'all';
  let q = '';
  let view = savedView();
  let page = cachedList ? cachedList.page : 1;
  let loading = false;
  let done = cachedList ? cachedList.done : false;
  let reqSeq = 0;
  let cache = cachedList ? cachedList.items.slice() : [];
  let total = cachedList ? cachedList.total : 0;
  let stats = cachedList ? cachedList.stats : null;

  /* ---------- sticky search + filters ---------- */
  const input = el('input', {
    type: 'text',
    placeholder: 'Search name, anime or ID…',
    enterkeyhint: 'search',
    'aria-label': 'Search harem',
  });
  const clearBtn = el('button', {
    class: 'hm-clear',
    type: 'button',
    'aria-label': 'Clear search',
    hidden: true,
    onclick: () => {
      input.value = '';
      clearBtn.hidden = true;
      if (q) { q = ''; reload(); }
      input.focus();
    },
  }, icon('x'));

  const filterBtn = el('button', {
    class: 'hm-icon-btn hm-filter-btn',
    type: 'button',
    'aria-label': 'Filter by rarity',
    onclick: () => openRaritySheet(),
  }, icon('sliders'));

  const gridBtn = el('button', {
    class: 'hm-view-btn' + (view === 'grid' ? ' active' : ''),
    type: 'button',
    'aria-label': 'Grid view',
    onclick: () => setView('grid'),
  }, icon('grid'));
  const listBtn = el('button', {
    class: 'hm-view-btn' + (view === 'list' ? ' active' : ''),
    type: 'button',
    'aria-label': 'List view',
    onclick: () => setView('list'),
  }, icon('list'));

  const scopeRow = el('div', { class: 'hm-scopes' },
    SCOPES.map(([v, label]) => el('button', {
      class: `chip hm-scope${v === scope ? ' active' : ''}`,
      'data-scope': v,
      type: 'button',
      text: label,
      onclick: () => setScope(v),
    })),
  );

  const countEl = el('span', { class: 'hm-count', text: 'Loading…' });

  const sortLabel = el('span', { class: 'hm-sort-label', text: 'Sort · Recent' });
  const sortBtn = el('button', {
    class: 'hm-sort-btn',
    type: 'button',
    'aria-label': 'Sort harem',
    onclick: () => openSortSheet(),
  }, sortLabel, icon('chevron', '', 1.9));

  const toolbar = el('div', { class: 'hm-toolbar' },
    el('div', { class: 'hm-searchrow' },
      el('div', { class: 'search-bar hm-search' }, icon('search'), input, clearBtn),
      filterBtn,
      el('div', { class: 'hm-view' }, gridBtn, listBtn),
    ),
    scopeRow,
    el('div', { class: 'hm-meta' }, countEl, sortBtn),
  );

  /* ---------- results ---------- */
  const results = el('div', { class: 'char-grid hm-results' });
  const sentinel = el('div', { class: 'hm-sentinel' },
    el('span', { class: 'hm-spinner' }),
    el('span', { class: 'hm-sentinel-text', text: 'Scroll for more' }),
  );
  sentinel.hidden = true;

  container.append(toolbar, results, sentinel);

  /* ---------- rendering ---------- */
  function heartFor(c) {
    return c.favorited
      ? el('span', { class: 'fav-heart' }, icon('heart-filled'))
      : null;
  }

  function makeGridItem(c) {
    const card = charCard(c, {
      count: c.owned,
      onClick: () => { rememberScroll(); haptic(); navigate(`/char/${c.id}`); },
    });
    const art = card.querySelector('.char-art');
    if (art) {
      const heart = heartFor(c);
      if (heart) art.append(heart);
      if (c.available <= 0) {
        art.append(el('span', { class: 'hm-state-chip locked' },
          icon('lock'), 'Locked'));
      } else if (c.available < c.owned) {
        art.append(el('span', { class: 'hm-state-chip',
          text: `${c.available} ready` }));
      }
    }
    return card;
  }

  function makeRow(c) {
    const art = el('div', {
      class: 'hm-row-art rarity-ring',
      style: `--rc:${c.rarity_color || '#9691AE'}`,
    });
    art.append(artImg(c, 'hm-row-img'));
    const heart = heartFor(c);
    if (heart) art.append(heart);

    return el('button', {
      class: 'hm-row',
      type: 'button',
      onclick: () => { rememberScroll(); haptic(); navigate(`/char/${c.id}`); },
    },
      art,
      el('div', { class: 'hm-row-body' },
        el('div', { class: 'hm-row-top' },
          el('span', { class: 'hm-row-name', text: c.name }),
          el('span', {
            class: 'hm-row-state' + (c.available <= 0 ? ' locked' : ''),
            text: c.available <= 0 ? 'Locked' : `${c.available} ready`,
          }),
        ),
        el('div', { class: 'hm-row-sub', text: c.anime || 'Unknown series' }),
        el('div', { class: 'hm-row-meta' },
          el('span', {
            class: 'hm-mini-rarity',
            style: `--rc:${c.rarity_color || '#9691AE'}`,
          },
            rarityGem(c.rarity_color, 7),
            el('span', { text: c.rarity_name || '' }),
          ),
          el('span', { text: `${c.owned} owned` }),
          el('span', { text: `ID #${c.id}` }),
        ),
      ),
      el('span', { class: 'hm-row-chev' }, icon('back')),
    );
  }

  function makeItem(c) {
    return view === 'list' ? makeRow(c) : makeGridItem(c);
  }

  function applyViewClass() {
    results.className = (view === 'list' ? 'hm-list' : 'char-grid') + ' hm-results';
    gridBtn.classList.toggle('active', view === 'grid');
    listBtn.classList.toggle('active', view === 'list');
  }

  function renderAll() {
    applyViewClass();
    results.innerHTML = '';
    if (!cache.length) {
      results.append(emptyState(
        null,
        q || rarity || scope !== 'all' ? 'No matches found' : 'Your harem is empty',
        q || rarity || scope !== 'all'
          ? 'Try a different search or filter.'
          : 'Catch characters in the bot or spin to win them!',
        q || rarity || scope !== 'all'
          ? el('button', {
              class: 'btn btn-ghost mt-16',
              onclick: resetFilters,
              text: 'Clear filters',
            })
          : el('button', {
              class: 'btn btn-primary mt-16',
              onclick: () => navigate('/spin'),
              text: 'Spin Now',
            }),
      ));
      return;
    }
    cache.forEach((c) => results.append(makeItem(c)));
  }

  function showSkeleton() {
    applyViewClass();
    results.innerHTML = '';
    if (view === 'list') {
      for (let i = 0; i < 6; i++) {
        results.append(el('div', { class: 'hm-row hm-row-skel' },
          el('div', { class: 'skeleton hm-skel-art' }),
          el('div', { class: 'hm-row-body' },
            el('div', { class: 'skeleton hm-skel-line', style: 'width:58%' }),
            el('div', { class: 'skeleton hm-skel-line', style: 'width:38%' }),
          ),
        ));
      }
    } else {
      results.append(...skeletonGrid(6).children);
    }
  }

  function filtersActive() {
    return !!q || rarity !== null || scope !== 'all';
  }

  function updateCount() {
    if (!stats) {
      countEl.textContent = loading ? 'Loading…' : '0 characters';
      return;
    }
    if (filtersActive()) {
      countEl.textContent = cache.length < total
        ? `${fmt(cache.length)} of ${fmt(total)} match${total === 1 ? '' : 'es'}`
        : `${fmt(total)} match${total === 1 ? '' : 'es'}`;
      return;
    }
    // Count unique characters only; copies stay visible on each card.
    const unique = stats.characters ?? total;
    countEl.textContent = `${fmt(unique)} character${unique === 1 ? '' : 's'}`;
  }

  function updateSentinel() {
    if (done || !cache.length) {
      sentinel.hidden = true;
      return;
    }
    sentinel.hidden = false;
    sentinel.classList.toggle('loading', loading);
    sentinel.querySelector('.hm-sentinel-text').textContent =
      loading ? 'Loading more…' : 'Scroll for more';
  }

  function updateFilterBtn() {
    filterBtn.classList.toggle('active', !!rarity);
    filterBtn.setAttribute('aria-label', rarity
      ? `Rarity filter: ${RARITIES.find((r) => r.v === rarity)?.label}`
      : 'Filter by rarity');
    filterBtn.title = rarity
      ? RARITIES.find((r) => r.v === rarity)?.label || 'Filter'
      : 'Filter by rarity';
  }

  /* ---------- data ---------- */
  function buildQuery(nextPage) {
    const opts = {
      q: q || undefined,
      rarity,
      sort,
      page: nextPage,
      limit: 30,
    };
    if (scope === 'favorites') opts.favorite = 1;
    return opts;
  }

  function isDefaultView() {
    return !q && rarity === null && scope === 'all' && sort === 'recent';
  }

  function sameItems(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      const x = a[i];
      const y = b[i];
      if (x.id !== y.id || x.owned !== y.owned || x.available !== y.available
          || !!x.favorited !== !!y.favorited || !!x.locked !== !!y.locked
          || x.value !== y.value) return false;
    }
    return true;
  }

  function saveListCache() {
    if (!isDefaultView()) return;
    listCache = {
      owner: cacheOwner,
      items: cache.slice(),
      total,
      stats,
      page,
      done,
    };
  }

  async function load(reset = false, { silent = false } = {}) {
    if (!reset && (loading || done)) return;
    const seq = ++reqSeq;
    const nextPage = reset ? 1 : page;
    loading = true;

    if (reset) {
      page = 1;
      done = false;
      if (!silent) {
        cache = [];
        total = 0;
        stats = null;
        showSkeleton();
        updateCount();
        sentinel.hidden = true;
      }
    } else {
      updateSentinel();
    }

    try {
      const res = await api.get('/harem', buildQuery(nextPage));
      if (seq !== reqSeq) return;

      const items = res.items || [];
      total = res.total ?? 0;
      if (res.stats) stats = res.stats;
      const hasMore = res.has_more !== undefined
        ? !!res.has_more
        : items.length >= 30;

      if (reset) {
        if (!silent || !sameItems(cache, items)) {
          cache = items;
          renderAll();
        }
        page = 2;
        done = !hasMore;
        updateCount();
      } else {
        cache.push(...items);
        items.forEach((c) => results.append(makeItem(c)));
        page = nextPage + 1;
        done = !hasMore;
        updateCount();
      }
      saveListCache();
    } catch (e) {
      if (seq !== reqSeq) return;
      if (reset) {
        if (!silent) {
          cache = [];
          total = 0;
          renderAll();
          updateCount();
          done = true;
        }
      } else {
        done = true;
      }
      if (!silent) toast(e.message || 'Failed to load harem', 'error');
    } finally {
      if (seq === reqSeq) {
        loading = false;
        updateSentinel();
      }
    }
  }

  function reload() {
    load(true);
  }

  function scrollToResults() {
    if (window.scrollY < 140) return;
    requestAnimationFrame(() => results.scrollIntoView({
      block: 'start', behavior: 'smooth',
    }));
  }

  function setScope(v) {
    if (scope === v) return;
    haptic('light');
    scope = v;
    scopeRow.querySelectorAll('.hm-scope').forEach((b) => {
      b.classList.toggle('active', b.dataset.scope === v);
    });
    reload();
    scrollToResults();
  }

  function setView(v) {
    if (view === v) return;
    haptic('light');
    view = v;
    try { localStorage.setItem(VIEW_KEY, v); } catch (_) {}
    renderAll();
    updateSentinel();
  }

  function setRarity(v) {
    if (rarity === v) return;
    haptic('light');
    rarity = v;
    updateFilterBtn();
    reload();
    scrollToResults();
  }

  function resetFilters() {
    q = '';
    rarity = null;
    scope = 'all';
    sort = 'recent';
    input.value = '';
    clearBtn.hidden = true;
    sortLabel.textContent = 'Sort · Recent';
    scopeRow.querySelectorAll('.hm-scope').forEach((b) => {
      b.classList.toggle('active', b.dataset.scope === 'all');
    });
    updateFilterBtn();
    reload();
  }

  function openRaritySheet() {
    openOptionSheet({
      title: 'Filter by rarity',
      subtitle: 'Show one rarity, or keep the full collection.',
      value: rarity,
      options: RARITIES.map((r) => ({
        value: r.v,
        label: r.label,
        color: r.color,
        sub: r.v === null ? 'Every character in your harem' : undefined,
      })),
      onSelect: (v) => setRarity(v),
      clearLabel: rarity === null ? '' : 'Clear rarity filter',
    });
  }

  function openSortSheet() {
    openOptionSheet({
      title: 'Sort by',
      subtitle: 'Choose how your collection is ordered.',
      value: sort,
      options: SORTS.map(([v, label]) => ({
        value: v,
        label,
        sub: v === 'rarity' ? 'Highest rarity first' : undefined,
      })),
      onSelect: (v) => {
        if (v === sort) return;
        haptic('light');
        sort = v;
        sortLabel.textContent = 'Sort · ' + labelForSort(v);
        reload();
        scrollToResults();
      },
    });
  }

  function labelForSort(v) {
    return (SORTS.find(([key]) => key === v) || [null, 'Recent'])[1];
  }

  /* ---------- events ---------- */
  let deb = null;
  input.addEventListener('input', () => {
    clearBtn.hidden = !input.value;
    clearTimeout(deb);
    deb = setTimeout(() => {
      const next = input.value.trim();
      if (next === q) return;
      q = next;
      reload();
    }, 280);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      input.blur();
    }
  });

  updateFilterBtn();
  applyViewClass();

  const io = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) load(false);
  }, { rootMargin: '520px' });
  io.observe(sentinel);
  onCleanup(() => io.disconnect());

  if (cachedList) {
    renderAll();
    updateCount();
    updateSentinel();
    if (cachedList.page <= 2) load(true, { silent: true });
  } else {
    await load(true);
  }

  // Returning from a character detail: restore the previous scroll spot.
  const backY = takeSavedScroll();
  if (backY > 0) {
    for (let i = 0; i < 4 && !done; i++) {
      if (document.documentElement.scrollHeight >= backY + window.innerHeight) break;
      await load(false);
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => window.scrollTo(0, backY));
    });
  }
}
