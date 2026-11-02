import { api } from '../api.js?v=20261102a';
import { store } from '../store.js?v=20261102a';
import { navigate, onCleanup } from '../router.js?v=20261102a';
import { el, icon, fmt, charCard, skeletonGrid, emptyState, timeAgo, avatarEl, artImg } from '../ui.js?v=20261102a';
import { haptic } from '../tg.js?v=20261102a';
import { cleanUsername } from '../usernames.js?v=20261102a';
import { renderStreakCard } from '../../streak/card.js?v=20261102a';

function characterLabel(n) {
  const count = Number(n) || 0;
  return `${fmt(count)} ${count === 1 ? 'character' : 'characters'}`;
}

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
  const meName = me.first_name || cleanUsername(me.username, me.id) || 'Player';
  container.append(
    el('div', { class: 'hero-greeting' },
      avatarEl(meName, me.photo_url || null, 46),
      el('div', { class: 'hero-hi grow' },
        el('p', { text: greeting() }),
        el('h1', { text: meName }),
      ),
    ),
  );

  /* Balance card */
  const balanceAmount = el('span', { class: 'amount' }, fmt(me.coins));
  const streakCount = el('span', {}, `${me.streak_count || 0} day streak`);
  const characterCount = el('span', {}, characterLabel(me.character_count));
  const balance = el('div', { class: 'balance-card' },
    el('div', { class: 'row-between' },
      el('div', {},
        el('div', { class: 'balance-label', text: 'Coin Balance' }),
        el('div', { class: 'balance-value' },
          el('span', { class: 'coin-big' }),
          balanceAmount,
        ),
      ),
      el('button', {
        class: 'btn btn-sm btn-gold',
        onclick: () => navigate('/spin'),
      }, '+ Earn more'),
    ),
    el('div', { class: 'row mt-12', style: 'gap:16px;font-size:12px;color:var(--muted);font-weight:700' },
      characterCount,
      streakCount,
    ),
  );
  container.append(balance);

  /* Quick actions */
  container.append(
    el('div', { class: 'quick-actions' },
      qaItem('search', 'Search', () => navigate('/search')),
      qaItem('swap', 'Trades', () => navigate('/trades')),
      qaItem('trophy', 'Ranks', () => navigate('/leaderboard')),
      qaItem('coins', 'History', () => navigate('/transactions')),
    ),
  );

  /* Daily streak card (with claim) */
  container.append(renderStreakCard({
    onClaim: (r) => {
      if (typeof r?.balance === 'number') balanceAmount.textContent = fmt(r.balance);
      if (typeof r?.day === 'number') streakCount.textContent = `${r.day} day streak`;
      if (r?.waifu) {
        me.character_count = (Number(me.character_count) || 0) + 1;
        characterCount.textContent = characterLabel(me.character_count);
      }
    },
  }));

  /* Active event strip (derived from characters having events) */
  try {
    const latest = await api.get('/characters/latest', { limit: 30 });
    const evChar = latest.items.find((c) => c.event);
    if (evChar) {
      container.append(
        el('div', { class: 'event-strip' },
          el('div', { class: 'es-dot' }, icon('gavel')),
          el('div', { class: 'grow' },
            el('div', { class: 'fw-800 fs-14', text: `Active Event: ${evChar.event}` }),
            el('div', { class: 'fs-12 muted', text: `${evChar.name} and other event characters are in the pool — sell value boosted!` }),
          ),
        ),
      );
    }
  } catch (_) {}

  /* Live auctions rail */
  const liveSection = el('div', {},
    el('div', { class: 'section-head' },
      el('h2', { text: 'Ending Soon' }),
      el('a', { class: 'section-link', href: '#/auction' }, 'View all'),
    ),
    el('div', { class: 'hscroll' },
      el('div', { class: 'skeleton', style: 'width:168px;height:150px' }),
      el('div', { class: 'skeleton', style: 'width:168px;height:150px' }),
      el('div', { class: 'skeleton', style: 'width:168px;height:150px' }),
    ),
  );
  container.append(liveSection);

  const liveRail = liveSection.querySelector('.hscroll');
  try {
    const res = await api.get('/auctions', { status: 'active', sort: 'ending', limit: 10 });
    liveRail.innerHTML = '';
    if (!res.items.length) {
      liveSection.replaceChildren(
        el('div', { class: 'section-head' },
          el('h2', { text: 'Live Auctions' }),
          el('a', { class: 'section-link', href: '#/auction' }, 'View all'),
        ),
        emptyState('gavel', 'No auctions yet',
          'Be the first! List a character from your harem.',
          el('button', { class: 'btn btn-primary mt-12', onclick: () => navigate('/create-auction'), text: 'Create Auction' })),
      );
    } else {
      res.items.forEach((a) => liveRail.append(auctionMini(a)));
    }
  } catch (e) {
    liveRail.innerHTML = '';
    liveRail.append(el('p', { class: 'muted fs-13', text: 'Failed to load auctions.' }));
  }

  /* Just listed rail */
  const listedSection = el('div', {},
    el('div', { class: 'section-head' },
      el('h2', { text: 'Just Listed' }),
      el('a', { class: 'section-link', href: '#/auction?sort=newest' }, 'View all'),
    ),
    el('div', { class: 'hscroll' },
      el('div', { class: 'skeleton', style: 'width:168px;height:150px' }),
      el('div', { class: 'skeleton', style: 'width:168px;height:150px' }),
      el('div', { class: 'skeleton', style: 'width:168px;height:150px' }),
    ),
  );
  container.append(listedSection);

  const listRail = listedSection.querySelector('.hscroll');
  try {
    const res = await api.get('/auctions', { sort: 'newest', limit: 10 });
    listRail.innerHTML = '';
    if (!res.items.length) {
      listedSection.remove();
    } else {
      res.items.forEach((a) => listRail.append(auctionMini(a)));
    }
  } catch (e) {
    listRail.innerHTML = '';
  }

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
