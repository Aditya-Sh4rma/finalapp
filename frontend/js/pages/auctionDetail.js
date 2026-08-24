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
      el('p', { text: e.message })));
    return;
  }

  const c = a.character || {};
  const isSeller = a.seller_id === store.me?.id;

  /* ---- hero ---- */
  container.innerHTML = '';
  const hero = el('div', { style: 'position:relative' },
    el('button', { class: 'back-btn', onclick: () => history.back() }, icon('back')),
    el('div', { class: 'char-hero', style: 'aspect-ratio:16/12' },
      el('img', { src: a.character?.img_url || '', alt: a.character?.name || '' }),
      el('div', { class: 'hero-fade' }),
      el('div', { class: 'hero-body' },
        el('h1', { text: c.name || '', style: 'font-size:20px' }),
        el('div', { class: 'hero-tags' },
          rarityBadge(c),
          el('span', { class: 'chip',
            style: 'padding:2px 8px;font-size:10.5px',
            text: `ID #${a.character_id}` }),
          a.buy_now_price && a.status === 'active'
            ? el('span', { class: 'bn-flag', text: 'Buy Now' }) : null,
        ),
      ),
    ),
  );
  container.append(hero);

  /* ---- countdown ---- */
  const timerWrap = el('div', {});
  container.append(timerWrap);

  function renderTimer() {
    timerWrap.innerHTML = '';
    if (!a.ends_at || a.status !== 'active') {
      const labels = {
        sold: 'Sold via Buy Now',
        completed: 'Auction completed',
        ended_unsold: 'Ended without bids',
        cancelled: 'Cancelled by seller',
      };
      timerWrap.append(el('div', {
        class: 'card mt-12 center fw-800 fs-15',
        style: ['completed','sold'].includes(a.status)
               ? 'color:var(--accent)' : 'color:var(--text-muted)',
        text: labels[a.status] || a.status,
      }));
    } else {
      timerWrap.append(cdTimer(a.ends_at));
    }
  }
  renderTimer();

  /* ---- bid info card ---- */
  const infoCard = el('div', { class: 'card mt-12' });
  container.append(infoCard);

  function renderInfo() {
    infoCard.innerHTML = '';
    const price = a.current_bid ?? null;
    const minNext = minBid(price ?? a.starting_bid - 1, a.starting_bid);

    infoCard.append(
      el('div', { class: 'row-between' },
        el('div', {},
          el('div', { class: 'muted fs-11 fw-800', style: 'letter-spacing:.5px',
            text: price != null ? 'Current Bid' : 'Starting Bid' }),
          el('div', { class: 'row mt-8', style: 'gap:8px' },
            coinDot(22),
            el('b', { class: 'fs-22 gold', text: fmt(price ?? a.starting_bid) }),
          ),
          a.status === 'active'
            ? el('div', { class: 'muted fs-11 mt-8',
                text: `${a.bid_count} bid${a.bid_count !== 1 ? 's' : ''}` })
            : (a.winner_id
              ? el('div', { class: 'success-text fs-13 fw-800 mt-8',
                  text: `Final price: ${fmt(a.sale_price ?? price)} coins` })
              : null),
        ),
        el('div', { class: 'col', style: 'align-items:flex-end;gap:4px' },
          avatarEl(a.seller_name, null, 40),
          el('span', { class: 'muted fs-11',
            text: isSeller ? 'You' : `by ${a.seller_name}` }),
        ),
      ),
    );
  }

  /* ---- actions ---- */
  const actionWrap = el('div', { class: 'mt-12' });
  container.append(actionWrap);
  renderActions();

  /* ---- bid history ---- */
  renderHistory();

  function renderHistory() {
    const hist = a.bids || [];
    const card = el('div', { class: 'card mt-12' },
      el('div', { class: 'fw-800 fs-14 mb-8', text: `Bid History (${hist.length})` }));
    if (!hist.length)
      card.append(el('p', { class: 'text-muted fs-13', text: 'No bids yet.' }));
    else hist.forEach((bd, i) => {
      card.append(el('div', { class: 'bh-row' },
        avatarEl(bd.bidder_name),
        el('span', { class: i === 0 ? 'bh-top grow' : 'grow',
                     text: bd.bidder_name + (i === 0 ? ' · top bid' : '') }),
        el('span', { class: i === 0 ? 'price-tag' : 'fw-700 muted',
                     text: fmt(bd.amount) }),
      ));
    });
    container.append(histCard);
  }

  let histContainer = el('div');
  container.append(histContainer);

  function renderActions() {
    actionWrap.innerHTML = '';
    if (a.status !== 'active') return;

    if (isSeller) {
      if (!a.bid_count) {
        actionWrap.append(el('button', {
          class: 'btn btn-danger btn-block',
          onclick: async () => {
            const go = await confirmDialog({
              title: 'Cancel auction?',
              body: 'Your character copy will be unlocked and returned.',
              confirmText: 'Cancel Auction', danger: true,
            });
            if (!go) return;
            try {
              await api.del(`/auctions/${aid}`);
              toast('Auction cancelled — copy returned', 'success');
              navigate('/auction?tab=mine');
            } catch (e) { toast(e.message, 'error'); }
          },
        }, 'Cancel Auction'));
      }
      return;
    }

    /* manual bid entry */
    const minNext = minBid(a.current_bid ?? a.starting_bid - 1, a.starting_bid);

    const input = el('input', {
      type: 'number', min: String(minNext), value: String(minNext),
      inputmode: 'numeric', placeholder: 'Enter amount',
    });
    const inputAffix = el('div', { class: 'input-affix' }, input);
    inputAffix.append(el('span', { class: 'affix' }, coinDot(11), 'coins'));

    const placeBtn = el('button', {
      class: 'btn btn-primary btn-block mt-10',
      onclick: () => placeBid(parseInt(input.value, 10)),
    }, icon('gavel'), 'Place Bid');

    actionWrap.append(
      el('div', { class: 'form-label', text: 'Your Bid' }),
      inputAffix,
      el('p', { class: 'form-hint',
        text: `Minimum bid: ${fmt(minBid(a.current_bid ?? a.starting_bid - 1, a.starting_bid))} coins` }),
      placeBtn,
    );

    /* Buy Now */
    if (a.buy_now_price && a.buy_now_price > (a.current_bid ?? 0)) {
      actionWrap.append(el('button', {
        class: 'btn btn-cyan btn-block mt-10',
        onclick: async () => {
          const okGo = await confirmDialog({
            title: 'Buy Now?',
            body: `Instantly win <b>${c.name}</b> for <b>${fmt(a.buy_now_price)} coins</b>. All other bidders will be refunded.`,
            confirmText: `Buy Now · ${fmt(a.buy_now_price)}`,
          });
          if (!ok) return;
          try {
            haptic('success');
            await api.post(`/auctions/${aid}/buy-now`);
            toast('Purchase complete! Check your Harem', 'success');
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
      timerWrap.innerHTML = ''; renderTimer();
      infoCard.innerHTML = ''; renderInfo();
      actionWrap.innerHTML = ''; renderActions();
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
          timerWrap.innerHTML = ''; renderTimer();
          infoCard.innerHTML = ''; renderInfo();
          actionWrap.innerHTML = ''; renderActions();
          haptic('light');
        }
      } catch (_) {}
    }, 4000);
  }

  function rarityBadge(c) {
    return el('span', {
      class: 'rarity-badge',
      style: `--rc:${c.rarity_color}`,
      text: `${c.rarity_emoji} ${c.rarity_name}`,
    });
  }

  function minBid(currentBidOrBase, startingBid) {
    const base = currentBidOrBase;
    const inc = Math.ceil(base * 0.05);
    return base + Math.max(inc, 1);
  }

  function coinDot(size) {
    return el('span', {
      style: `width:${size}px;height:${size}px;border-radius:50%;flex-shrink:0;`
           + 'background:radial-gradient(circle at 32% 30%,#FFE7A8,#F5B93E 70%);'
           + 'box-shadow:inset 0 -1px 2px rgba(120,60,0,.35);display:inline-block',
    });
  }

  onCleanup(() => pollIv && clearInterval(pollIv));
}
