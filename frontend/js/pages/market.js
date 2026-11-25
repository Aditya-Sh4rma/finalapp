import { el } from '../ui.js?v=20261125a';
import { onCleanup } from '../router.js?v=20261125a';
import { haptic } from '../tg.js?v=20261125a';
import * as harem from './harem.js?v=20261125a';
import * as auction from './auction.js?v=20261125a';

const AUCTION_SUBS = new Set(['browse', 'mine', 'bids']);

export async function render(container, params, query = {}) {
  container.classList.add('lg-page', 'market-page');

  let active = query.tab === 'auction' ? 'auction' : 'harem';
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

  const tabBar = el('div', { class: 'lg-tabs' }, haremTab, auctionTab);

  const haremPane = el('div', { class: 'hub-pane', hidden: active !== 'harem' });
  const auctionPane = el('div', { class: 'hub-pane', hidden: active !== 'auction' });
  const mounted = { harem: false, auction: false };

  function syncUrl() {
    const hash = active === 'auction'
      ? '#/market?tab=auction' + (auctionSub !== 'browse' ? '&sub=' + auctionSub : '')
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
  }

  async function switchTab(tab) {
    if (tab === active) return;
    active = tab;
    haremTab.classList.toggle('active', tab === 'harem');
    auctionTab.classList.toggle('active', tab === 'auction');
    haremPane.hidden = tab !== 'harem';
    auctionPane.hidden = tab !== 'auction';
    syncUrl();
    await ensurePane(tab);
  }

  // Keep the address bar shareable when the user changes auction sub-tabs.
  auctionPane.addEventListener('auction-tab', (e) => {
    auctionSub = AUCTION_SUBS.has(e.detail) ? e.detail : 'browse';
    if (active === 'auction') syncUrl();
  });

  container.append(tabBar, haremPane, auctionPane);

  function syncTabsHeight() {
    const h = Math.ceil(tabBar.getBoundingClientRect().height);
    if (h) container.style.setProperty('--market-tabs-height', h + 'px');
  }
  requestAnimationFrame(syncTabsHeight);
  window.addEventListener('resize', syncTabsHeight);
  onCleanup(() => window.removeEventListener('resize', syncTabsHeight));

  await ensurePane(active);
}
