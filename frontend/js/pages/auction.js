import { api } from '../api.js';
import { store } from '../store.js';
import { navigate, onCleanup } from '../router.js';
import { el, icon, fmt, emptyState, coinDot } from '../ui.js';
import { haptic } from '../tg.js';

const TABS = [
  ['browse', 'Browse'],
  ['mine', 'My Listings'],
  ['bids', 'My Bids'],
];

const SORTS = [
  ['ending', 'Ending Soon'],
  ['newest', 'Newly Listed'],
  ['price_low', 'Lowest Price'],
  ['price_high', 'Highest Price'],
];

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

export async function render(container, params, query) {
  let tab = query.tab === 'mine' ? 'mine'
          : query.tab === 'bids' ? 'bids' : 'browse';

  /* ---- header ---- */
  container.append(
    el('div', { class: 'row-between mb-12' },
      el('div', {},
        el('h2', { class: 'fs-20 fw-800', text: 'Auction' }),
        el('p', { class: 'muted fs-12 mt-8',
                  text: 'Buy, sell, and compete for rare characters.' }),
      ),
    ),
  );

  /* ---- tabs ---- */
  const tabs = el('div', { class: 'pill-tabs' });
  TABS.forEach(([v, label]) => {
    tabs.append(el('button', {
      class: `pill-tab${v === tab ? ' active' : ''}`,
      text: label,
      onclick: (e) => {
        haptic(); tab = v;
        tabs.querySelectorAll('.pill-tab').forEach(t => t.classList.remove('active'));
        e.currentTarget.classList.add('active');
        chipsRow.style.display = tab === 'browse' ? '' : 'none';
        load();
      },
    }));
  });
  container.append(tabs);

  /* ---- sort chips (browse only) ---- */
  let sort = 'ending';
  const chipsRow = el('div', { class: 'chips-row' });
  SORTS.forEach(([v, label]) => {
    chipsRow.append(el('button', {
      class: `chip${v === sort ? ' active' : ''}`,
      text: label,
      onclick: (e) => {
        haptic(); sort = v;
        chipsRow.querySelectorAll('.chip').forEach(x => x.classList.remove('active'));
        e.currentTarget.classList.add('active');
        load();
      },
    }));
  });
  container.append(chipsRow);
  if (tab !== 'browse') chipsRow.style.display = 'none';

  /* ---- list container ---- */
  const grid = el('div', { class: 'auc-grid' },
    el('div', { class: 'skeleton', style: 'aspect-ratio:.82;border-radius:18px' }),
    el('div', { class: 'skeleton', style: 'aspect-ratio:.82;border-radius:18px' }),
  );
  container.append(grid);

  /* ---- FAB ---- */
  const fab = el('button', { class: 'fab', title: 'Create Auction' }, icon('plus'));
  fab.addEventListener('click', () => { haptic(); navigate('/create-auction'); });
  container.append(fab);
  onCleanup(() => fab.remove());

  /* ---- card builder (compact two-column collectible card) ---- */
  function aucCard(a) {
    const ch = a.character || {};
    const mine = a.seller_id === store.me?.id;
    const leading = a.status === 'active' && a.current_bidder_id === store.me?.id;

    const price = a.status === 'active'
      ? (a.current_bid ?? a.starting_bid)
      : (a.sale_price ?? a.current_bid ?? a.starting_bid);
    const priceLabel = a.status !== 'active'
      ? a.status
      : (a.current_bid != null ? 'Current Bid' : 'Starting Bid');

    const art = el('div', { class: 'ac-art' });
    if (ch.img_url) {
      art.append(el('img', { src: ch.img_url, loading: 'lazy', alt: ch.name || '' }));
    }
    if (a.buy_now_price && a.status === 'active')
      art.append(el('span', { class: 'ac-flag', style: 'position:absolute;top:8px;right:8px;background:rgba(0,0,0,.55);color:#fff', text: 'Buy Now' }));

    const body = el('div', { class: 'ac-body' },
      el('div', { class: 'ac-name', text: ch.name || '#' + a.character_id }),
      el('div', { class: 'ac-sub', text: `${ch.rarity_emoji || ''} ${ch.rarity_name || ''}`.trim() }),
      el('div', { class: 'ac-sub', text: ch.anime || '' }),
      mine ? el('div', { class: 'your-listing', text: 'Your listing' }) : null,
      leading ? el('div', { class: 'your-listing success-text', text: 'Winning' }) : null,

      el('div', { class: 'ac-label', text: priceLabel }),
      el('div', { class: 'ac-price' }, coinDot(13), fmt(price)),

      el('div', { class: 'ac-foot' },
        a.ends_at && a.status === 'active'
          ? el('span', {}, `${timeLeft(a.ends_at) ?? ''} left`)
          : el('span', {}, statusLabel(a.status)),
        a.bid_count > 0 ? el('span', {}, `${a.bid_count} bid${a.bid_count !== 1 ? 's' : ''}`) : null,
      ),
    );
    return el('div', { class: 'auc-card', onclick: () => { haptic(); navigate(`/auction/${a.id}`); } }, art, body);
  }

  function statusPill(s) {
    const map = { sold: 'Sold', completed: 'Completed', ended_unsold: 'Ended',
                  cancelled: 'Cancelled', active: 'Live' };
    return el('span', { class: `status-pill st-${s}`, text: map[s] || s });
  }
  function statusLabel(s) {
    return { sold: 'Sold', completed: 'Completed', ended_unsold: 'Ended',
             cancelled: 'Cancelled' }[s] || '';
  }

  async function load() {
    grid.innerHTML = '';
    grid.append(
      el('div', { class: 'skeleton', style: 'aspect-ratio:.82;border-radius:18px' }),
      el('div', { class: 'skeleton', style: 'aspect-ratio:.82;border-radius:18px' }));
    try {
      const q = { limit: 30 };
      if (tab === 'mine') q.mine = 1;
      else if (tab === 'bids') q.my_bids = 1;
      else { q.status = 'active'; q.sort = sort; }
      const res = await api.get('/auctions', q);
      grid.innerHTML = '';

      if (!res.items.length) {
        grid.style.display = 'block';
        const msgs = {
          browse: ['No auctions right now', 'List one of your characters to start the bidding.'],
          mine: ["You haven't listed anything", 'Pick a character from your Harem to create an auction.'],
          bids: ['No bids yet', 'Auctions you participate in will appear here.'],
        };
        grid.append(emptyState(
          'gavel', msgs[tab][0], msgs[tab][1],
          el('button', { class: 'btn btn-primary mt-16',
                         onclick: () => navigate(tab === 'bids' ? '/auction' : '/create-auction'),
                         text: tab === 'bids' ? 'Browse Auctions' : 'Create Auction' })));
        return;
      }

      res.items.forEach((a) => grid.append(aucCard(a)));
    } catch (e) {
      grid.innerHTML = '';
      grid.append(emptyState('x', 'Failed to load', e.message));
    }
  }

  await load();

  // live countdown ticker
  const iv = setInterval(() => {
    grid.querySelectorAll('[data-ends]').forEach((el) => {
      const left = new Date(el.dataset.ends).getTime() - Date.now();
      el.textContent = left <= 0 ? 'Ended' : (timeLeft(el.dataset.ends) ?? '') + ' left';
      el.parentElement.classList.toggle('hot', left < 5 * 60000);
    });
  }, 30000);
  onCleanup(() => clearInterval(iv));
}
