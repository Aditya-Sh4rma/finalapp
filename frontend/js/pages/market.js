import { api } from '../api.js';
import { store } from '../store.js';
import { el, icon } from '../ui.js';
import { navigate } from '../router.js';
import { haptic } from '../tg.js';

export async function render(container) {
  container.classList.add('lg-page');
  container.append(el('div', { class: 'skeleton', style: 'height:200px;border-radius:24px' }));
  const me = await store.refreshMe();
  container.innerHTML = '';

  container.append(
    el('div', { class: 'spk-head' },
      el('div', { class: 'spk-head-title' },
        el('span', { class: 'spk-kicker', text: 'TRADE HUB' }),
        el('span', { class: 'spk-name', text: 'Market' })),
    ),
  );

  container.append(haremCard(me), auctionCard());
}

function haremCard(me) {
  const metaEl = el('div', { class: 'lg-card-meta' });
  if (me) {
    metaEl.append(
      el('span', { class: 'lg-crown-mini' }, '👑'),
      el('span', { text: `${me.character_count ?? 0} characters owned` }),
    );
  }

  const sparkles = el('div', { class: 'lg-note-fx' });
  for (let i = 0; i < 2; i++) {
    sparkles.append(el('i', {
      class: `lg-spark s${i + 1}`,
      style: `animation-delay:${i * 1.4}s`,
    }));
  }

  return el('button', {
    class: 'lg-card lg-harem',
    'aria-label': 'Open Harem',
    onclick: () => {
      haptic('medium');
      navigate('/harem');
    },
  },
    sparkles,
    el('div', { class: 'lg-card-art' },
      el('div', { class: 'lg-crown-art' },
        el('div', { class: 'lg-crown-glow' }),
        el('div', { class: 'lg-crown-base' }, '👑'),
        el('div', { class: 'lg-crown-pedestal' })),
    ),
    el('div', { class: 'lg-card-body' },
      el('div', { class: 'lg-card-kicker' }, 'YOUR COLLECTION'),
      el('div', { class: 'lg-card-title', text: 'HAREM' }),
      el('div', { class: 'lg-card-sub' }, 'View • Sell • Manage waifus'),
      metaEl,
    ),
    el('div', { class: 'lg-card-chev', 'aria-hidden': 'true' }, '›'),
  );
}

function auctionCard() {
  const metaEl = el('div', { class: 'lg-card-meta' });

  api.get('/auctions', { status: 'active', limit: 1 }).then(res => {
    if (!res || !metaEl.isConnected) return;
    const count = res.total ?? (res.items || []).length;
    metaEl.append(
      el('span', { class: 'lg-gavel-live' }),
      el('span', { text: count > 0 ? `${count} live auctions` : 'No live auctions' }),
    );
  }).catch(() => {
    if (metaEl.isConnected) {
      metaEl.append(el('span', { text: 'Bid • Win • Collect' }));
    }
  });

  return el('button', {
    class: 'lg-card lg-auction',
    'aria-label': 'Open Auction House',
    onclick: () => {
      haptic('medium');
      navigate('/auction');
    },
  },
    el('div', { class: 'lg-card-art' },
      el('div', { class: 'lg-gavel-art' },
        el('div', { class: 'lg-gavel-stick' }),
        el('div', { class: 'lg-gavel-head' }),
        el('div', { class: 'lg-gavel-sound s1' }),
        el('div', { class: 'lg-gavel-sound s2' })),
    ),
    el('div', { class: 'lg-card-body' },
      el('div', { class: 'lg-card-kicker' }, 'BIDDING HOUSE'),
      el('div', { class: 'lg-card-title', text: 'AUCTION' }),
      el('div', { class: 'lg-card-sub' }, 'Bid • Snipe • Win waifus'),
      metaEl,
    ),
    el('div', { class: 'lg-card-chev', 'aria-hidden': 'true' }, '›'),
  );
}
