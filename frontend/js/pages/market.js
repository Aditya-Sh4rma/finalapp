import { store } from '../store.js';
import { el, icon } from '../ui.js';
import { haptic } from '../tg.js';
import * as harem from './harem.js';
import * as auction from './auction.js';

export async function render(container) {
  container.classList.add('lg-page');
  let active = 'harem';

  /* ---- segmented tab bar ---- */
  const tabBar = el('div', { class: 'lg-tabs' });
  const haremTab = el('button', {
    class: 'lg-tab' + (active === 'harem' ? ' active' : ''),
    'aria-label': 'Harem',
    onclick: () => { haptic('light'); switchTab('harem'); },
  }, icon('crown'), el('span', { text: 'HAREM' }));

  const auctionTab = el('button', {
    class: 'lg-tab' + (active === 'auction' ? ' active' : ''),
    'aria-label': 'Auction',
    onclick: () => { haptic('light'); switchTab('auction'); },
  }, icon('gavel'), el('span', { text: 'AUCTION' }));

  tabBar.append(haremTab, auctionTab);

  /* ---- content host ---- */
  const contentEl = el('div', { class: 'lg-content' });

  async function switchTab(tab) {
    if (tab === active) return;
    active = tab;
    haremTab.classList.toggle('active', tab === 'harem');
    auctionTab.classList.toggle('active', tab === 'auction');
    contentEl.innerHTML = '';

    if (tab === 'harem') {
      await harem.render(contentEl);
    } else {
      await auction.render(contentEl);
    }
  }

  container.append(tabBar, contentEl);

  /* ---- initial ---- */
  await harem.render(contentEl);
}
