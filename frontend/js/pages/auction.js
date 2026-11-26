import { api } from '../api.js?v=20261126ab';
import { store } from '../store.js?v=20261126ab';
import { navigate, onCleanup } from '../router.js?v=20261126ab';
import {
  el, icon, fmt, toast, emptyState, coinDot, artImg, rarityGem,
} from '../ui.js?v=20261126ab';
import { haptic } from '../tg.js?v=20261126ab';
import { openOptionSheet } from '../filterSheet.js?v=20261126ab';
import { badgeEl } from '../badges.js?v=20261126ab';

const TABS = [
  ['browse', 'Browse'],
  ['mine', 'My Listings'],
  ['bids', 'My Bids'],
];

const SORTS = [
  ['ending', 'Ending soon'],
  ['newest', 'Newest'],
  ['price_low', 'Low price'],
  ['price_high', 'High price'],
];

const TAB_SORT = { browse: 'ending', mine: 'newest', bids: 'ending' };

const RARITIES = [
  { v: null, label: 'All', color: '#9691AE' },
  { v: 1, label: 'Common', color: '#5B8DEF' },
  { v: 2, label: 'Rare', color: '#FF9E45' },
  { v: 3, label: 'Legendary', color: '#FFD166' },
  { v: 4, label: 'Mythic', color: '#5EE7F7' },
  { v: 5, label: 'Astral', color: '#B18CFF' },
  { v: 6, label: 'Seraphic', color: '#FF9ECF' },
];

const STATUS_LABEL = {
  sold: 'Sold',
  completed: 'Completed',
  ended_unsold: 'Ended',
  cancelled: 'Cancelled',
  active: 'Live',
};

function timeLeft(endsAt) {
  const left = new Date(endsAt).getTime() - Date.now();
  if (left <= 0) return null;
  const d = Math.floor(left / 86400000);
  const h = Math.floor((left % 86400000) / 3600000);
  const m = Math.floor((left % 3600000) / 60000);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export async function render(container, params, query = {}) {
  container.classList.add('au-page');
  document.body.classList.add('perf-list-page');
  onCleanup(() => document.body.classList.remove('perf-list-page'));

  const initialTab = query.tab || query.sub;
  let tab = ['browse', 'mine', 'bids'].includes(initialTab) ? initialTab : 'browse';
  let sort = TAB_SORT[tab] || 'ending';
  let rarity = null;
  let q = '';
  let page = 1;
  let loading = false;
  let done = false;
  let reqSeq = 0;
  let cache = [];
  let total = 0;

  /* ---------- header ---------- */
  const tabBadges = {};

  /* ---------- tabs ---------- */
  const tabs = el('div', { class: 'au-tabs', role: 'tablist' });
  const tabBtns = {};
  TABS.forEach(([v, label]) => {
    const badge = el('span', { class: 'au-tab-count', hidden: true });
    tabBadges[v] = badge;
    const btn = el('button', {
      class: 'au-tab' + (v === tab ? ' active' : ''),
      type: 'button',
      role: 'tab',
      'aria-selected': String(v === tab),
      onclick: () => switchTab(v),
    }, el('span', { text: label }), badge);
    tabBtns[v] = btn;
    tabs.append(btn);
  });

  /* ---------- sticky search + filters ---------- */
  const input = el('input', {
    type: 'text',
    placeholder: 'Search character, anime or ID…',
    enterkeyhint: 'search',
    'aria-label': 'Search auctions',
  });
  const clearBtn = el('button', {
    class: 'au-clear',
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

  const sortLabel = el('span', { class: 'au-sort-label', text: labelForSort(sort) });
  const sortBtn = el('button', {
    class: 'au-sort-btn',
    type: 'button',
    'aria-label': 'Sort auctions',
    onclick: () => openSortSheet(),
  }, sortLabel, icon('chevron', '', 1.8));

  const countEl = el('span', { class: 'au-count', text: 'Loading…' });

  const rarityRow = el('div', { class: 'au-rarity-row chips-row' },
    RARITIES.map((r) => el('button', {
      class: 'chip au-rarity' + (rarity === r.v ? ' active' : ''),
      type: 'button',
      'data-rarity': String(r.v),
      onclick: () => setRarity(r.v),
    },
      r.v !== null ? rarityGem(r.color, 8) : null,
      el('span', { text: r.label }),
    )),
  );

  const toolbar = el('div', { class: 'au-toolbar' },
    el('div', { class: 'search-bar au-search' }, icon('search'), input, clearBtn),
    el('div', { class: 'au-meta' }, countEl, sortBtn),
    rarityRow,
  );

  /* ---------- results ---------- */
  const results = el('div', { class: 'au-list' });
  const sentinel = el('div', { class: 'au-sentinel' },
    el('span', { class: 'au-spinner' }),
    el('span', { class: 'au-sentinel-text', text: 'Scroll for more' }),
  );
  sentinel.hidden = true;

  container.append(tabs, toolbar, results, sentinel);

  /* ---------- rendering ---------- */
  function updateStats(stats) {
    if (!stats) return;
    const badgeMap = {
      browse: stats.live ?? 0,
      mine: stats.my_listings ?? 0,
      bids: stats.my_bids ?? 0,
    };
    Object.entries(badgeMap).forEach(([key, n]) => {
      const b = tabBadges[key];
      if (!b) return;
      b.textContent = String(n);
      b.hidden = !n;
    });
  }

  function ownFlag(a, mine, leading) {
    if (mine) return el('span', { class: 'au-flag own', text: 'Yours' });
    if (leading) return el('span', { class: 'au-flag win', text: 'Winning' });
    return null;
  }

  function auctionRow(a) {
    const ch = a.character || {};
    const mine = a.seller_id === store.me?.id;
    const leading = a.status === 'active' && a.current_bidder_id === store.me?.id;
    const active = a.status === 'active';

    const price = active
      ? (a.current_bid ?? a.starting_bid)
      : (a.sale_price ?? a.current_bid ?? a.starting_bid);
    const priceLabel = active
      ? (a.current_bid != null ? 'Current bid' : 'Starting bid')
      : (a.winner_id ? 'Final price' : 'Starting bid');

    const time = active && a.ends_at
      ? el('span', {
          class: 'au-time',
          'data-ends': a.ends_at,
          text: timeLeft(a.ends_at) || 'Ended',
        })
      : el('span', {
          class: `status-pill st-${a.status || 'ended_unsold'}`,
          text: STATUS_LABEL[a.status] || a.status || 'Ended',
        });

    const art = el('div', {
      class: 'au-art rarity-ring',
      style: `--rc:${ch.rarity_color || '#9691AE'}`,
    },
      artImg(ch, 'au-art-img'),
      mine ? el('span', { class: 'au-own-chip', text: 'Yours' }) : null,
    );

    return el('button', {
      class: 'au-row' + (mine ? ' is-mine' : '') + (leading ? ' is-winning' : ''),
      type: 'button',
      onclick: () => { haptic(); navigate(`/auction/${a.id}`); },
    },
      art,
      el('div', { class: 'au-body' },
        el('div', { class: 'au-row-top' },
          el('span', { class: 'au-name', text: ch.name || '#' + a.character_id }),
          time,
        ),
        el('div', { class: 'au-row-sub' },
          el('span', {
            text: `${ch.anime || 'Unknown series'} · ${mine ? 'You' : (a.seller_name || 'Seller')}`,
          }),
          mine ? null : badgeEl(a.seller_badge, { size: 14 })),
        el('div', { class: 'au-tags' },
          el('span', {
            class: 'au-rarity-pill',
            style: `--rc:${ch.rarity_color || '#9691AE'}`,
          },
            rarityGem(ch.rarity_color, 7),
            el('span', { text: ch.rarity_name || '' }),
          ),
          ownFlag(a, mine, leading),
          a.buy_now_price && active
            ? el('span', { class: 'au-flag buy', text: 'Buy Now' })
            : null,
          a.bid_count > 0
            ? el('span', { class: 'au-bidcount',
                text: `${a.bid_count} bid${a.bid_count !== 1 ? 's' : ''}` })
            : null,
        ),
        el('div', { class: 'au-row-bottom' },
          el('div', { class: 'au-pricebox' },
            el('span', { class: 'au-price-label', text: priceLabel }),
            el('span', { class: 'au-price' }, coinDot(12), fmt(price)),
          ),
          el('span', { class: 'au-cta' },
            el('span', { text: active ? (mine ? 'Manage' : 'Bid') : 'Details' }),
            icon('chevron', '', 2)),
        ),
      ),
    );
  }

  function emptyForTab() {
    if (tab === 'browse') {
      return {
        title: q || rarity ? 'No matching auctions' : 'No live auctions',
        sub: q || rarity
          ? 'Try a different search or rarity.'
          : 'Be the first to put a character up for bidding.',
        action: el('button', {
          class: 'btn btn-primary mt-16',
          onclick: () => { haptic(); navigate('/create-auction'); },
          text: 'Create Auction',
        }),
      };
    }
    if (tab === 'mine') {
      return {
        title: "You haven't listed anything",
        sub: 'Pick a character from your harem and set a starting bid.',
        action: el('button', {
          class: 'btn btn-primary mt-16',
          onclick: () => { haptic(); navigate('/create-auction'); },
          text: 'Create Auction',
        }),
      };
    }
    return {
      title: 'No bids yet',
      sub: 'Auctions you bid on will appear here with live status.',
      action: el('button', {
        class: 'btn btn-primary mt-16',
        onclick: () => switchTab('browse'),
        text: 'Browse Auctions',
      }),
    };
  }

  function showEmpty() {
    results.innerHTML = '';
    const m = emptyForTab();
    results.append(emptyState(null, m.title, m.sub, m.action));
  }

  function showSkeleton() {
    results.innerHTML = '';
    for (let i = 0; i < 5; i++) {
      results.append(el('div', { class: 'au-row au-row-skel' },
        el('div', { class: 'skeleton au-skel-art' }),
        el('div', { class: 'au-body' },
          el('div', { class: 'skeleton au-skel-line', style: 'width:62%' }),
          el('div', { class: 'skeleton au-skel-line', style: 'width:42%' }),
          el('div', { class: 'skeleton au-skel-line', style: 'width:74%' }),
        ),
      ));
    }
  }

  function updateCount() {
    const noun = tab === 'mine' ? 'listing' : (tab === 'bids' ? 'bid' : 'auction');
    if (!total) {
      countEl.textContent = `0 ${noun}s`;
      return;
    }
    if (cache.length < total) {
      countEl.textContent = `${fmt(cache.length)} of ${fmt(total)} ${noun}s`;
    } else {
      countEl.textContent = `${fmt(total)} ${noun}${total === 1 ? '' : 's'}`;
    }
  }

  function updateSentinel() {
    if (done || !cache.length) {
      sentinel.hidden = true;
      return;
    }
    sentinel.hidden = false;
    sentinel.classList.toggle('loading', loading);
    sentinel.querySelector('.au-sentinel-text').textContent =
      loading ? 'Loading more…' : 'Scroll for more';
  }

  function syncUrl() {
    const inMarket = !!container.closest('.market-page');
    if (inMarket) {
      container.dispatchEvent(new CustomEvent('auction-tab', {
        detail: tab, bubbles: true,
      }));
      return;
    }
    const hash = '#/auction' + (tab !== 'browse' ? '?tab=' + tab : '');
    try {
      history.replaceState(null, '', location.pathname + location.search + hash);
    } catch (_) {}
  }

  /* ---------- data ---------- */
  async function load(reset = false) {
    if (!reset && (loading || done)) return;
    const seq = ++reqSeq;
    const nextPage = reset ? 1 : page;

    if (reset) {
      page = 1;
      done = false;
      cache = [];
      total = 0;
      showSkeleton();
      countEl.textContent = 'Loading…';
      sentinel.hidden = true;
    }
    loading = true;

    try {
      const opts = { page: nextPage, limit: 30, sort };
      if (tab === 'mine') opts.mine = 1;
      else if (tab === 'bids') opts.my_bids = 1;
      else opts.status = 'active';
      if (q) opts.q = q;
      if (rarity) opts.rarity = rarity;

      const res = await api.get('/auctions', opts);
      if (seq !== reqSeq) return;

      if (res.stats) updateStats(res.stats);
      const items = res.items || [];
      total = res.total ?? 0;

      if (!items.length && reset) {
        cache = [];
        showEmpty();
      } else if (reset) {
        cache = items;
        results.innerHTML = '';
        items.forEach((a) => results.append(auctionRow(a)));
      } else {
        cache.push(...items);
        items.forEach((a) => results.append(auctionRow(a)));
      }

      page = nextPage + 1;
      updateCount();
      done = res.has_more !== undefined ? !res.has_more : items.length < 30;
    } catch (e) {
      if (seq !== reqSeq) return;
      if (reset) {
        cache = [];
        total = 0;
        showEmpty();
        updateCount();
      }
      done = true;
      toast(e.message || 'Failed to load auctions', 'error');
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

  function switchTab(next) {
    if (next === tab) return;
    haptic('light');
    tab = next;
    sort = TAB_SORT[tab] || 'ending';
    sortLabel.textContent = labelForSort(sort);
    Object.entries(tabBtns).forEach(([k, btn]) => {
      btn.classList.toggle('active', k === tab);
      btn.setAttribute('aria-selected', String(k === tab));
    });
    syncUrl();
    reload();
    scrollToResults();
  }

  function setRarity(v) {
    if (rarity === v) return;
    haptic('light');
    rarity = v;
    rarityRow.querySelectorAll('.au-rarity').forEach((b) => {
      b.classList.toggle('active', b.dataset.rarity === String(v));
    });
    reload();
    scrollToResults();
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

  function labelForSort(v) {
    return (SORTS.find(([key]) => key === v) || [null, 'Ending soon'])[1];
  }

  function openSortSheet() {
    openOptionSheet({
      title: 'Sort auctions',
      subtitle: 'Choose what appears first in the list.',
      value: sort,
      options: SORTS.map(([v, label]) => ({
        value: v,
        label,
        sub: v === 'ending' ? 'Auctions closing soonest first' : undefined,
      })),
      onSelect: (v) => {
        if (v === sort) return;
        haptic('light');
        sort = v;
        TAB_SORT[tab] = sort;
        sortLabel.textContent = labelForSort(sort);
        reload();
        scrollToResults();
      },
    });
  }

  const io = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) load(false);
  }, { rootMargin: '520px' });
  io.observe(sentinel);
  onCleanup(() => io.disconnect());

  // live countdowns
  const ticker = setInterval(() => {
    results.querySelectorAll('.au-time[data-ends]').forEach((node) => {
      const left = new Date(node.dataset.ends).getTime() - Date.now();
      node.textContent = left <= 0 ? 'Ended' : (timeLeft(node.dataset.ends) || 'Ended');
      node.classList.toggle('hot', left > 0 && left < 5 * 60000);
      if (left <= 0) node.classList.add('ended');
    });
  }, 30000);
  onCleanup(() => clearInterval(ticker));

  await load(true);
}
