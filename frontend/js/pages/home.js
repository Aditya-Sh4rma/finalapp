import { api } from '../api.js?v=20261102c';
import { store } from '../store.js?v=20261102c';
import { navigate, onCleanup } from '../router.js?v=20261102c';
import { el, icon, fmt, charCard, emptyState, avatarEl, artImg } from '../ui.js?v=20261102c';
import { haptic } from '../tg.js?v=20261102c';
import { renderStreakCard } from '../../streak/card.js?v=20261102c';

function greeting() {
  let h;
  try {
    h = parseInt(new Intl.DateTimeFormat('en-IN',
      { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }
    ).format(new Date()), 10);
  } catch (_) {
    h = new Date().getHours();
  }
  if (h < 5) return 'Up late?';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function sectionHead(title, href, label = 'View all') {
  return el('div', { class: 'section-head' },
    el('h2', { text: title }),
    href ? el('a', { class: 'section-link', href }, label) : null,
  );
}

function walletStat(ic, valueEl, label) {
  return el('span', { class: 'wallet-stat' },
    el('span', { class: 'ws-ic' }, icon(ic)),
    el('span', { class: 'ws-copy' }, valueEl, el('span', { text: label })),
  );
}

function homeEmpty(ic, title, sub, ctaLabel, onAction) {
  return el('div', { class: 'home-empty' },
    el('span', { class: 'he-ic' }, icon(ic)),
    el('div', { class: 'he-title', text: title }),
    el('div', { class: 'he-sub', text: sub }),
    ctaLabel
      ? el('button', {
          class: 'btn btn-primary btn-sm',
          type: 'button',
          onclick: () => { haptic(); onAction(); },
        }, ctaLabel)
      : null,
  );
}

function homeCharCard(c) {
  return charCard(c, {
    count: Number(c.owned) > 1 ? c.owned : null,
    onClick: () => { haptic(); navigate(`/char/${c.id}`); },
  });
}

function fillLoadingRail(rail, width, height) {
  rail.innerHTML = '';
  for (let i = 0; i < 3; i += 1) {
    rail.append(el('div', {
      class: 'skeleton',
      style: `width:${width}px;height:${height}px;border-radius:18px`,
    }));
  }
}

function auctionMini(a) {
  const c = a.character || {};
  const mini = el('a', { class: 'auc-mini', href: `#/auction/${a.id}` });
  const art = el('div', { class: 'art' });
  art.append(artImg(c));
  const price = a.status === 'active'
    ? (a.current_bid ?? a.starting_bid)
    : (a.sale_price ?? a.starting_bid);

  let timer = null;
  if (a.ends_at && a.status === 'active') {
    timer = el('span', { class: 'timer-chip', 'data-ends': a.ends_at }, icon('clock'), el('span', { text: '—' }));
  }

  mini.append(
    art,
    el('div', { class: 'info' },
      el('div', { class: 'nm', text: c.name || '#' + a.character_id }),
      el('div', { class: 'meta' },
        el('span', { class: 'price-tag', text: fmt(price) }),
        timer,
      ),
    ),
  );
  return mini;
}

export async function render(container) {
  container.append(el('div', {},
    el('div', { class: 'skeleton', style: 'height:46px;width:70%' }),
  ));
  const me = store.me || await store.refreshMe();
  store.refreshMe();

  container.innerHTML = '';
  if (!me) {
    container.append(emptyState('x', 'Could not load profile', 'Please reopen the app.'));
    return;
  }

  /* Greeting */
  const meName = me.first_name || `Player ${me.id}`;
  container.append(
    el('div', { class: 'hero-greeting' },
      avatarEl(meName, me.photo_url || null, 46),
      el('div', { class: 'hero-hi grow' },
        el('p', { text: greeting() }),
        el('h1', { text: meName }),
      ),
    ),
  );

  /* Wallet */
  const balanceAmount = el('span', { class: 'amount' }, fmt(me.coins));
  const charValue = el('b', { text: '—' });
  const streakValue = el('b', { text: fmt(me.streak_count || 0) });
  const balance = el('div', { class: 'balance-card home-wallet' },
    el('div', { class: 'row-between wallet-head' },
      el('div', {},
        el('div', { class: 'balance-label', text: 'Coin Balance' }),
        el('div', { class: 'balance-value' },
          el('span', { class: 'coin-big' }),
          balanceAmount,
        ),
      ),
      el('button', {
        class: 'btn btn-sm btn-gold',
        type: 'button',
        onclick: () => { haptic(); navigate('/spin'); },
      }, el('span', { text: 'Earn more' })),
    ),
    el('div', { class: 'wallet-stats' },
      walletStat('crown', charValue, 'characters'),
      walletStat('fire', streakValue, 'day streak'),
    ),
  );
  container.append(balance);

  /* Quick actions */
  container.append(
    el('div', { class: 'quick-actions' },
      qaItem('search', 'Search', () => navigate('/search')),
      qaItem('swap', 'Trades', () => navigate('/trades')),
      qaItem('trophy', 'Ranks', () => navigate('/leaderboard')),
      qaItem('gavel', 'Auctions', () => navigate('/auction')),
    ),
  );

  /* Spin CTA */
  container.append(
    el('button', {
      class: 'spin-banner',
      type: 'button',
      onclick: () => { haptic(); navigate('/spin'); },
    },
      el('span', { class: 'sb-orb' }),
      el('div', { class: 'sb-copy' },
        el('div', { class: 'sb-title', text: 'Feeling lucky?' }),
        el('div', { class: 'sb-sub', text: 'Spin a character · 500 coins' }),
      ),
      el('span', { class: 'sb-cta' }, icon('zap'), el('span', { text: 'Spin now' })),
    ),
  );

  /* Daily streak card (with claim) */
  let haremSeq = 0;

  async function syncHarem() {
    const seq = ++haremSeq;
    const res = await api.get('/harem', { limit: 6, sort: 'rarity' }).catch(() => null);
    if (seq !== haremSeq || !container.isConnected) return;
    if (!res) {
      collectionSection.replaceChildren(
        sectionHead('Your Collection', '#/market?tab=harem'),
        homeEmpty('x', 'Could not load collection', 'Check your connection and try again.', 'Retry', syncHarem),
      );
      return;
    }
    const items = (res.items || []).slice(0, 6);
    const unique = res.stats?.characters !== undefined ? res.stats.characters : res.total;
    if (unique !== undefined) charValue.textContent = fmt(unique);
    if (!items.length) {
      collectionSection.replaceChildren(
        sectionHead('Your Collection', '#/market?tab=harem'),
        homeEmpty('crown', 'Your collection is empty', 'Catch your first character and start building.', 'Spin now', () => navigate('/spin')),
      );
      return;
    }
    collectionRail.innerHTML = '';
    items.forEach((c) => collectionRail.append(homeCharCard(c)));
  }

  container.append(renderStreakCard({
    onClaim: (r) => {
      if (typeof r?.balance === 'number') balanceAmount.textContent = fmt(r.balance);
      if (typeof r?.day === 'number') streakValue.textContent = fmt(r.day);
      if (r?.waifu) syncHarem();
    },
  }));

  /* Collection rail */
  const collectionRail = el('div', { class: 'hscroll home-rail' });
  fillLoadingRail(collectionRail, 150, 228);
  const collectionSection = el('div', {},
    sectionHead('Your Collection', '#/market?tab=harem'),
    collectionRail,
  );
  container.append(collectionSection);

  /* Ending Soon */
  const endingRail = el('div', { class: 'hscroll' });
  fillLoadingRail(endingRail, 168, 168);
  const endingSection = el('div', {},
    sectionHead('Ending Soon', '#/auction'),
    endingRail,
  );
  container.append(endingSection);

  /* Just Listed */
  const listedRail = el('div', { class: 'hscroll' });
  fillLoadingRail(listedRail, 168, 168);
  const listedSection = el('div', {},
    sectionHead('Just Listed', '#/auction?sort=newest'),
    listedRail,
  );
  container.append(listedSection);

  /* Load the rails independently so one slow request never blocks another. */
  syncHarem();

  api.get('/characters/latest', { limit: 30 }).then((latest) => {
    if (!container.isConnected) return;
    const evChar = (latest.items || []).find((c) => c.event);
    if (!evChar) return;
    const strip = el('div', { class: 'event-strip' },
      el('div', { class: 'es-dot' }, icon('gavel')),
      el('div', { class: 'grow' },
        el('div', { class: 'fw-800 fs-14', text: `Active Event: ${evChar.event}` }),
        el('div', { class: 'fs-12 muted', text: `${evChar.name} and other event characters are in the pool — sell value boosted!` }),
      ),
    );
    container.insertBefore(strip, collectionSection);
  }).catch(() => {});

  function loadEnding() {
    api.get('/auctions', { status: 'active', sort: 'ending', limit: 10 }).then((res) => {
      if (!container.isConnected) return;
      const items = res.items || [];
      if (!items.length) {
        endingSection.replaceChildren(
          sectionHead('Auction House', '#/auction'),
          homeEmpty('gavel', 'No live auctions', 'List a character and start the bidding.', 'Create Auction', () => navigate('/create-auction')),
        );
        return;
      }
      endingRail.innerHTML = '';
      items.forEach((a) => endingRail.append(auctionMini(a)));
    }).catch(() => {
      if (!container.isConnected) return;
      endingSection.replaceChildren(
        sectionHead('Auction House', '#/auction'),
        homeEmpty('x', 'Could not load auctions', 'Check your connection and try again.', 'Retry', loadEnding),
      );
    });
  }

  api.get('/auctions', { sort: 'newest', limit: 10 }).then((res) => {
    if (!container.isConnected) return;
    const items = res.items || [];
    if (!items.length) {
      listedSection.remove();
      return;
    }
    listedRail.innerHTML = '';
    items.forEach((a) => listedRail.append(auctionMini(a)));
  }).catch(() => {
    if (container.isConnected) listedSection.remove();
  });

  loadEnding();

  startTimerLoop();
  onCleanup(() => {
    timers.forEach(clearInterval);
    timers.length = 0;
    loopRunning = false;
  });
}

const timers = [];
let loopRunning = false;

function startTimerLoop() {
  if (loopRunning) return;
  loopRunning = true;
  const tick = () => {
    document.querySelectorAll('[data-ends]').forEach((chip) => {
      const ends = new Date(chip.dataset.ends).getTime();
      const left = ends - Date.now();
      const span = chip.querySelector('span');
      if (!span) return;
      if (left <= 0) {
        span.textContent = 'ended';
        chip.classList.add('hot');
        return;
      }
      const h = Math.floor(left / 3600000);
      const m = Math.floor((left % 3600000) / 60000);
      const s = Math.floor((left % 60000) / 1000);
      span.textContent = h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
      if (left < 5 * 60000) chip.classList.add('hot');
    });
  };
  const iv = setInterval(tick, 1000);
  timers.push(iv);
  tick();
}

function qaItem(ic, label, onClick) {
  return el('button', { class: 'qa-item', onclick: () => { haptic(); onClick(); } },
    icon(ic), label,
  );
}
