import { api } from '../api.js?v=20261209b';
import { store } from '../store.js?v=20261209b';
import { navigate, onCleanup } from '../router.js?v=20261209b';
import { el, icon, fmt, charCard, artImg, rarityGem } from '../ui.js?v=20261209b';
import { haptic } from '../tg.js?v=20261209b';
import { taskRow } from '../taskUi.js?v=20261209b';
import { getHomeTasks } from '../taskStore.js?v=20261209b';

function sectionHead(title, href, label = 'View all') {
  return el('div', { class: 'section-head' },
    el('h2', { text: title }),
    href ? el('button', {
      class: 'section-link',
      type: 'button',
      onclick: () => navigate(href.replace(/^#/, '')),
    }, label) : null,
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
  const mini = el('button', {
    class: 'auc-mini',
    type: 'button',
    onclick: () => { haptic(); navigate(`/auction/${a.id}`); },
  });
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

function buildHero(c) {
  const hero = el('section', { class: 'home-hero' });
  if (c?.rarity_color) hero.style.setProperty('--hh-rc', c.rarity_color);

  if (c) {
    const heroArt = artImg(c, 'hh-art');
    /* The hero is the first visible image on Home: decode it eagerly while
       offscreen rail cards keep their lazy loading. */
    if (heroArt.tagName === 'IMG') {
      heroArt.loading = 'eager';
      heroArt.setAttribute('fetchpriority', 'high');
    }
    hero.append(heroArt);
  }

  hero.append(
    el('div', { class: 'hh-shade' }),
    el('div', { class: 'hh-top' },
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

function preloadProfileMedia(profile) {
  if (!profile) return;
  const urls = [profile.avatar_url, profile.photo_url, profile.banner_url];
  urls.forEach((url) => {
    if (!url) return;
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
  });
}

export async function render(container) {
  let disposed = false;
  let timerIv = null;

  function onVisibility() {
    if (!document.hidden) tickTimers();
  }

  onCleanup(() => {
    disposed = true;
    if (timerIv) {
      clearInterval(timerIv);
      timerIv = null;
    }
    document.removeEventListener('visibilitychange', onVisibility);
  });

  /* Profile is loaded alongside the sections, not before them. */
  preloadProfileMedia(store.me);
  const meReady = store.refreshMe()
    .then((fresh) => {
      if (disposed) return fresh;
      preloadProfileMedia(fresh);
      return fresh;
    })
    .catch(() => null);

  /* Hero — fills in as soon as the latest character arrives. */
  const heroHost = el('div', { class: 'home-hero-host' },
    el('div', { class: 'skeleton', style: 'height:320px;border-radius:24px' }),
  );
  container.append(heroHost);

  /* Quick dock */
  container.append(
    el('div', { class: 'quick-actions' },
      qaItem('search', 'Search', () => navigate('/search')),
      qaItem('trophy', 'Ranks', () => navigate('/leaderboard')),
    ),
  );

  /* Earn coins — inserted below shortcuts, above Fresh Drops. */
  const earnHost = el('div', { class: 'earn-home' },
    el('div', { class: 'skeleton', style: 'height:68px;border-radius:16px' }),
    el('div', { class: 'skeleton', style: 'height:68px;border-radius:16px' }),
  );
  const earnSection = el('section', { class: 'earn-section' },
    sectionHead('Earn coins', '#/tasks', 'See all'),
    earnHost,
  );
  container.append(earnSection);

  const tasksReady = getHomeTasks().then((data) => {
    if (disposed) return;
    earnHost.innerHTML = '';
    const tasks = data.tasks || [];
    if (!tasks.length) {
      earnHost.append(el('button', {
        class: 'earn-caught-up',
        type: 'button',
        onclick: () => { haptic(); navigate('/tasks'); },
      },
        el('span', { class: 'earn-caught-ic' }, icon('check')),
        el('span', {},
          el('b', { text: 'All caught up' }),
          el('span', { text: 'No tasks waiting right now' }),
        ),
      ));
      return;
    }
    const list = el('div', { class: 'task-list earn-task-list' });
    tasks.forEach((task) => list.append(taskRow(task, {
      compact: true,
      onOpen: () => { haptic(); navigate('/tasks'); },
      progress: task.type === 'invite_friend'
        ? {
            current: Number((data.referral || {}).invited_total) || 0,
            target: Number(task.target_count) || 1,
          }
        : null,
    })));
    earnHost.append(list);
  }).catch(() => {
    /* Silent by design: a failed tasks request must not disturb Home. */
    if (disposed) return;
    earnSection.remove();
  });

  /* Fresh Drops */
  const dropsRail = el('div', { class: 'hscroll home-rail' });
  fillLoadingRail(dropsRail, 150, 228);
  const dropsSection = el('div', {},
    sectionHead('Fresh Drops', '#/search'),
    dropsRail,
  );
  container.append(dropsSection);

  /* Ending Soon */
  const endingSection = el('div', {});
  let endingRail = null;

  function mountEndingRail() {
    const rail = el('div', { class: 'hscroll' });
    fillLoadingRail(rail, 168, 168);
    endingSection.replaceChildren(sectionHead('Ending Soon', '#/auction'), rail);
    endingRail = rail;
    return rail;
  }

  mountEndingRail();
  container.append(endingSection);

  /* Just Listed */
  const listedRail = el('div', { class: 'hscroll' });
  fillLoadingRail(listedRail, 168, 168);
  const listedSection = el('div', {},
    sectionHead('Just Listed', '#/auction?sort=newest'),
    listedRail,
  );
  container.append(listedSection);

  /* Start every section together; none of them waits on another. */
  const dropsReady = api.get('/characters/latest', { limit: 30 }, { timeout: 8000 }).then((res) => {
    if (disposed) return;
    const items = res.items || [];
    const featured = items.find((c) => c.event) || items[0] || null;
    heroHost.replaceChildren(buildHero(featured));

    const drops = items.filter((c) => c.id !== featured?.id).slice(0, 8);
    if (!drops.length) {
      dropsSection.remove();
      return;
    }
    dropsRail.innerHTML = '';
    drops.forEach((c) => dropsRail.append(homeCharCard(c)));
  }).catch(() => {
    if (disposed) return;
    heroHost.replaceChildren(buildHero(null));
  });

  function retryEnding() {
    if (disposed) return;
    mountEndingRail();
    loadEnding();
  }

  function loadEnding() {
    return api.get('/auctions', { status: 'active', sort: 'ending', limit: 10 }, { timeout: 8000 }).then((res) => {
      if (disposed) return;
      const items = res.items || [];
      if (!items.length) {
        endingSection.replaceChildren(
          sectionHead('Auction House', '#/auction'),
          homeEmpty('gavel', 'No live auctions', 'List a character and start the bidding.', 'Create Auction', () => navigate('/create-auction')),
        );
        return;
      }
      if (!endingRail || !endingRail.isConnected) mountEndingRail();
      endingRail.innerHTML = '';
      items.forEach((a) => endingRail.append(auctionMini(a)));
    }).catch(() => {
      if (disposed) return;
      endingSection.replaceChildren(
        sectionHead('Auction House', '#/auction'),
        homeEmpty('x', 'Could not load auctions', 'Check your connection and try again.', 'Retry', retryEnding),
      );
    });
  }

  const listedReady = api.get('/auctions', { sort: 'newest', limit: 10 }, { timeout: 8000 }).then((res) => {
    if (disposed) return;
    const items = res.items || [];
    if (!items.length) {
      listedSection.remove();
      return;
    }
    listedRail.innerHTML = '';
    items.forEach((a) => listedRail.append(auctionMini(a)));
  }).catch(() => {
    if (disposed) return;
    listedSection.remove();
  });

  const endingReady = loadEnding();

  document.addEventListener('visibilitychange', onVisibility);
  startTimerLoop();

  function tickTimers() {
    if (disposed || document.hidden) return;
    container.querySelectorAll('[data-ends]').forEach((chip) => {
      const ends = new Date(chip.dataset.ends).getTime();
      if (!isFinite(ends)) return;
      const left = ends - Date.now();
      const span = chip.querySelector('span');
      if (!span) return;
      let text;
      if (left <= 0) {
        text = 'ended';
        chip.classList.add('hot');
      } else {
        const h = Math.floor(left / 3600000);
        const m = Math.floor((left % 3600000) / 60000);
        const s = Math.floor((left % 60000) / 1000);
        text = h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
        if (left < 5 * 60000) chip.classList.add('hot');
      }
      if (span.textContent !== text) span.textContent = text;
    });
  }

  function startTimerLoop() {
    if (timerIv) return;
    timerIv = setInterval(tickTimers, 1000);
    tickTimers();
  }

  /* The boot curtain waits for this promise so Home is revealed fully
     painted. Requests are already parallel; the cap only protects against
     a dead connection. */
  await Promise.race([
    Promise.allSettled([meReady, tasksReady, dropsReady, endingReady, listedReady]),
    new Promise((resolve) => setTimeout(resolve, 7000)),
  ]);
}

function qaItem(ic, label, onClick) {
  return el('button', { class: 'qa-item', onclick: () => { haptic(); onClick(); } },
    icon(ic), label,
  );
}
