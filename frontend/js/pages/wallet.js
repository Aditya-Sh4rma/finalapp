import { api } from '../api.js?v=20261126ad';
import { store } from '../store.js?v=20261126ad';
import { onCleanup } from '../router.js?v=20261126ad';
import { el, icon, fmt, toast, openSheet, timeAgo, coinDot, emptyState } from '../ui.js?v=20261126ad';
import { haptic, openInvoice } from '../tg.js?v=20261126ad';
import { telegramStarIcon } from '../telegramStar.js?v=20261126ad';

const STAR_KINDS = {
  topup: 'Star top-up',
  topup_refund: 'Top-up refund',
  convert: 'Converted to coins',
  spin: 'Paid spin',
  spin_refund: 'Spin refund',
};

const COIN_KINDS = {
  welcome: 'Welcome bonus',
  sell: 'Sold to system',
  spin: 'Spin reward',
  purchase: 'Buy Now purchase',
  sale: 'Auction sale',
  refund: 'Refund',
  bid_escrow: 'Bid placed',
  bid_refund: 'Bid refunded',
  trade_escrow: 'Trade escrow',
  trade_refund: 'Trade refunded',
  trade_payment_in: 'Trade payment received',
  trade_payment_out: 'Trade payment sent',
  brickstacker: 'Brick Stacker',
  brickstacker_refund: 'Brick Stacker refund',
  mines: 'Mines',
  mines_win: 'Mines win',
  streak: 'Daily streak',
  star_convert: 'Stars converted',
};

function requestId() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch (_) { /* fall through */ }
  return `w${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function historyRow(item) {
  const isStar = item.currency === 'star';
  const positive = Number(item.amount) > 0;
  const title = isStar
    ? (STAR_KINDS[item.kind] || 'Stars')
    : (COIN_KINDS[item.kind] || 'Coins');
  return el('div', { class: 'wl-hist-row' },
    el('span', { class: `wl-hist-ic${isStar ? ' is-star' : ''}` },
      isStar ? telegramStarIcon(18) : coinDot(18)),
    el('div', { class: 'wl-hist-main' },
      el('span', { class: 'wl-hist-title', text: title }),
      el('span', { class: 'wl-hist-sub', text: timeAgo(item.created_at) })),
    el('span', { class: `wl-hist-amt${positive ? ' pos' : ''}` },
      `${positive ? '+' : ''}${fmt(item.amount)}`,
      el('small', { text: isStar ? '★' : 'coins' })),
  );
}

export async function render(container) {
  let alive = true;
  onCleanup(() => { alive = false; });

  let data = {
    star_balance: 0, coin_balance: 0, rate: 50, min_topup: 10,
  };
  let loaded = false;

  const starValue = el('b', { class: 'wl-balance-value', text: '—' });
  const coinValue = el('b', { class: 'wl-balance-value', text: '—' });
  const rateLine = el('span', { class: 'wl-rate-copy', text: '1 Star = 50 coins' });

  const amountInput = el('input', {
    class: 'wl-convert-input',
    type: 'number',
    inputmode: 'numeric',
    min: '1',
    step: '1',
    value: '1',
    'aria-label': 'Stars to convert',
  });
  const receiveValue = el('b', { text: '50 coins' });
  const hint = el('p', { class: 'wl-hint', text: 'Choose how many Stars to turn into coins.' });
  const convertBtn = el('button', {
    class: 'wl-submit',
    type: 'button',
    text: 'Convert to Coins',
  });
  const chips = el('div', { class: 'wl-chips' });

  function maxStars() {
    return Math.max(0, Number(data.star_balance) || 0);
  }

  function convertAmount() {
    const n = Number(amountInput.value);
    return Number.isInteger(n) && n > 0 ? n : 0;
  }

  function syncConvert() {
    const stars = convertAmount();
    const rate = Number(data.rate) || 50;
    const tooMany = stars > maxStars();
    receiveValue.textContent = stars
      ? `${fmt(stars * rate)} coins`
      : '—';
    hint.textContent = tooMany
      ? `You only have ${fmt(maxStars())} Stars.`
      : 'Choose how many Stars to turn into coins.';
    hint.classList.toggle('is-error', tooMany);
    convertBtn.disabled = !loaded || stars < 1 || tooMany;
    chips.querySelectorAll('.wl-chip').forEach((chip) => {
      chip.classList.toggle('active', Number(chip.dataset.stars) === stars);
      chip.disabled = Number(chip.dataset.stars) > maxStars();
    });
  }

  [1, 5, 10, 25].forEach((n) => {
    chips.append(el('button', {
      class: 'wl-chip',
      type: 'button',
      'data-stars': String(n),
      text: `${n}★`,
      onclick: () => { amountInput.value = String(n); syncConvert(); },
    }));
  });

  amountInput.addEventListener('input', syncConvert);

  const convertCard = el('section', { class: 'wl-card wl-convert' },
    el('div', { class: 'wl-rate' },
      telegramStarIcon(14),
      rateLine,
      el('span', { class: 'wl-rate-sep', text: '·' }),
      el('span', { class: 'wl-rate-note', text: 'instant, no fees' })),
    el('div', { class: 'wl-convert-field' },
      telegramStarIcon(17),
      amountInput,
      el('button', {
        class: 'wl-max',
        type: 'button',
        text: 'Max',
        onclick: () => { amountInput.value = String(maxStars()); syncConvert(); },
      })),
    chips,
    el('div', { class: 'wl-receive' },
      el('span', { text: 'You receive' }),
      el('span', { class: 'wl-receive-value' }, coinDot(16), receiveValue)),
    hint,
    convertBtn,
  );

  async function load() {
    try {
      const res = await api.get('/stars/wallet');
      if (!alive) return;
      data = { ...data, ...res };
      loaded = true;
      painter();
    } catch (e) {
      if (!alive) return;
      toast(e.message || 'Could not load your wallet.', 'error');
    }
  }

  function painter() {
    starValue.textContent = fmt(data.star_balance);
    coinValue.textContent = fmt(data.coin_balance);
    rateLine.textContent = `1 Star = ${fmt(data.rate)} coins`;
    syncConvert();
  }

  function openTopup() {
    haptic('light');
    let amount = Math.max(10, Number(data.min_topup) || 10);
    const input = el('input', {
      class: 'spd-topup-input', type: 'number', min: '10', step: '1',
      inputmode: 'numeric', value: String(amount), 'aria-label': 'Star amount',
    });
    const presets = el('div', { class: 'spd-topup-presets' },
      ...[10, 25, 50, 100].map((n) => el('button', {
        class: 'spd-topup-preset', type: 'button', text: `${n}★`,
        onclick: () => { amount = n; input.value = String(n); },
      })));
    const submit = el('button', {
      class: 'btn btn-primary btn-block mt-16', type: 'button',
      text: 'Continue to Telegram',
    });
    const sheet = openSheet(el('div', { class: 'spd-topup-sheet' },
      el('h2', { class: 'sheet-title', text: 'Add Stars' }),
      el('p', { class: 'sheet-sub', text: 'Top up with Telegram Stars and use them in the app.' }),
      el('label', { class: 'form-label', text: 'Amount' }, input),
      presets,
      el('p', {
        class: 'spd-topup-note',
        text: 'Minimum 10 Stars. Stars are added to your in-app wallet.',
      }),
      submit,
    ), { sheetClass: 'spd-topup-wrap' });

    input.addEventListener('input', () => { amount = Number(input.value) || 0; });
    submit.addEventListener('click', async () => {
      const value = Number(input.value);
      if (!Number.isInteger(value) || value < 10) {
        toast('Minimum top-up is 10 Stars', 'error');
        input.focus();
        return;
      }
      if (submit.disabled) return;
      submit.disabled = true;
      submit.textContent = 'Opening…';
      try {
        const res = await api.post('/stars/topup/invoice', { amount: value }, { timeout: 20000 });
        const status = await openInvoice(res.invoice_link);
        if (status === 'paid') {
          sheet?.close();
          toast('Stars added. Updating balance…');
          setTimeout(load, 1200);
          setTimeout(load, 3200);
        } else if (status === 'cancelled' || status === 'failed') {
          toast('Payment was not completed.', 'error');
          submit.disabled = false;
          submit.textContent = 'Continue to Telegram';
        } else {
          toast('Open this app inside Telegram to top up Stars.', 'error');
          submit.disabled = false;
          submit.textContent = 'Continue to Telegram';
        }
      } catch (e) {
        toast(e.message || 'Could not open the Stars invoice.', 'error');
        submit.disabled = false;
        submit.textContent = 'Continue to Telegram';
      }
    });
  }

  function openHistory() {
    haptic('light');
    let filter = 'all';
    let page = 1;
    let loading = false;
    let done = false;

    const list = el('div', { class: 'wl-history-list' });
    const loader = el('div', { class: 'wl-history-loader' },
      el('span', { class: 'spinner' }));
    const chipsRow = el('div', { class: 'wl-history-chips' });

    list.addEventListener('scroll', () => {
      if (loading || done) return;
      const left = list.scrollHeight - list.scrollTop - list.clientHeight;
      if (left < 90) loadHistory();
    }, { passive: true });

    [['all', 'All'], ['star', 'Stars'], ['coin', 'Coins']].forEach(([key, label]) => {
      chipsRow.append(el('button', {
        class: `wl-history-chip${key === filter ? ' active' : ''}`,
        type: 'button',
        text: label,
        onclick: (e) => {
          if (filter === key) return;
          filter = key;
          page = 1;
          done = false;
          chipsRow.querySelectorAll('.wl-history-chip')
            .forEach((c) => c.classList.remove('active'));
          e.currentTarget.classList.add('active');
          list.innerHTML = '';
          loader.style.display = 'none';
          loadHistory();
        },
      }));
    });

    async function loadHistory() {
      if (loading || done) return;
      loading = true;
      loader.style.display = '';
      try {
        const res = await api.get('/stars/history', { page, limit: 20, kind: filter });
        if (page === 1 && !res.items.length) {
          list.append(emptyState('history', 'No history yet',
            'Your Star and coin activity will appear here.'));
          done = true;
          return;
        }
        const frag = document.createDocumentFragment();
        res.items.forEach((item) => frag.append(historyRow(item)));
        list.append(frag);
        if (res.items.length < 20) done = true;
        else page += 1;
      } catch (e) {
        toast(e.message || 'Could not load history.', 'error');
      } finally {
        loading = false;
        loader.style.display = 'none';
      }
    }

    openSheet(el('div', { class: 'wl-history' },
      el('div', { class: 'wl-history-head' },
        el('span', { class: 'wl-history-title' },
          icon('history', '', 2),
          el('span', { text: 'Transaction History' }))),
      chipsRow,
      list,
      loader,
    ), { sheetClass: 'wl-history-sheet' });

    // Open the sheet first, then paint rows on the next frame so the slide
    // animation never competes with the history render.
    requestAnimationFrame(() => loadHistory());
  }

  container.append(el('div', { class: 'st-page wl-page' },
    el('header', { class: 'st-head wl-head' },
      el('button', {
        class: 'st-back',
        type: 'button',
        'aria-label': 'Back',
        onclick: () => { haptic(); history.back(); },
      }, icon('back', '', 2)),
      el('h1', { class: 'st-head-title', text: 'Wallet' }),
      el('button', {
        class: 'wl-history-btn',
        type: 'button',
        'aria-label': 'Transaction history',
        onclick: openHistory,
      }, icon('history', '', 2))),
    el('div', { class: 'wl-body' },
      el('section', { class: 'wl-card wl-balances' },
        el('div', { class: 'wl-balance-row' },
          el('span', { class: 'wl-balance-ic is-star' }, telegramStarIcon(22)),
          el('div', { class: 'wl-balance-copy' },
            el('span', { class: 'wl-balance-label', text: 'Stars' }),
            el('span', { class: 'wl-balance-sub', text: 'Telegram Stars' })),
          el('div', { class: 'wl-balance-right' },
            starValue,
            el('button', {
              class: 'wl-add', type: 'button', text: 'Add',
              onclick: openTopup,
            }))),
        el('div', { class: 'wl-balance-row' },
          el('span', { class: 'wl-balance-ic' }, coinDot(22)),
          el('div', { class: 'wl-balance-copy' },
            el('span', { class: 'wl-balance-label', text: 'Coins' }),
            el('span', { class: 'wl-balance-sub', text: 'In-app currency' })),
          el('div', { class: 'wl-balance-right' }, coinValue))),
      el('h2', { class: 'st-label', text: 'Convert Stars' }),
      convertCard,
    ),
  ));

  convertBtn.addEventListener('click', async () => {
    const stars = convertAmount();
    if (stars < 1) return;
    if (stars > maxStars()) {
      toast('Not enough Stars.', 'error');
      return;
    }
    if (convertBtn.disabled) return;
    convertBtn.disabled = true;
    convertBtn.textContent = 'Converting…';
    try {
      const res = await api.post('/stars/convert', {
        stars, request_id: requestId(),
      }, { timeout: 20000 });
      data = { ...data, ...res };
      painter();
      toast(`+${fmt(res.coins_added)} coins added.`);
      store.refreshMe();
    } catch (e) {
      toast(e.message || 'Could not convert Stars.', 'error');
    } finally {
      convertBtn.textContent = 'Convert to Coins';
      syncConvert();
    }
  });

  await load();
}
