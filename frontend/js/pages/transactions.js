import { coin } from '../coin.js?v=20261126af';
import { api } from '../api.js?v=20261126af';
import { store } from '../store.js?v=20261126af';
import { onCleanup } from '../router.js?v=20261126af';
import { el, icon, fmt, emptyState, coinDot, timeAgo } from '../ui.js?v=20261126af';

const FILTERS = [
  [null, 'All'],
  ['sell', 'Sales'],
  ['spin', 'Spins'],
  ['purchase', 'Purchases'],
  ['sale', 'Auction Sales'],
  ['welcome', 'Bonuses'],
];

const TYPE_LABELS = {
  welcome: 'Welcome bonus',
  sell: 'Sold to system',
  spin: 'Spin',
  purchase: 'Buy Now purchase',
  sale: 'Auction sale',
  refund: 'Refund',
  bid_escrow: 'Bid placed (escrow)',
  bid_refund: 'Bid refunded',
  trade_escrow: 'Trade escrow',
  trade_refund: 'Trade refunded',
  trade_payment_out: 'Trade payment sent',
};

export async function render(container) {
  let filter = null;
  let page = 1;
  const limit = 30;
  let loading = false;
  let done = false;

  const chipsRow = el('div', { class: 'chips-row' });
  FILTERS.forEach(([v, label]) => {
    chipsRow.append(el('button', {
      class: `chip${v === filter ? ' active' : ''}`,
      text: label,
      onclick: (e) => {
        filter = v;
        page = 1; done = false;
        chipsRow.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
        e.currentTarget.classList.add('active');
        list.innerHTML = '';
        load();
      },
    }));
  });

  container.append(
    el('div', { class: 'subpage-bar' },
      el('button', {
        class: 'subpage-back',
        type: 'button',
        'aria-label': 'Back',
        onclick: () => history.back(),
      }, icon('back')),
      el('h1', { class: 'subpage-title', text: 'Coin History' }),
      el('span', { class: 'coin-pill' }, coin(16), fmt(store.coins)),
    ),
    chipsRow,
  );

  const list = el('div', {});
  container.append(list);
  const sentinel = el('div', {});
  container.append(sentinel);

  async function load() {
    if (loading || done) return;
    loading = true;
    try {
      if (page === 1) list.append(el('div', { class: 'skeleton', style: 'height:60px;border-radius:14px' }));
      const res = await api.get('/me/transactions', { page, limit, type: filter || undefined });
      if (page === 1) list.innerHTML = '';

      if (!res.items.length && page === 1) {
        list.append(emptyState('coins', 'No transactions yet',
          'Your coin history will appear here after you spin, sell or trade.'));
        done = true;
        return;
      }

      res.items.forEach((t) => list.append(txRow(t)));
      if (res.items.length < limit) done = true;
      else page += 1;
    } catch (e) {
      list.innerHTML = '';
      list.append(emptyState('x', 'Failed to load history', e.message));
    } finally {
      loading = false;
    }
  }

  function txRow(t) {
    const isIn = t.amount > 0;
    return el('div', { class: 'tx-row' },
      el('div', { class: `tx-ic ${isIn ? 'in' : 'out'}`, text: isIn ? '+' : '−' }),
      el('div', { class: 'tx-body' },
        el('div', { class: 'tx-title', text: TYPE_LABELS[t.transaction_type] || t.transaction_type }),
        el('div', { class: 'tx-sub', text: `${timeAgo(t.created_at)}${t.balance_after != null ? ` · balance ${fmt(t.balance_after)}` : ''}` }),
      ),
      el('div', {},
        el('div', { class: `tx-amt ${isIn ? 'in' : 'out'}`, text: `${isIn ? '+' : ''}${fmt(t.amount)}` }),
      ),
    );
  }

  const io = new IntersectionObserver((en) => { if (en[0].isIntersecting) load(); }, { rootMargin: '300px' });
  io.observe(sentinel);
  onCleanup(() => io.disconnect());

  await load();
}
