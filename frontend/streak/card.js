import { api } from '../js/api.js?v=20261126ah';
import { store } from '../js/store.js?v=20261126ah';
import { el, fmt, toast } from '../js/ui.js?v=20261126ah';
import { onCleanup, navigate } from '../js/router.js?v=20261126ah';
import { haptic } from '../js/tg.js?v=20261126ah';
import { coin } from '../js/coin.js?v=20261126ah';

let activeOverlay = null;

/* Share the last known status across Home and the Arcade. Opening the sheet
   from a cached snapshot makes the transition feel instant: the card paints
   first, then the fresh request only updates it in the background. */
let statusCache = null;
let statusCachedAt = 0;
const CACHE_FRESH_MS = 90_000;

function cacheStatus(st) {
  if (!st) return;
  statusCache = st;
  statusCachedAt = Date.now();
}

function cachedStatus() {
  return statusCache && Date.now() - statusCachedAt < CACHE_FRESH_MS
    ? statusCache
    : null;
}

function watchOverlay() {
  const opened = activeOverlay;
  if (!opened) return;
  onCleanup(() => {
    if (activeOverlay !== opened) return;
    activeOverlay = null;
    clearInterval(countdownTimer);
    countdownTimer = null;
    document.body.classList.remove('sk-lock');
    opened.remove();
  });
}

/* The Arcade lobby paints its own compact weekly card, but the full
   30-day calendar still belongs to this module. Expose one opener so the
   lobby does not have to keep a hidden card mounted just to trigger it. */
export async function openStreakSheet({ status = null, onChange = null } = {}) {
  if (activeOverlay) return;
  haptic('medium');

  const refresh = () => api.get('/streak/status')
    .then((fresh) => {
      if (!fresh) return null;
      cacheStatus(fresh);
      if (onChange) {
        try { onChange(fresh); } catch (_) {}
      }
      return fresh;
    })
    .catch(() => null);

  const boot = status || cachedStatus();
  if (boot) {
    openCalendar(boot, refresh, null);
    watchOverlay();
    refresh();
    return;
  }

  try {
    const fresh = await api.get('/streak/status');
    if (!fresh) {
      toast('Could not load daily streak', 'error');
      return;
    }
    cacheStatus(fresh);
    if (onChange) {
      try { onChange(fresh); } catch (_) {}
    }
    openCalendar(fresh, refresh, null);
    watchOverlay();
  } catch (e) {
    toast(e.message || 'Could not load daily streak', 'error');
  }
}

function svgIcon(paths, cls = '') {
  const s = el('span', { class: `sk-ic ${cls}`.trim() });
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  return s;
}

const P_FLAME = '<path d="M12 22c4.4 0 7-2.8 7-6.7 0-3.3-2-5.6-3.5-7.3C14 6.3 13 4.5 13 2c-3 2-4.2 4.6-4.2 6.9 0 1.2.3 2.2.7 3-1.5-.4-2.4-1.7-2.7-3C5.6 10.4 5 12.3 5 14.3 5 19.2 7.6 22 12 22z"/>';
const P_CARD = '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 15l4-4 3 3 5-5 6 6"/>';
const P_CHECK = '<path d="M20 6 9 17l-5-5"/>';
const P_CROWN = '<path d="M3 8l4.5 3L12 4l4.5 7L21 8l-1.5 11h-15z"/><path d="M5 19h14"/>';
const P_COIN = '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>';
const P_CALENDAR = '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/><path d="M8 14h2M14 14h2M8 18h2M14 18h2"/>';
const P_X = '<path d="M18 6 6 18M6 6l12 12"/>';

export function renderStreakCard({
  onClaim = null,
  navigateOnClick = false,
  autoOpen = false,
  onAutoOpen = null,
} = {}) {
  const card = el('button', {
    class: 'sk-card sk-loading',
    'aria-label': navigateOnClick
      ? 'Open the daily streak in the Arcade'
      : 'Daily streak',
  });
  let midnightTimer = null;
  let latestSt = null;
  let latestSig = '';
  let opening = false;
  let autoOpenDone = false;

  const statusSig = (st) => [
    st.current_day, st.can_claim, st.broken, st.previous_day,
    st.claim_day, st.max_day, st.overflow_coins,
  ].join('|');

  const applyStatus = (st) => {
    if (!st) return null;
    cacheStatus(st);
    latestSt = st;
    const sig = statusSig(st);
    if (sig !== latestSig) {
      latestSig = sig;
      if (card.isConnected) buildCard(card, st);
    }
    maybeAutoOpen();
    return st;
  };

  const refresh = () => api.get('/streak/status')
    .then(applyStatus)
    .catch(() => null);

  const openStreak = async () => {
    if (opening || activeOverlay) return;
    haptic('medium');

    /* Open instantly with the state already painted on the card. Fetching
       /streak/status first made the sheet appear late and then rebuild,
       which produced the open -> vanish -> reopen flash. */
    if (latestSt) {
      openCalendar(latestSt, refresh, onClaim);
      refresh();
      return;
    }

    opening = true;
    try {
      const fresh = await api.get('/streak/status');
      if (!card.isConnected) return;
      if (fresh) {
        cacheStatus(fresh);
        latestSt = fresh;
        buildCard(card, fresh);
        openCalendar(fresh, refresh, onClaim);
      } else {
        toast('Could not load daily streak', 'error');
      }
    } catch (e) {
      if (card.isConnected) toast(e.message, 'error');
    } finally {
      opening = false;
    }
  };

  /* Arriving from Home with ?streak=1: wait until the card is mounted and
     the shared status is available, then let the route hand off. */
  function maybeAutoOpen() {
    if (!autoOpen || autoOpenDone || !card.isConnected) return;
    const st = latestSt || cachedStatus();
    if (!st) return;
    autoOpenDone = true;
    requestAnimationFrame(() => {
      if (!card.isConnected || activeOverlay) return;
      if (onAutoOpen) {
        try { onAutoOpen(); } catch (_) {}
      }
      haptic('light');
      openCalendar(st, refresh, onClaim);
    });
  }

  card.addEventListener('click', () => {
    if (navigateOnClick) {
      haptic('light');
      navigate('/spin?streak=1');
      return;
    }
    openStreak();
  });

  const refreshIfVisible = () => {
    if (document.visibilityState === 'visible') refresh();
  };

  const scheduleMidnightRefresh = () => {
    clearTimeout(midnightTimer);
    const now = Date.now();
    const istOffset = 5.5 * 60 * 60 * 1000;
    const ist = new Date(now + istOffset);
    const nextIstMidnight = Date.UTC(
      ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 1, 0, 0, 2,
    ) - istOffset;
    midnightTimer = setTimeout(() => {
      refresh();
      scheduleMidnightRefresh();
    }, Math.max(1000, nextIstMidnight - now));
  };

  onCleanup(() => {
    clearTimeout(midnightTimer);
    document.removeEventListener('visibilitychange', refreshIfVisible);
    window.removeEventListener('focus', refreshIfVisible);
    document.body.classList.remove('sk-lock');
    if (activeOverlay) {
      activeOverlay.remove();
      activeOverlay = null;
    }
  });

  /* Paint the shared snapshot immediately so the card never flashes empty
     when moving between Home and the Arcade. */
  const boot = cachedStatus();
  if (boot) {
    latestSt = boot;
    latestSig = statusSig(boot);
    buildCard(card, boot);
  }

  refresh();
  scheduleMidnightRefresh();
  document.addEventListener('visibilitychange', refreshIfVisible);
  window.addEventListener('focus', refreshIfVisible);
  requestAnimationFrame(maybeAutoOpen);
  return card;
}

function rewardFor(st, day) {
  if (!day) return { coins: 0, waifu: false, grand: false };
  if (day > st.max_day) {
    return { coins: st.overflow_coins || 0, waifu: false, grand: false };
  }
  return (st.days || [])[day - 1] || { coins: 0, waifu: false, grand: false };
}

function rewardText(info) {
  return `${fmt(info.coins || 0)} coins${info.waifu ? ' + character' : ''}`;
}

function unitFor(display) {
  return display === '1' ? 'day' : 'days';
}

function buildCard(card, st) {
  const maxDay = st.max_day || 30;
  const claimable = !!st.can_claim;
  const day = st.current_day || 0;
  const broken = !!st.broken;
  const previousDay = st.previous_day || 0;
  const claimDay = st.claim_day || 1;
  const display = day > maxDay ? '30+' : String(day);
  const info = rewardFor(st, claimable ? claimDay : day);
  const progress = Math.min(day, maxDay) / maxDay * 100;

  let title;
  let titleNumber = '';
  let sub;

  if (broken) {
    title = 'Streak reset';
    sub = previousDay > 0
      ? `Last streak: ${previousDay} days · start over`
      : 'Start again at Day 1';
  } else if (day === 0) {
    title = 'Daily check-in';
    sub = `Start with Day 1 · ${rewardText(info)}`;
  } else {
    titleNumber = display;
    title = `${display} day streak`;
    sub = claimable
      ? `Day ${claimDay} · ${rewardText(info)} ready`
      : 'Claimed today · next reward tomorrow';
  }

  card.className = 'sk-card' + (claimable ? ' ready' : '') + (broken ? ' reset' : '');
  card.setAttribute(
    'aria-label',
    claimable ? `Daily streak, claim day ${claimDay}` : `Daily streak, day ${display}`,
  );
  card.innerHTML = '';

  const titleNode = titleNumber
    ? el('div', { class: 'sk-card-title' },
        el('b', { text: titleNumber }),
        el('span', { text: ' day streak' }))
    : el('div', { class: 'sk-card-title', text: title });

  const action = claimable
    ? el('span', { class: 'sk-claim-pill' }, 'Claim')
    : el('span', { class: 'sk-card-done' }, svgIcon(P_CHECK), el('span', { text: 'Done' }));

  card.append(
    el('div', { class: 'sk-card-ic' }, svgIcon(P_FLAME)),
    el('div', { class: 'sk-card-body' },
      el('div', { class: 'sk-card-kicker', text: 'DAILY STREAK' }),
      titleNode,
      el('div', { class: 'sk-card-sub', text: sub }),
      el('div', { class: 'sk-card-progress', 'aria-hidden': 'true' },
        el('i', { style: `width:${progress.toFixed(2)}%` })),
    ),
    action,
  );
}

/* ============================================================
   DAILY REWARDS SHEET — 30-day calendar (dr-*)
   ============================================================ */

const MILESTONES = [7, 14, 21, 28];
let countdownTimer = null;

function istResetCountdown() {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const passed = ist.getUTCHours() * 3600 + ist.getUTCMinutes() * 60 + ist.getUTCSeconds();
  let rem = 86400 - passed;
  if (rem <= 0) rem = 86400;
  const h = Math.floor(rem / 3600);
  const m = Math.floor((rem % 3600) / 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function sheetState(st) {
  const maxDay = st.max_day || 30;
  const claimable = !!st.can_claim;
  const streak = Math.max(0, st.current_day || 0);
  const claimDay = Math.max(1, st.claim_day || 1);
  const broken = !!st.broken;
  const previousDay = st.previous_day || 0;
  const doneCount = Math.min(
    claimable ? Math.max(0, claimDay - 1) : streak,
    maxDay,
  );
  const todayDay = claimable
    ? Math.min(claimDay, maxDay)
    : Math.min(streak, maxDay);
  const claimedToday = !claimable && streak > 0;
  return {
    maxDay, claimable, streak, claimDay, broken, previousDay,
    doneCount, todayDay, claimedToday,
  };
}

/* ---------- Bespoke art from the reference design ---------- */

function artSpan(html) {
  const s = el('span', {
    class: 'dr-art',
    style: 'display:inline-flex;flex-shrink:0;line-height:0',
  });
  s.innerHTML = html;
  return s;
}

function fannedCards(compact) {
  const w = compact ? 44 : 62;
  const h = compact ? 38 : 48;
  return `<svg class="dr-banner-art" width="${w}" height="${h}" viewBox="0 0 64 52" fill="none" aria-hidden="true">`
    + '<g transform="rotate(-12 22 30)">'
    + '<rect x="7" y="8" width="23" height="34" rx="4.5" fill="#2A1520" stroke="rgba(251,113,133,0.36)" stroke-width="1.15"/>'
    + '</g>'
    + '<g transform="rotate(11 42 30)">'
    + '<rect x="33" y="8" width="23" height="34" rx="4.5" fill="#23121A" stroke="rgba(251,113,133,0.32)" stroke-width="1.15"/>'
    + '</g>'
    + '<rect x="19.5" y="5" width="25" height="36" rx="5" fill="url(#drCardCenter)" stroke="#FB7185" stroke-width="1.35"/>'
    + '<rect x="22.8" y="8.2" width="18.4" height="29.6" rx="3" stroke="rgba(255,228,230,0.2)" stroke-width="0.9"/>'
    + '<path d="M32 15.5L35.8 23L32 30.5L28.2 23L32 15.5Z" fill="#FDA4AF"/>'
    + '<circle cx="32" cy="23" r="1.8" fill="#FFF1F2"/>'
    + '</svg>';
}

function crownArt(size) {
  return `<svg class="dr-banner-art" width="${size}" height="${size}" viewBox="0 0 36 36" fill="none" aria-hidden="true">`
    + '<path d="M6 25L4 12L12.5 17.5L18 9L23.5 17.5L32 12L30 25H6Z" fill="url(#drCrownGold)" stroke="#FFF0B8" stroke-width="1.25" stroke-linejoin="round"/>'
    + '<rect x="6" y="26.5" width="24" height="3.2" rx="1.6" fill="#C47E14"/>'
    + '<path d="M18 16.5L20.3 20L18 23.5L15.7 20L18 16.5Z" fill="#FFF7D6"/>'
    + '</svg>';
}

function artDefs() {
  const holder = el('span', {
    style: 'position:absolute;width:0;height:0;overflow:hidden',
  });
  holder.innerHTML = '<svg width="0" height="0" aria-hidden="true"><defs>'
    + '<linearGradient id="drCardCenter" x1="0%" y1="0%" x2="100%" y2="100%">'
    + '<stop offset="0%" stop-color="#471828"/>'
    + '<stop offset="58%" stop-color="#29111A"/>'
    + '<stop offset="100%" stop-color="#170B10"/>'
    + '</linearGradient>'
    + '<linearGradient id="drCrownGold" x1="10%" y1="0%" x2="90%" y2="100%">'
    + '<stop offset="0%" stop-color="#FFE694"/>'
    + '<stop offset="52%" stop-color="#F2B134"/>'
    + '<stop offset="100%" stop-color="#B97510"/>'
    + '</linearGradient>'
    + '</defs></svg>';
  return holder;
}

/* ---------- Sheet ---------- */

function openCalendar(st, refresh, onClaim) {
  if (activeOverlay) return;

  document.querySelectorAll('.sk-overlay, .dr-overlay').forEach((n) => n.remove());
  clearInterval(countdownTimer);

  let S = sheetState(st);
  let mode = 'weekly';
  let week = Math.min(4, Math.max(1, Math.ceil((S.todayDay || 1) / 7)));
  let claiming = false;

  const toastText = el('span', { class: 'dr-toast-text' });
  const toastEl = el('div', {
    class: 'dr-toast', role: 'status', 'aria-live': 'polite',
  }, toastText);
  let toastTimer = null;
  const showToast = (msg) => {
    toastText.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1900);
  };

  /* Header */
  const streakNum = el('span', { class: 'dr-streak-num', text: String(S.streak) });
  const resetPill = el('span', {
    class: 'dr-reset-pill', text: `Resets ${istResetCountdown()}`,
  });
  const dayProgressText = el('span');
  const nextCharText = el('span');

  const paintNextChar = () => {
    const today = S.todayDay || 1;
    const streak = S.streak || 0;
    const next = MILESTONES.find((d) => d > streak);
    nextCharText.replaceChildren();
    if (next) {
      const diff = Math.max(1, next - streak);
      nextCharText.append(
        el('strong', { text: `${diff} ${diff === 1 ? 'day' : 'days'}` }),
        document.createTextNode(' to next character'),
      );
    } else if (S.claimable && today >= S.maxDay) {
      nextCharText.append(
        el('strong', { text: 'Grand Reward' }),
        document.createTextNode(' ready'),
      );
    } else if (streak < S.maxDay) {
      const rem = S.maxDay - streak;
      nextCharText.append(
        el('strong', { text: `${rem} ${rem === 1 ? 'day' : 'days'}` }),
        document.createTextNode(' to Grand Reward'),
      );
    } else {
      nextCharText.append(
        el('strong', { text: 'All milestones' }),
        document.createTextNode(' completed'),
      );
    }
  };

  const progressFill = el('div', { class: 'dr-progress-fill' });
  const progressTrack = el('div', {
    class: 'dr-progress-track', 'aria-hidden': 'true',
  },
    progressFill,
    ...[23.33, 46.66, 70, 93.33].map((left) => el('span', {
      class: 'dr-notch', style: `left:${left}%`,
    })));

  const btnWeekly = el('button', {
    type: 'button', class: 'dr-view-btn active',
    role: 'tab', 'aria-selected': 'true', text: 'Weekly',
  });
  const btnAll = el('button', {
    type: 'button', class: 'dr-view-btn',
    role: 'tab', 'aria-selected': 'false', text: 'All 30',
  });
  const closeBtn = el('button', {
    type: 'button', class: 'dr-close-btn',
    'aria-label': 'Close Daily Rewards',
  }, svgIcon(P_X));

  const header = el('header', { class: 'dr-header' },
    el('div', { class: 'dr-handle', 'aria-hidden': 'true' }),
    el('div', { class: 'dr-header-bar' },
      el('h1', { id: 'drTitle', class: 'dr-title', text: 'Daily Rewards' }),
      el('div', { class: 'dr-header-actions' },
        el('div', {
          class: 'dr-view-toggle', role: 'tablist',
          'aria-label': 'Calendar view',
        }, btnWeekly, btnAll),
        closeBtn)),
    el('div', { class: 'dr-streak-row' },
      el('div', { class: 'dr-streak-main' },
        streakNum,
        el('span', { class: 'dr-streak-unit', text: 'day streak' })),
      resetPill),
    el('div', { class: 'dr-sub-meta' }, dayProgressText, nextCharText),
    progressTrack,
  );

  /* Week switcher */
  const weekRange = (w) => (w === 4 ? [22, 30] : [(w - 1) * 7 + 1, w * 7]);
  const weekTabs = el('nav', {
    class: 'dr-week-tabs', 'aria-label': 'Reward weeks',
  });
  const weekButtons = [];
  for (let w = 1; w <= 4; w++) {
    const [a, b] = weekRange(w);
    const btn = el('button', {
      type: 'button', class: 'dr-week-tab', 'data-week': String(w),
    },
      `Week ${w}`,
      el('span', { text: `Days ${a}–${b}` }));
    btn.addEventListener('click', () => {
      if (week === w) return;
      haptic('light');
      week = w;
      paintWeekTabs();
      renderBody();
      body.scrollTop = 0;
    });
    weekButtons.push(btn);
    weekTabs.append(btn);
  }

  /* Body + footer */
  const body = el('div', { class: 'dr-body' });
  const content = el('div', { class: 'dr-content' });
  body.append(toastEl, content);

  const footer = el('footer', { class: 'dr-footer' });

  const statusOf = (d) => {
    if (d <= S.doneCount) return 'claimed';
    if (S.claimable && S.claimDay <= S.maxDay && d === S.todayDay) return 'today';
    return 'upcoming';
  };

  function tapDay(d, status, originEl) {
    if (status === 'today') {
      claim(originEl);
      return;
    }
    haptic('light');
    showToast(status === 'claimed'
      ? `Day ${d} already collected`
      : `Unlocks on Day ${d}`);
  }

  function slot(d) {
    const info = rewardFor(st, d);
    const status = statusOf(d);
    const label = status === 'today' ? 'TODAY' : `Day ${d}`;
    const btn = el('button', {
      type: 'button',
      class: `dr-slot ${status}`,
      'data-day': String(d),
      'data-status': status,
      'aria-label': `Day ${d}${status === 'claimed' ? ', claimed' : status === 'today' ? ', today' : ''}`,
    },
      status === 'claimed'
        ? el('span', { class: 'dr-check-badge' }, svgIcon(P_CHECK))
        : null,
      el('span', { class: 'dr-slot-day', text: label }),
      coin(24),
      el('span', { class: 'dr-slot-val', text: fmt(info.coins || 0) }));
    btn.addEventListener('click', () => tapDay(d, status, btn));
    return btn;
  }

  function charBanner(d) {
    const info = rewardFor(st, d);
    const status = statusOf(d);
    const btn = el('button', {
      type: 'button',
      class: `dr-char-banner ${status}`,
      'data-day': String(d),
      'data-status': status,
      'aria-label': `Day ${d} character milestone${status === 'claimed' ? ', claimed' : ''}`,
    },
      status === 'claimed'
        ? el('span', { class: 'dr-check-badge' }, svgIcon(P_CHECK))
        : null,
      el('div', { class: 'dr-banner-content' },
        el('div', { class: 'dr-char-tag', text: `Day ${d} Milestone` }),
        el('div', { class: 'dr-char-title', text: 'Mystery Character' }),
        el('div', { class: 'dr-char-sub' },
          coin(15),
          el('span', { text: `+${fmt(info.coins || 0)} coins bonus` }))),
      artSpan(fannedCards(false)));
    btn.addEventListener('click', () => tapDay(d, status, btn));
    return btn;
  }

  function grandCard() {
    const info = rewardFor(st, 30);
    const status = statusOf(30);
    const btn = el('button', {
      type: 'button',
      class: `dr-grand-card ${status}`,
      'data-day': '30',
      'data-status': status,
      'aria-label': 'Day 30 grand reward',
    },
      el('div', { class: 'dr-banner-content' },
        el('div', { class: 'dr-grand-tag', text: 'Day 30 Finale' }),
        el('div', { class: 'dr-grand-title', text: 'Grand Reward' }),
        el('div', { class: 'dr-grand-val' },
          coin(15),
          el('span', { text: `${fmt(info.coins || 0)} coins` }))),
      artSpan(crownArt(36)));
    btn.addEventListener('click', () => tapDay(30, status, btn));
    return btn;
  }

  function wideCell(d, status, info, span) {
    const grand = span === 3;
    const btn = el('button', {
      type: 'button',
      class: `dr-slot dr-span-${span} ${status}`,
      'data-day': String(d),
      'data-status': status,
      'aria-label': `Day ${d}${grand ? ' grand reward' : ' character milestone'}${status === 'claimed' ? ', claimed' : ''}`,
    },
      status === 'claimed'
        ? el('span', { class: 'dr-check-badge' }, svgIcon(P_CHECK))
        : null,
      el('div', { class: 'dr-wide-left' },
        el('span', {
          class: 'dr-wide-tag',
          style: grand ? 'color:#FCD377' : 'color:#FB7185',
          text: grand ? 'Day 30 Finale' : `Day ${d}`,
        }),
        el('span', {
          class: 'dr-wide-title',
          text: grand ? 'Grand Reward' : 'Mystery Character',
        }),
        el('span', { class: 'dr-wide-val' },
          coin(grand ? 14 : 13),
          el('span', {
            text: grand
              ? `${fmt(info.coins || 0)} coins`
              : `+${fmt(info.coins || 0)}`,
          }))),
      artSpan(grand ? crownArt(34) : fannedCards(true)));
    btn.addEventListener('click', () => tapDay(d, status, btn));
    return btn;
  }

  function buildWeekly() {
    const [from] = weekRange(week);
    const grid = el('div', { class: 'dr-week-grid' });
    for (let i = 0; i < 6; i++) grid.append(slot(from + i));
    const view = el('div', { class: 'dr-week-view' },
      grid,
      charBanner(from + 6));
    if (week === 4) {
      view.append(el('div', { class: 'dr-finale-row' },
        slot(29),
        grandCard()));
    }
    return view;
  }

  function buildAll() {
    const grid = el('div', { class: 'dr-all-grid' });
    for (let d = 1; d <= S.maxDay; d++) {
      const info = rewardFor(st, d);
      const status = statusOf(d);
      if (info.grand) grid.append(wideCell(d, status, info, 3));
      else if (info.waifu) grid.append(wideCell(d, status, info, 2));
      else grid.append(slot(d));
    }
    return grid;
  }

  function paintWeekTabs() {
    weekButtons.forEach((btn, i) => {
      btn.classList.toggle('active', i + 1 === week);
    });
  }

  function renderHeader(animate) {
    streakNum.textContent = String(S.streak);
    if (animate) {
      streakNum.classList.remove('tick');
      void streakNum.offsetWidth;
      streakNum.classList.add('tick');
    }
    resetPill.textContent = `Resets ${istResetCountdown()}`;
    dayProgressText.textContent = `Day ${Math.min(S.todayDay || S.claimDay, S.maxDay)} of ${S.maxDay}`;
    paintNextChar();
    progressFill.style.width = `${Math.min(100, (S.streak / S.maxDay) * 100).toFixed(2)}%`;
  }

  function renderBody() {
    const weekly = mode === 'weekly';
    btnWeekly.classList.toggle('active', weekly);
    btnWeekly.setAttribute('aria-selected', String(weekly));
    btnAll.classList.toggle('active', !weekly);
    btnAll.setAttribute('aria-selected', String(!weekly));
    weekTabs.style.display = weekly ? 'grid' : 'none';
    paintWeekTabs();
    content.replaceChildren(weekly ? buildWeekly() : buildAll());
  }

  function renderFooter() {
    footer.replaceChildren();
    if (S.claimable) {
      const info = rewardFor(st, S.claimDay);
      const btn = el('button', {
        type: 'button', class: 'dr-claim-btn',
      },
        coin(18),
        el('span', { text: `Claim ${fmt(info.coins || 0)} Coins` }));
      btn.addEventListener('click', () => claim(btn));
      footer.append(btn);
      return;
    }
    footer.append(el('div', { class: 'dr-claimed-bar' },
      el('span', { class: 'dr-claimed-check' }, svgIcon(P_CHECK)),
      el('span', {
        class: 'dr-claimed-text',
        text: `Day ${S.todayDay} claimed · Next reward in ${istResetCountdown()}`,
      })));
  }

  async function claim(originEl) {
    if (!S.claimable || claiming) return;
    claiming = true;
    haptic('medium');

    try {
      const r = await api.post('/streak/claim', {}, { timeout: 15000 });
      haptic('success');
      if (store.me) {
        store.me = { ...store.me, coins: r.balance, streak_count: r.day };
        store.emit();
      }
      store.refreshMe();
      if (onClaim) {
        try { onClaim(r); } catch (_) {}
      }

      launchCoinArc(originEl);
      const claimedDay = r.day || S.claimDay;

      setTimeout(() => {
        S = {
          ...S,
          claimable: false,
          streak: claimedDay,
          claimDay: claimedDay,
          todayDay: Math.min(claimedDay, S.maxDay),
          doneCount: Math.min(claimedDay, S.maxDay),
          claimedToday: true,
        };
        renderHeader(true);
        renderBody();
        renderFooter();
        if (r.waifu && r.waifu.name) {
          showToast(`${r.waifu.name} added to your collection`);
        }
        claiming = false;
        if (refresh) refresh();
      }, 160);
    } catch (e) {
      claiming = false;
      toast(e.message || 'Could not claim daily reward', 'error');
      if (e.status === 409) closeOverlay(overlay, refresh);
    }
  }

  btnWeekly.addEventListener('click', () => {
    if (mode === 'weekly') return;
    haptic('light');
    mode = 'weekly';
    renderBody();
    body.scrollTop = 0;
  });
  btnAll.addEventListener('click', () => {
    if (mode === 'all30') return;
    haptic('light');
    mode = 'all30';
    renderBody();
    body.scrollTop = 0;
  });

  const sheet = el('section', {
    class: 'dr-sheet',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'drTitle',
  }, artDefs(), header, weekTabs, body, footer);

  const overlay = el('div', { class: 'dr-overlay' }, sheet);
  document.body.append(overlay);
  document.body.classList.add('sk-lock');
  activeOverlay = overlay;

  renderHeader(false);
  renderBody();
  renderFooter();

  countdownTimer = setInterval(() => {
    resetPill.textContent = `Resets ${istResetCountdown()}`;
    const claimedText = footer.querySelector('.dr-claimed-text');
    if (claimedText) {
      claimedText.textContent = `Day ${S.todayDay} claimed · Next reward in ${istResetCountdown()}`;
    }
  }, 1000);

  const openedAt = performance.now();
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay && performance.now() - openedAt > 320) {
      closeOverlay(overlay, refresh);
    }
  });
  closeBtn.addEventListener('click', () => closeOverlay(overlay, refresh));
  attachSheetDrag(overlay, sheet, refresh);

  void overlay.offsetWidth;
  overlay.classList.add('show');
}

/* Coins arc up from the claim control, then drop into the wallet pill. */
function launchCoinArc(originEl) {
  const target = document.querySelector('.wallet-pill');
  const origin = originEl || document.querySelector('.dr-claim-btn');
  if (!origin || !target) return;

  const oRect = origin.getBoundingClientRect();
  const tRect = target.getBoundingClientRect();
  const sx = oRect.left + oRect.width / 2;
  const sy = oRect.top + oRect.height * 0.48;
  const ex = tRect.left + 18;
  const ey = tRect.top + tRect.height / 2;
  const reduce = window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  for (let i = 0; i < 8 && !reduce; i++) {
    const c = coin(18);
    c.classList.add('dr-fly-coin');
    c.style.left = `${sx - 9}px`;
    c.style.top = `${sy - 9}px`;
    c.style.opacity = '0';
    document.body.append(c);

    const cx = sx + (Math.random() - 0.5) * 110;
    const cy = sy - 36 - Math.random() * 52;
    const delay = i * 42;
    const dur = 540 + Math.random() * 140;
    const startAt = performance.now() + delay;

    (function run(el, t0, ms, ctrlX, ctrlY) {
      function tick(now) {
        const elapsed = now - t0;
        if (elapsed < 0) { requestAnimationFrame(tick); return; }
        const t = Math.min(1, elapsed / ms);
        const inv = 1 - t;
        const x = inv * inv * sx + 2 * inv * t * ctrlX + t * t * ex;
        const y = inv * inv * sy + 2 * inv * t * ctrlY + t * t * ey;
        const sc = t < 0.25 ? 0.72 + t * 1.25 : 1.03 - t * 0.45;
        const alpha = t > 0.82 ? (1 - t) / 0.18 : 1;
        el.style.transform = `translate3d(${(x - sx).toFixed(1)}px, ${(y - sy).toFixed(1)}px, 0) scale(${sc.toFixed(2)})`;
        el.style.opacity = String(alpha);
        if (t < 1) requestAnimationFrame(tick);
        else el.remove();
      }
      requestAnimationFrame(tick);
    })(c, startAt, dur, cx, cy);
  }

  if (!reduce) {
    setTimeout(() => {
      const pill = document.querySelector('.wallet-pill');
      if (!pill) return;
      pill.classList.remove('pulse');
      void pill.offsetWidth;
      pill.classList.add('pulse');
      setTimeout(() => pill.classList.remove('pulse'), 520);
    }, 620);
  }
}

/* Swipe down to dismiss. The drag starts anywhere on the sheet while its
   content is at the top; the header and grid can always pull it down. */
function attachSheetDrag(overlay, sheet, refresh) {
  let drag = null;
  const body = sheet.querySelector('.dr-body');

  const ignored = (target) => target && target.closest
    && target.closest('button, a, input, textarea, select, label');

  sheet.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || overlay.classList.contains('closing')) return;
    if (ignored(e.target)) return;
    if (body && body.contains(e.target) && body.scrollTop > 0) return;
    const t = e.touches[0];
    drag = {
      x: t.clientX, y: t.clientY,
      lastY: t.clientY, lastT: performance.now(),
      active: false, dy: 0, vy: 0,
    };
  }, { passive: true });

  sheet.addEventListener('touchmove', (e) => {
    if (!drag || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dy = t.clientY - drag.y;
    const dx = t.clientX - drag.x;
    if (!drag.active) {
      if (Math.abs(dy) < 7) return;
      if (dy < 0 || Math.abs(dx) > Math.abs(dy)) { drag = null; return; }
      drag.active = true;
      sheet.classList.add('dragging');
    }
    const now = performance.now();
    drag.vy = (t.clientY - drag.lastY) / Math.max(1, now - drag.lastT);
    drag.lastY = t.clientY;
    drag.lastT = now;
    drag.dy = dy;
    const eased = dy <= 140 ? dy : 140 + (dy - 140) * .55;
    sheet.style.transform = `translate3d(0, ${eased}px, 0)`;
    if (e.cancelable) e.preventDefault();
  }, { passive: false });

  const finish = (e) => {
    if (!drag) return;
    const { active, dy, vy } = drag;
    drag = null;
    if (!active) return;
    sheet.classList.remove('dragging');
    const cancelled = e.type === 'touchcancel';
    if (!cancelled && (dy > 96 || (vy > .55 && dy > 24))) {
      sheet.style.transition = 'transform .22s cubic-bezier(.4, 0, .7, .2)';
      sheet.style.transform = 'translate3d(0, 100%, 0)';
      closeOverlay(overlay, refresh);
      return;
    }
    sheet.style.transition = 'transform .26s cubic-bezier(.22, 1, .36, 1)';
    sheet.style.transform = 'translate3d(0, 0, 0)';
    setTimeout(() => {
      if (!overlay.isConnected) return;
      sheet.style.transition = '';
      sheet.style.transform = '';
    }, 270);
  };
  sheet.addEventListener('touchend', finish);
  sheet.addEventListener('touchcancel', finish);
}

function closeOverlay(overlay, refresh) {
  if (!overlay) return;
  clearInterval(countdownTimer);
  countdownTimer = null;
  if (activeOverlay === overlay) activeOverlay = null;
  document.body.classList.remove('sk-lock');
  overlay.classList.remove('show');
  overlay.classList.add('closing');
  setTimeout(() => overlay.remove(), 320);
  if (refresh) refresh();
}
