import { api } from '../api.js?v=20261102c';
import { store } from '../store.js?v=20261102c';
import { navigate, onCleanup } from '../router.js?v=20261102c';
import { el, icon, fmt, charCard, emptyState, avatarEl, artImg, rarityGem } from '../ui.js?v=20261102c';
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

function buildHero(c, userChip) {
  const hero = el('section', { class: 'home-hero' });
  if (c?.rarity_color) hero.style.setProperty('--hh-rc', c.rarity_color);

  if (c) hero.append(artImg(c, 'hh-art'));

  hero.append(
    el('div', { class: 'hh-shade' }),
    el('div', { class: 'hh-top' },
      userChip,
      el('span', { class: 'hh-tag', text: c?.event ? 'EVENT DROP' : 'FEATURED' }),
    ),
    el('div', { class: 'hh-body' },
      el('div', { class: 'hh-kicker' },
        c
          ? el('span', {
              class: 'hh-rarity',
              style: `color:${c.rarity_color || 'var(--gold)'}`,
            },
              rarityGem(c.rarity_color, 9),
              el('span', { text: c.rarity_name || 'Character' }),
            )
          : el('span', { class: 'hh-rarity', text: 'WELCOME' }),
        c?.anime ? el('span', { class: 'hh-dot', text: '·' }) : null,
        c?.anime ? el('span', { class: 'hh-anime', text: c.anime }) : null,
      ),
      el('h1', { class: 'hh-name', text: c ? c.name : 'Start your collection' }),
      el('p', {
        class: 'hh-sub',
        text: c
          ? (c.event ? `Active event: ${c.event}` : 'Fresh drop — now in the spin pool')
          : 'Spin a character and start building your harem.',
      }),
      el('div', { class: 'hh-actions' },
        el('button', {
          class: 'btn btn-primary btn-sm hh-spin',
          type: 'button',
          onclick: () => { haptic(); navigate('/spin'); },
        }, icon('zap'), el('span', { text: 'Spin now' })),
        c
          ? el('button', {
              class: 'btn btn-sm hh-view',
              type: 'button',
              onclick: () => { haptic(); navigate(`/char/${c.id}`); },
            }, el('span', { text: 'View card' }), icon('chevron'))
          : null,
      ),
    ),
  );
  return hero;
}

export async function render(container) {
  container.append(el('div', {},
    el('div', { class: 'skeleton', style: 'height:320px;width:100%;border-radius:24px' }),
  ));
  const me = store.me || await store.refreshMe();
  store.refreshMe();

  container.innerHTML = '';
  if (!me) {
    container.append(emptyState('x', 'Could not load profile', 'Please reopen the app.'));
    return;
  }

  const meName = me.first_name || `Player ${me.id}`;
  const userChip = el('div', { class: 'hh-user' },
    avatarEl(meName, me.photo_url || null, 38),
    el('div', { class: 'hh-user-copy' },
      el('p', { text: greeting() }),
      el('b', { text: meName }),
    ),
  );

  /* Hero — fills in as soon as the latest character arrives. */
  const heroHost = el('div', { class: 'home-hero-host' },
    el('div', { class: 'skeleton', style: 'height:320px;border-radius:24px' }),
  );
  container.append(heroHost);

  /* Quick dock */
  container.append(
    el('div', { class: 'quick-actions' },
      qaItem('search', 'Search', () => navigate('/search')),
      qaItem('swap', 'Trades', () => navigate('/trades')),
      qaItem('trophy', 'Ranks', () => navigate('/leaderboard')),
      qaItem('gavel', 'Auctions', () => navigate('/auction')),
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
        sectionHead('Your Harem', '#/market?tab=harem'),
        homeEmpty('x', 'Could not load your harem', 'Check your connection and try again.', 'Retry', syncHarem),
      );
      return;
    }
    const items = (res.items || []).slice(0, 6);
    if (!items.length) {
      collectionSection.replaceChildren(
        sectionHead('Your Harem', '#/market?tab=harem'),
        homeEmpty('crown', 'Your harem is empty', 'Catch your first character and start building.', 'Spin now', () => navigate('/spin')),
      );
      return;
    }
    collectionRail.innerHTML = '';
    items.forEach((c) => collectionRail.append(homeCharCard(c)));
  }

  container.append(renderStreakCard({
    onClaim: (r) => {
      if (r?.waifu) syncHarem();
    },
  }));

  /* Your Harem */
  const collectionRail = el('div', { class: 'hscroll home-rail' });
  fillLoadingRail(collectionRail, 150, 228);
  const collectionSection = el('div', {},
    sectionHead('Your Harem', '#/market?tab=harem'),
    collectionRail,
  );
  container.append(collectionSection);

  /* Fresh Drops */
  const dropsRail = el('div', { class: 'hscroll home-rail' });
  fillLoadingRail(dropsRail, 150, 228);
  const dropsSection = el('div', {},
    sectionHead('Fresh Drops', '#/search'),
    dropsRail,
  );
  container.append(dropsSection);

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

  /* Load independently so one request never blocks the rest. */
  api.get('/characters/latest', { limit: 30 }).then((res) => {
    if (!container.isConnected) return;
    const items = res.items || [];
    const featured = items.find((c) => c.event) || items[0] || null;
    heroHost.replaceChildren(buildHero(featured, userChip));

    const drops = items.filter((c) => c.id !== featured?.id).slice(0, 8);
    if (!drops.length) {
      dropsSection.remove();
      return;
    }
    dropsRail.innerHTML = '';
    drops.forEach((c) => dropsRail.append(homeCharCard(c)));
  }).catch(() => {
    if (container.isConnected) heroHost.replaceChildren(buildHero(null, userChip));
  });

  syncHarem();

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
