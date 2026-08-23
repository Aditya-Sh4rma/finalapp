import { api } from '../api.js';
import { store } from '../store.js';
import { navigate, onCleanup } from '../router.js';
import {
  el, icon, fmt, toast, confirmDialog, rarityBadge,
  cdTimer, coinDot, avatarEl,
} from '../ui.js';
import { haptic } from '../tg.js';

export async function render(container, params) {
  const aid = params.id;
  let pollIv = null;
  onCleanup(() => pollIv && clearInterval(pollIv));

  container.append(
    el('div', { class: 'skeleton', style: 'aspect-ratio:16/10;border-radius:22px' }),
    el('div', { class: 'skeleton mt-12', style: 'height:90px;border-radius:18px' }),
  );

  let a;
  try {
    a = await api.get(`/auctions/${aid}`);
  } catch (e) {
    container.innerHTML = '';
    container.append(el('div', { class: 'empty-state' },
      el('h3', { text: 'Auction not found' }),
      el('p', { text: e.message }),
    ));
    return;
  }

  container.innerHTML = '';
  const c = a.character || {};
  const isSeller = a.seller_id === store.me?.id;

  /* Hero */
  container.append(
    el('div', { style: 'position:relative' },
      el('button', { class: 'back-btn', onclick: () => history.back() }, icon('back')),
      el('div', { class: 'char-hero', style: 'aspect-ratio:16/12' },
        el('img', { src: c.img_url, alt: c.name }),
        el('div', { class: 'hero-fade' }),
        el('div', { class: 'hero-body' },
          el('h1', { text: c.name, style: 'font-size:20px' }),
          el('div', { class: 'hero-tags' },
            rarityBadge(c.rarity_name, c.rarity_emoji, c.rarity_color),
            el('span', { class: 'chip', style: 'padding:2px 8px;font-size:10.5px', text: `ID #${a.character_id}` }),
            a.buy_now_price ? el('span', { class: 'bn-flag', text: 'BUY NOW' }) : null,
          ),
        ),
      ),
    ),
  );

  /* Countdown */
  const timerWrap = el('div', {});
  container.append(timerWrap);
  renderTimer();

  /* Bid info */
  const infoCard = el('div', { class: 'card mt-12' });
  container.append(infoCard);
  renderInfo();

  /* Action area */
  const actionWrap = el('div', { class: 'mt-12' });
  container.append(actionWrap);
  renderActions();

  /* Bid history */
  const histCard = el('div', { class: 'card mt-12' },
    el('div', { class: 'fw-800 fs-14 mb-8', text: `Bid History (${a.bids.length})` }),
  );
  if (!a.bids.length) {
    histCard.append(el('p', { class: 'muted fs-13', text: 'No bids yet. Be the first!' }));
  } else {
    a.bids.forEach((b, i) => {
      histCard.append(
        el('div', { class: 'bh-row' },
          avatarEl(b.bidder_name),
          el('span', { class: i === 0 ? 'bh-top grow' : 'grow', text: b.bidder_name + (i === 0 ? ' · top bid' : '') }),
          el('span', { class: i === 0 ? 'price-tag' : 'fw-700 muted', text: fmt(b.amount) }),
        ),
      );
    });
  }
  container.append(histCard);

  /* Live refresh while active (poll every 4s) */
  if (a.status === 'active') {
    pollIv = setInterval(async () => {
      try {
        const fresh = await api.get(`/auctions/${aid}`);
        const changed = fresh.current_bid !== a.current_bid
          || fresh.status !== a.status
          || fresh.bid_count !== a.bid_count;
        a = fresh;
        timerWrap.innerHTML = '';
        renderTimer();
        infoCard.innerHTML = '';
        renderInfo();
        actionWrap.innerHTML = '';
        renderActions();
        if (changed) haptic('light');
      } catch (_) {}
    }, 4000);
  }

  /* ---------- sub-renderers ---------- */

  function renderTimer() {
    if (!a.ends_at || a.status !== 'active') {
      const labels = {
        sold: '⚡ Sold via Buy Now',
        completed: '🏆 Auction completed',
        ended_unsold: 'Ended without a winner',
        cancelled: 'Cancelled by seller',
      };
      timerWrap.append(el('div', {
        class: 'card mt-12 center fw-800 fs-15',
        style: a.status === 'completed' || a.status === 'sold' ? 'color:var(--cyan)' : 'color:var(--muted)',
        text: labels[a.status] || a.status,
      }));
      return;
    }
    timerWrap.append(cdTimer(a.ends_at));
  }

  function renderInfo() {
    const price = a.current_bid ?? null;
    const minNext = minBid(price ?? a.starting_bid - 1, a.starting_bid);
    infoCard.append(
      el('div', { class: 'row-between' },
        el('div', {},
          el('div', { class: 'muted fs-11 fw-800', text: price != null ? 'CURRENT BID' : 'STARTING BID', style: 'letter-spacing:.5px' }),
          el('div', { class: 'row', style: 'gap:8px;margin-top:6px' },
            coinDot(22),
            el('b', { class: 'fs-22 gold', text: fmt(price ?? a.starting_bid) }),
          ),
          a.status === 'active'
            ? el('div', { class: 'muted fs-11 mt-8', text: `Min next bid ${fmt(minNext)} · ${a.bid_count} bid${a.bid_count === 1 ? '' : 's'}` })
            : (a.winner_id
              ? el('div', { class: 'success-text fs-13 fw-800 mt-8', text: `Final price: ${fmt(a.sale_price ?? price)} coins` })
              : null),
        ),
        el('div', { class: 'col', style: 'align-items:flex-end;gap:4px' },
          avatarEl(a.seller_name, null, 40),
          el('span', { class: 'muted fs-11', text: `${isSeller ? 'You' : a.seller_name}` }),
        ),
      ),
    );
  }

  function renderActions() {
    if (a.status !== 'active') return;

    if (isSeller) {
      if (!a.bid_count) {
        actionWrap.append(el('button', {
          class: 'btn btn-danger btn-block',
          onclick: async () => {
            const ok = await confirmDialog({
              title: 'Cancel auction?',
              body: 'Your character copy will be unlocked and returned to your available balance.',
              confirmText: 'Cancel Auction', danger: true,
            });
            if (!ok) return;
            try {
              await api.del(`/auctions/${aid}`);
              toast('Auction cancelled — copy returned', 'success');
              navigate('/auction?tab=mine');
            } catch (e) { toast(e.message, 'error'); }
          },
        }, 'Cancel Auction'));
      } else {
        actionWrap.append(el('p', { class: 'center muted fs-13', text: 'This auction has bids and can no longer be cancelled.' }));
      }
      return;
    }

    /* Bid input row */
    const minNext = minBid(a.current_bid ?? a.starting_bid - 1, a.starting_bid);
    const input = el('input', {
      type: 'number', min: String(minNext), value: String(minNext), inputmode: 'numeric',
    });

    const quickRow = el('div', { class: 'quickbids' });
    [0, 1, 2].forEach((i) => {
      const v = Math.round(minNext * Math.pow(1.1, i));
      quickRow.append(el('button', {
        class: 'quickbid',
        text: fmt(v),
        onclick: () => { placeBid(v); },
      }));
    });

    const bidBtn = el('button', { class: 'btn btn-primary btn-block mt-10' }, icon('gavel'), 'Place Bid');
    bidBtn.addEventListener('click', () => placeBid(parseInt(input.value, 10)));

    actionWrap.append(input, quickRow, bidBtn);

    if (a.buy_now_price && a.buy_now_price > (a.current_bid ?? 0)) {
      actionWrap.append(el('button', {
        class: 'btn btn-cyan btn-block mt-10',
        onclick: async () => {
          const ok = await confirmDialog({
            title: 'Buy Now?',
            body: `Instantly win <b>${c.name}</b> for <b>${fmt(a.buy_now_price)} coins</b>. All other bidders will be refunded.`,
            confirmText: `Buy Now · ${fmt(a.buy_now_price)}`,
          });
          if (!ok) return;
          try {
            haptic('success');
            const res = await api.post(`/auctions/${aid}/buy-now`);
            toast('Purchase complete! Check your Harem 🎉', 'success');
            store.refreshMe();
            location.reload();
          } catch (e) { toast(e.message, 'error'); }
        },
      }, icon('zap'), `Buy Now · ${fmt(a.buy_now_price)}`));
    }
  }

  async function placeBid(amount) {
    if (!amount || isNaN(amount)) return toast('Enter a valid amount', 'error');
    try {
      haptic();
      const res = await api.post(`/auctions/${aid}/bid`, { amount });
      toast(`Bid placed! You're the highest bidder 🏆`, 'success');
      store.refreshMe();
      const fresh = await api.get(`/auctions/${aid}`);
      a = fresh;
      timerWrap.innerHTML = ''; renderTimer();
      infoCard.innerHTML = ''; renderInfo();
      actionWrap.innerHTML = ''; renderActions();
    } catch (e) {
      toast(e.message, 'error');
    }
  }
}

function minBid(currentBidOrBase, startingBid) {
  const base = currentBidOrBase;
  const inc = Math.ceil(base * 0.05);
  return base + Math.max(inc, 1);
}
