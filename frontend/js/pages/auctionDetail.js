import { api } from '../api.js?v=20261126ae';
import { store } from '../store.js?v=20261126ae';
import { navigate } from '../router.js?v=20261126ae';
import { onCleanup } from '../router.js?v=20261126ae';
import {
  el, icon, fmt, toast, confirmDialog, rarityBadge,
  cdTimer, coinDot, avatarEl, artImg,
} from '../ui.js?v=20261126ae';
import { haptic } from '../tg.js?v=20261126ae';

const STATUS = {
  active: { label: 'Live', cls: 'is-live', icon: 'clock', note: '' },
  sold: { label: 'Sold', cls: 'is-done', icon: 'check', note: 'Sold via Buy Now' },
  completed: { label: 'Completed', cls: 'is-done', icon: 'check', note: 'Auction completed' },
  ended_unsold: { label: 'Ended', cls: '', icon: 'clock', note: 'Ended without bids' },
  cancelled: { label: 'Cancelled', cls: 'is-cancelled', icon: 'x', note: 'Cancelled by seller' },
};

function statusMeta(status) {
  return STATUS[status] || {
    label: status || 'Auction',
    cls: '',
    icon: 'info',
    note: status || '',
  };
}

export async function render(container, params) {
  const aid = params.id;
  let pollIv = null;
  let liveTimer = null;

  onCleanup(() => {
    if (pollIv) clearInterval(pollIv);
    if (liveTimer?.stop) liveTimer.stop();
  });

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
      el('p', { text: e.message })));
    return;
  }

  const c = a.character || {};
  const isSeller = a.seller_id === store.me?.id;

  /* ---- shared hero ---- */
  container.innerHTML = '';
  const heroArt = artImg(c, 'cd-hero-img');
  if (heroArt.tagName === 'IMG') heroArt.loading = 'eager';
  container.append(
    el('div', { class: 'cd-hero' },
      el('button', {
        class: 'back-btn',
        type: 'button',
        'aria-label': 'Back',
        onclick: () => history.back(),
      }, icon('back')),
      el('div', { class: 'cd-hero-static' }, heroArt),
    ),
  );

  /* ---- identity ---- */
  const initialMeta = statusMeta(a.status);
  const statusPill = el('span', {
    class: `cd-status-pill ${initialMeta.cls}`.trim(),
    text: initialMeta.label,
  });
  const buyNowBadge = a.buy_now_price && a.status === 'active'
    ? el('span', { class: 'event-badge', text: 'Buy Now' })
    : null;

  container.append(
    el('header', { class: 'cd-head' },
      el('div', { class: 'cd-name-row' },
        el('h1', { class: 'cd-name', text: c.name || 'Character' }),
        statusPill,
      ),
      el('div', { class: 'cd-badges' },
        rarityBadge(c.rarity_name, c.rarity_emoji, c.rarity_color),
        buyNowBadge,
      ),
      el('div', { class: 'cd-meta' },
        el('span', { class: 'cd-meta-series', text: c.anime || 'Unknown series' }),
        el('span', { class: 'cd-meta-dot', text: '·' }),
        el('span', { text: `ID #${a.character_id ?? c.id}` }),
      ),
    ),
  );

  /* ---- countdown / ended notice ---- */
  const timerHost = el('div', {});
  container.append(timerHost);

  function renderTimer() {
    if (liveTimer?.stop) {
      liveTimer.stop();
      liveTimer = null;
    }
    timerHost.innerHTML = '';
    if (a.ends_at && a.status === 'active') {
      liveTimer = cdTimer(a.ends_at);
      timerHost.append(
        el('section', { class: 'cd-panel' },
          el('div', { class: 'cd-panel-head' },
            el('span', { class: 'cd-panel-title', text: 'Time left' }),
            el('span', { class: 'cd-panel-note',
              text: `${a.bid_count} bid${a.bid_count !== 1 ? 's' : ''}` }),
          ),
          liveTimer,
        ),
      );
    } else {
      const meta = statusMeta(a.status);
      timerHost.append(
        el('div', { class: `cd-notice ${meta.cls}`.trim() },
          icon(meta.icon),
          el('span', { text: meta.note || meta.label }),
        ),
      );
    }
  }
  renderTimer();

  /* ---- price + seller ---- */
  const infoHost = el('div', {});
  container.append(infoHost);

  function renderInfo() {
    infoHost.innerHTML = '';
    const price = a.current_bid ?? null;
    const panel = el('section', { class: 'cd-panel' },
      el('div', { class: 'cd-auction-meta' },
        el('div', {},
          el('div', {
            class: 'cd-price-label',
            text: price != null ? 'Current bid' : 'Starting bid',
          }),
          el('div', { class: 'cd-price' },
            coinDot(20),
            el('b', { text: fmt(price ?? a.starting_bid) }),
          ),
          el('div', { class: 'cd-bid-count',
            text: `${a.bid_count} bid${a.bid_count !== 1 ? 's' : ''}` }),
        ),
        el('div', { class: 'cd-seller' },
          avatarEl(a.seller_name, a.seller_photo_url || null, 38),
          el('span', { text: isSeller ? 'You' : `by ${a.seller_name || 'Seller'}` }),
        ),
      ),
    );

    if (a.status !== 'active' && a.winner_id) {
      panel.append(
        el('div', { class: 'cd-final-note' },
          icon('check'),
          el('span', { text: `Final price ${fmt(a.sale_price ?? price)} coins` }),
        ),
      );
    }
    infoHost.append(panel);
  }
  renderInfo();

  /* ---- actions ---- */
  const actionHost = el('div', {});
  container.append(actionHost);

  function renderActions() {
    actionHost.innerHTML = '';
    if (a.status !== 'active') {
      actionHost.hidden = true;
      return;
    }
    actionHost.hidden = false;

    if (isSeller) {
      if (!a.bid_count) {
        actionHost.append(
          el('section', { class: 'cd-panel' },
            el('div', { class: 'cd-panel-head' },
              el('span', { class: 'cd-panel-title', text: 'Your listing' }),
              el('span', { class: 'cd-panel-note', text: 'No bids yet' }),
            ),
            el('p', {
              class: 'cd-history-empty',
              style: 'margin-bottom:10px',
              text: 'You can cancel and get the character copy back.',
            }),
            el('button', {
              class: 'btn btn-danger btn-block cd-cancel',
              onclick: async () => {
                const go = await confirmDialog({
                  title: 'Cancel auction?',
                  body: 'Your character copy will be unlocked and returned.',
                  confirmText: 'Cancel Auction',
                  danger: true,
                });
                if (!go) return;
                try {
                  await api.del(`/auctions/${aid}`);
                  toast('Auction cancelled — copy returned', 'success');
                  navigate('/auction?tab=mine');
                } catch (e) { toast(e.message, 'error'); }
              },
            }, 'Cancel auction'),
          ),
        );
      }
      return;
    }

    const minNext = a.min_next_bid
      ?? minBid(a.current_bid ?? a.starting_bid, a.starting_bid);

    const input = el('input', {
      type: 'number', min: String(minNext), value: String(minNext),
      inputmode: 'numeric', placeholder: 'Bid amount',
      'aria-label': 'Your bid',
    });
    const inputAffix = el('div', { class: 'input-affix cd-bid-input' }, input);
    inputAffix.append(el('span', { class: 'affix', text: 'coins' }));

    const placeBtn = el('button', {
      class: 'btn btn-primary btn-block',
      onclick: () => placeBid(parseInt(input.value, 10)),
    }, icon('gavel'), 'Place bid');

    const quickAmounts = [...new Set([
      minNext,
      Math.ceil(minNext * 1.05),
      Math.ceil(minNext * 1.1),
    ])];
    const quickRow = el('div', { class: 'cd-bid-quick' },
      quickAmounts.map((n) => el('button', {
        class: 'cd-bid-chip',
        type: 'button',
        text: fmt(n),
        onclick: () => {
          haptic('light');
          input.value = String(n);
          input.focus();
        },
      })));

    const panel = el('section', { class: 'cd-panel cd-bid-panel' },
      el('div', { class: 'cd-panel-head' },
        el('span', { class: 'cd-panel-title', text: 'Place a bid' }),
        el('span', { class: 'cd-panel-note', text: `${a.bid_count} bid${a.bid_count !== 1 ? 's' : ''}` }),
      ),
      el('div', { class: 'cd-bid-form' },
        el('label', { class: 'form-label', text: 'Your bid' }),
        inputAffix,
        el('p', { class: 'cd-min-note', text: `Minimum next bid: ${fmt(minNext)} coins` }),
        quickRow,
        placeBtn),
    );

    if (a.buy_now_price && a.buy_now_price > (a.current_bid ?? 0)) {
      panel.querySelector('.cd-bid-form').append(
        el('button', {
          class: 'btn btn-ghost btn-block cd-buy-now',
          onclick: async () => {
            const okGo = await confirmDialog({
              title: 'Buy Now?',
              body: `Instantly win <b>${c.name}</b> for <b>${fmt(a.buy_now_price)} coins</b>. All other bidders will be refunded.`,
              confirmText: `Buy Now · ${fmt(a.buy_now_price)}`,
            });
            if (!okGo) return;
            try {
              haptic('success');
              await api.post(`/auctions/${aid}/buy-now`);
              toast('Purchase complete! Check your Harem', 'success');
              store.refreshMe();
              location.reload();
            } catch (e) { toast(e.message, 'error'); }
          },
        }, icon('zap'), `Buy now · ${fmt(a.buy_now_price)}`),
      );
    }

    actionHost.append(panel);
  }
  renderActions();

  /* ---- bid history ---- */
  const historyHost = el('div', {});
  container.append(historyHost);

  function renderHistory() {
    const hist = a.bids || [];
    historyHost.innerHTML = '';
    const panel = el('section', { class: 'cd-panel' },
      el('div', { class: 'cd-panel-head' },
        el('span', { class: 'cd-panel-title', text: 'Bid history' }),
        el('span', { class: 'cd-panel-note',
          text: `${hist.length} bid${hist.length !== 1 ? 's' : ''}` }),
      ),
    );

    if (!hist.length) {
      panel.append(el('div', { class: 'cd-history-empty', text: 'No bids yet.' }));
    } else {
      const list = el('div', { class: 'cd-history' });
      hist.forEach((bd, i) => {
        list.append(
          el('div', { class: 'cd-history-row' },
            avatarEl(bd.bidder_name, bd.bidder_photo_url || null, 32),
            el('span', { class: 'cd-history-name' },
              bd.bidder_name || 'Bidder',
              i === 0 ? el('span', { class: 'cd-history-top', text: 'Top' }) : null,
            ),
            el('span', { class: 'cd-history-amount' },
              coinDot(14),
              el('span', { text: fmt(bd.amount) }),
            ),
          ),
        );
      });
      panel.append(list);
    }
    historyHost.append(panel);
  }
  renderHistory();

  function renderAll() {
    const meta = statusMeta(a.status);
    statusPill.className = `cd-status-pill ${meta.cls}`.trim();
    statusPill.textContent = meta.label;
    if (buyNowBadge) buyNowBadge.hidden = a.status !== 'active';
    renderTimer();
    renderInfo();
    renderActions();
    renderHistory();
  }

  async function placeBid(amount) {
    if (!amount || Number.isNaN(amount)) return toast('Enter a valid amount', 'error');
    try {
      haptic();
      await api.post(`/auctions/${aid}/bid`, { amount });
      toast('Bid placed — you are the highest bidder', 'success');
      store.refreshMe();
      refreshAll();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  function refreshAll() {
    api.get(`/auctions/${aid}`).then((fresh) => {
      a = fresh;
      renderAll();
    }).catch(() => {});
  }

  /* live refresh while active */
  if (a.status === 'active') {
    pollIv = setInterval(async () => {
      try {
        const fresh = await api.get(`/auctions/${aid}`);
        if (fresh.current_bid !== a.current_bid || fresh.status !== a.status
            || fresh.bid_count !== a.bid_count) {
          a = fresh;
          renderAll();
          haptic('light');
        }
      } catch (_) {}
    }, 4000);
  }

  function minBid(currentBidOrBase, startingBid) {
    const base = currentBidOrBase;
    const inc = Math.ceil(base * 0.05);
    return base + Math.max(inc, 1);
  }
}
