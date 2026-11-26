import { el } from '../ui.js?v=20261126ad';
import { onCleanup } from '../router.js?v=20261126ad';
import { haptic } from '../tg.js?v=20261126ad';
import * as harem from './harem.js?v=20261126ad';
import * as auction from './auction.js?v=20261126ad';
import * as trades from './trades.js?v=20261126ad';

const AUCTION_SUBS = new Set(['browse', 'mine', 'bids']);

export async function render(container, params, query = {}) {
  container.classList.add('lg-page', 'market-page');

  let active = ['harem', 'auction', 'trades'].includes(query.tab)
    ? query.tab : 'harem';
  let auctionSub = AUCTION_SUBS.has(query.sub) ? query.sub : 'browse';

  const topbar = document.getElementById('topbar');
  if (topbar) topbar.style.display = 'none';
  onCleanup(() => {
    const tb = document.getElementById('topbar');
    if (tb) tb.style.display = '';
  });

  const haremTab = el('button', {
    class: 'lg-tab' + (active === 'harem' ? ' active' : ''),
    'aria-label': 'Harem',
    onclick: () => { haptic('light'); switchTab('harem'); },
  }, el('span', { text: 'HAREM' }));

  const auctionTab = el('button', {
    class: 'lg-tab' + (active === 'auction' ? ' active' : ''),
    'aria-label': 'Auction',
    onclick: () => { haptic('light'); switchTab('auction'); },
  }, el('span', { text: 'AUCTION' }));

  const tradesTab = el('button', {
    class: 'lg-tab' + (active === 'trades' ? ' active' : ''),
    'aria-label': 'Trades',
    onclick: () => { haptic('light'); switchTab('trades'); },
  }, el('span', { text: 'TRADES' }));

  const tabBar = el('div', { class: 'lg-tabs' }, haremTab, auctionTab, tradesTab);

  const haremPane = el('div', { class: 'hub-pane', hidden: active !== 'harem' });
  const auctionPane = el('div', { class: 'hub-pane', hidden: active !== 'auction' });
  const tradesPane = el('div', { class: 'hub-pane', hidden: active !== 'trades' });
  const mounted = { harem: false, auction: false, trades: false };

  function syncUrl() {
    const hash = active === 'auction'
      ? '#/market?tab=auction' + (auctionSub !== 'browse' ? '&sub=' + auctionSub : '')
      : active === 'trades'
        ? '#/market?tab=trades'
        : '#/market';
    try {
      history.replaceState(null, '', location.pathname + location.search + hash);
    } catch (_) {}
  }

  async function ensurePane(tab) {
    if (tab === 'harem' && !mounted.harem) {
      mounted.harem = true;
      await harem.render(haremPane, {}, {});
    }
    if (tab === 'auction' && !mounted.auction) {
      mounted.auction = true;
      await auction.render(auctionPane, {}, { tab: auctionSub });
    }
    if (tab === 'trades' && !mounted.trades) {
      mounted.trades = true;
      await trades.render(tradesPane, {}, { embedded: true });
    }
  }

  async function switchTab(tab) {
    if (tab === active) return;
    active = tab;
    haremTab.classList.toggle('active', tab === 'harem');
    auctionTab.classList.toggle('active', tab === 'auction');
    tradesTab.classList.toggle('active', tab === 'trades');
    haremPane.hidden = tab !== 'harem';
    auctionPane.hidden = tab !== 'auction';
    tradesPane.hidden = tab !== 'trades';
    syncUrl();
    await ensurePane(tab);
  }

  // Keep the address bar shareable when the user changes auction sub-tabs.
  auctionPane.addEventListener('auction-tab', (e) => {
    auctionSub = AUCTION_SUBS.has(e.detail) ? e.detail : 'browse';
    if (active === 'auction') syncUrl();
  });

  container.append(tabBar, haremPane, auctionPane, tradesPane);

  function syncTabsHeight() {
    const h = Math.ceil(tabBar.getBoundingClientRect().height);
    if (h) container.style.setProperty('--market-tabs-height', h + 'px');
  }
  requestAnimationFrame(syncTabsHeight);
  window.addEventListener('resize', syncTabsHeight);
  onCleanup(() => window.removeEventListener('resize', syncTabsHeight));

  await ensurePane(active);
}
