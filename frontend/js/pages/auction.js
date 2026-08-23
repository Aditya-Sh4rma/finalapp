import { api } from '../api.js';
import { store } from '../store.js';
import { navigate, onCleanup } from '../router.js';
import { el, icon, fmt, skeletonGrid, emptyState, toast } from '../ui.js';
import { haptic } from '../tg.js';

const TABS = [
  ['browse', 'Browse'],
  ['mine', 'My Listings'],
  ['bids', 'My Bids'],
];

export async function render(container, params, query) {
  let tab = 'browse';
  if (query.tab === 'mine') tab = 'mine';
  else if (query.tab === 'bids') tab = 'bids';

  const tabs = el('div', { class: 'pill-tabs' });
  TABS.forEach(([v, label]) => {
    tabs.append(el('button', {
      class: `pill-tab${v === tab ? ' active' : ''}`,
      text: label,
      onclick: (e) => {
        haptic();
        tab = v;
        tabs.querySelectorAll('.pill-tab').forEach((t) => t.classList.remove('active'));
        e.currentTarget.classList.add('active');
        reload();
      },
    }));
  });

  const chipsRow = el('div', { class: 'chips-row' });
  const sorts = [['ending', '⏱ Ending soon'], ['newest', '🆕 Newest'], ['price_low', '↓ Price'], ['price_high', '↑ Price']];
  let sort = 'ending';
  sorts.forEach(([v, l]) => chipsRow.append(
    el('button', {
      class: `chip${v === sort ? ' active' : ''}`,
      text: l,
      onclick: (e) => {
        sort = v;
        chipsRow.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
        e.currentTarget.classList.add('active');
        reload();
      },
    }),
  ));

  container.append(tabs);
  if (tab === 'browse') container.append(chipsRow);

  const list = el('div', { class: 'auc-list' },
    el('div', { class: 'skeleton', style: 'height:126px;border-radius:17px' }),
    el('div', { class: 'skeleton', style: 'height:126px;border-radius:17px' }),
  );
  container.append(list);

  const fab = el('button', { class: 'fab', title: 'Create auction' }, icon('plus'));
  fab.addEventListener('click', () => { haptic(); navigate('/create-auction'); });
  container.append(fab);
  onCleanup(() => fab.remove());

  async function load() {
    list.innerHTML = '';
    try {
      const q = { limit: 30 };
      if (tab === 'mine') q.mine = 1;
      else if (tab === 'bids') q.my_bids = 1;
      else { q.status = 'active'; q.sort = sort; }
      const res = await api.get('/auctions', q);
      list.innerHTML = '';

      if (!res.items.length) {
        const msgs = {
          browse: ['No auctions right now', 'List a character and start the bidding war!'],
          mine: ["You haven't listed anything", 'Pick a character from your harem to create an auction.'],
          bids: ['No bids yet', 'Auctions you bid on will appear here.'],
        };
        list.style.display = 'block';
        list.append(emptyState('gavel', msgs[tab][0], msgs[tab][1],
          el('button', { class: 'btn btn-primary mt-16', onclick: () => navigate(tab === 'bids' ? '/auction' : '/create-auction'), text: tab === 'bids' ? 'Browse auctions' : 'Create Auction' })));
        return;
      }

      res.items.forEach((a) => list.append(auctionRow(a)));
    } catch (e) {
      list.innerHTML = '';
      list.append(emptyState('x', 'Failed to load', e.message));
    }
  }

  function reload() { load(); }

  await load();

  function auctionRow(a) {
    const c = a.character || {};
    const row = el('a', { class: 'auc-row', href: `#/auction/${a.id}` });
    const thumb = el('img', { class: 'auc-thumb', src: c.img_url, loading: 'lazy', style: `--rc:${c.rarity_color}` });

    const price = a.status === 'active'
      ? (a.current_bid ?? a.starting_bid)
      : (a.sale_price ?? a.current_bid ?? a.starting_bid);
    const priceLabel = a.status === 'active'
      ? (a.current_bid != null ? 'Current bid' : 'Starting bid')
      : a.status;

    const mine = a.seller_id === store.me?.id;
    const leading = a.status === 'active' && a.current_bidder_id === store.me?.id;

    const body = el('div', { class: 'body' },
      el('div', {},
        el('span', { class: 'nm', text: c.name || '#' + a.character_id }),
        a.buy_now_price ? el('span', { class: 'bn-flag', text: 'BUY NOW' }) : null,
      ),
      el('div', { class: 'sub', text: `${c.rarity_emoji || ''} ${c.rarity_name || ''} ${c.anime ? '· ' + c.anime : ''}` }),
      mine ? el('div', { class: 'sub cyan-text fw-800', text: 'Your listing' }) :
        leading ? el('div', { class: 'sub success-text fw-800', text: '🏆 Highest bidder — you!' }) : null,
      el('div', { class: 'bidbar' },
        el('span', {},
          el('span', { class: 'muted fs-11', text: priceLabel + ' ' }),
          el('span', { class: 'price-tag fs-14', text: fmt(price) }),
        ),
        a.ends_at && a.status === 'active'
          ? timerChip(a.ends_at)
          : statusPill(a.status),
      ),
    );
    row.append(thumb, body);
    return row;
  }

  function timerChip(endsAt) {
    const chip = el('span', { class: 'timer-chip', 'data-ends': endsAt },
      icon('clock'), el('span', { text: '—' }));
    startTimer(chip);
    return chip;
  }

  function statusPill(s) {
    const labels = {
      sold: 'SOLD', completed: 'COMPLETED', ended_unsold: 'ENDED',
      cancelled: 'CANCELLED', active: 'LIVE',
    };
    return el('span', { class: `status-pill st-${s}`, text: labels[s] || s.toUpperCase() });
  }

  function startTimer(chip) {
    const span = chip.querySelector('span');
    const update = () => {
      const left = new Date(chip.dataset.ends).getTime() - Date.now();
      if (left <= 0) { span.textContent = 'ended'; chip.classList.add('hot'); iv && clearInterval(iv); return; }
      const d = Math.floor(left / 86400000);
      const h = Math.floor((left % 86400000) / 3600000);
      const m = Math.floor((left % 3600000) / 60000);
      const s = Math.floor((left % 60000) / 1000);
      span.textContent = d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m ${s}s`;
      if (left < 5 * 60000) chip.classList.add('hot');
    };
    const iv = setInterval(update, 1000);
    update();
    timers.push(iv);
  }
}

const timers = [];
onCleanup(() => timers.forEach(clearInterval));
