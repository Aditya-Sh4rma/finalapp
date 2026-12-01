import { api } from '../js/api.js?v=20261126ah';
import { store } from '../js/store.js?v=20261126ah';
import { el, fmt, toast, artImg, rarityBadge } from '../js/ui.js?v=20261126ah';
import { onCleanup, navigate } from '../js/router.js?v=20261126ah';
import { haptic } from '../js/tg.js?v=20261126ah';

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

function openCalendar(st, refresh, onClaim) {
  if (activeOverlay) return;

  /* A sheet that is still fading out (280ms) must not sit behind the new
     one: that cross-fade made a quick close->open look like a flash. */
  document.querySelectorAll('.sk-overlay').forEach((n) => n.remove());

  const maxDay = st.max_day || 30;
  const claimable = !!st.can_claim;
  const day = st.current_day || 0;
  const broken = !!st.broken;
  const previousDay = st.previous_day || 0;
  const claimDay = st.claim_day || 1;
  const display = day > maxDay ? '30+' : String(day);
  const doneCount = claimable ? claimDay - 1 : Math.min(day, maxDay);
  const todayCellDay = day > maxDay ? 0 : (claimable ? claimDay : (day > 0 ? day : 0));
  const claimInfo = rewardFor(st, claimDay);
  const todayInfo = claimable ? claimInfo : rewardFor(st, day || claimDay);
  const todayDay = claimable ? claimDay : (day || claimDay);
  const progress = Math.min(day, maxDay) / maxDay * 100;
  const status = broken ? 'reset' : day === 0 ? 'new' : claimable ? 'ready' : 'claimed';
  const statusText = { ready: 'Ready', reset: 'Reset', new: 'Start', claimed: 'Claimed' }[status];

  let summarySub;
  if (broken) {
    summarySub = previousDay > 0
      ? `Last streak was ${previousDay} days`
      : 'Claim Day 1 to start again';
  } else if (day === 0) {
    summarySub = 'Claim Day 1 to begin your streak';
  } else if (claimable) {
    summarySub = `Next: Day ${claimDay} · ${rewardText(claimInfo)}`;
  } else {
    summarySub = 'Today is already claimed';
  }

  const progressLeft = day > maxDay
    ? '30-day milestone complete'
    : broken ? 'Restarting at Day 1'
      : day === 0 ? 'Not started yet'
        : `Day ${display} of ${maxDay}`;
  const progressRight = claimable
    ? (broken ? 'Day 1 reward ready' : `Day ${claimDay} next`)
    : 'Next reward tomorrow';

  const summary = el('section', { class: `sk-summary ${status}` },
    el('div', { class: 'sk-summary-top' },
      el('div', { class: 'sk-summary-icon' }, svgIcon(P_FLAME)),
      el('div', { class: 'sk-summary-copy' },
        el('span', { class: 'sk-summary-kicker', text: 'CURRENT STREAK' }),
        el('div', { class: 'sk-summary-value' },
          el('strong', { text: display }),
          el('span', { text: unitFor(display) })),
        el('div', { class: 'sk-summary-sub', text: summarySub }),
      ),
      el('span', { class: `sk-status ${status}`, text: statusText }),
    ),
    el('div', { class: 'sk-progress', 'aria-hidden': 'true' },
      el('i', { style: `width:${progress.toFixed(2)}%` })),
    el('div', { class: 'sk-progress-foot' },
      el('span', { text: progressLeft }),
      el('span', { text: progressRight }),
    ),
  );

  const todayIcon = todayInfo.grand ? P_CROWN : todayInfo.waifu ? P_CARD : P_COIN;
  const today = el('section', { class: 'sk-today' },
    el('div', { class: 'sk-today-icon' + (todayInfo.waifu && !todayInfo.grand ? ' character' : '') },
      svgIcon(todayIcon)),
    el('div', { class: 'sk-today-copy' },
      el('span', { class: 'sk-today-kicker', text: "TODAY'S REWARD" }),
      el('span', { class: 'sk-today-title', text: `Day ${todayDay} · ${rewardText(todayInfo)}` })),
    el('span', { class: `sk-status ${claimable ? 'ready' : 'claimed'}`,
      text: claimable ? 'Ready' : 'Claimed' }),
  );

  const grid = el('div', { class: 'sk-grid' });
  for (let d = 1; d <= maxDay; d++) {
    grid.append(dayCell(d, rewardFor(st, d), d <= doneCount, d === todayCellDay));
  }

  const calendarHead = el('div', { class: 'sk-section-head' },
    el('h3', {}, svgIcon(P_CALENDAR), 'Reward calendar'),
    el('span', { text: `${maxDay} days` }),
  );

  const legendItems = [
    el('span', { class: 'sk-legend-item' }, el('i', { class: 'sk-dot done' }), 'Claimed'),
  ];
  if (todayCellDay > 0) {
    legendItems.push(el('span', { class: 'sk-legend-item' },
      el('i', { class: 'sk-dot today' }), 'Today'));
  }
  legendItems.push(el('span', { class: 'sk-legend-item' },
    el('i', { class: 'sk-dot character' }), 'Character day'));
  const legend = el('div', { class: 'sk-legend' }, legendItems);

  const cta = el('button', {
    class: 'sk-cta' + (claimable ? '' : ' done'),
    disabled: claimable ? null : '',
    onclick: () => doClaim(sheet, st, refresh, onClaim),
  });
  paintCta(cta, claimable, claimInfo);

  const head = el('div', { class: 'sk-sheet-head' },
    el('div', { class: 'sk-sheet-heading' },
      el('span', { class: 'sk-head-kicker', text: 'DAILY CHECK-IN' }),
      el('h2', { class: 'sk-head-title', text: '30-day rewards' })),
    el('button', {
      class: 'sk-close', 'aria-label': 'Close',
      onclick: () => closeOverlay(overlay, refresh),
    }, svgIcon(P_X)),
  );

  const body = el('div', { class: 'sk-sheet-body' },
    summary,
    today,
    calendarHead,
    grid,
    legend,
  );

  const footNote = claimable
    ? 'Resets at midnight IST · Missed days restart at Day 1'
    : 'Resets at midnight IST · Come back tomorrow for the next reward';

  const foot = el('div', { class: 'sk-sheet-foot' },
    el('span', { class: 'sk-foot-note', text: footNote }),
    cta,
  );

  const sheet = el('div', {
    class: 'sk-sheet',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Daily rewards',
  }, head, body, foot);

  const overlay = el('div', { class: 'sk-overlay' }, sheet);
  document.body.append(overlay);
  document.body.classList.add('sk-lock');
  activeOverlay = overlay;
  const openedAt = performance.now();
  overlay.addEventListener('click', (e) => {
    /* Ignore the tail of the opening double-tap: a second tap can land on
       the fresh backdrop and dismiss the sheet before it is even readable. */
    if (e.target === overlay && performance.now() - openedAt > 320) {
      closeOverlay(overlay, refresh);
    }
  });
  attachSheetDrag(overlay, sheet, refresh);
  /* Force one style flush so the transition starts in this frame instead
     of waiting for two extra animation frames. */
  void overlay.offsetWidth;
  overlay.classList.add('show');
}

/* Swipe down to dismiss. The drag starts anywhere on the sheet while its
   content is at the top; the header and grid can always pull it down. */
function attachSheetDrag(overlay, sheet, refresh) {
  let drag = null;
  const body = sheet.querySelector('.sk-sheet-body');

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

function dayCell(d, info, done, today) {
  const cell = el('div', {
    class: 'sk-cell'
      + (done ? ' done' : '')
      + (today ? ' today' : '')
      + (info.character || info.waifu ? ' character' : '')
      + (info.grand ? ' grand' : ''),
  });

  const mark = done
    ? P_CHECK
    : info.grand ? P_CROWN
      : info.waifu ? P_CARD
        : P_COIN;

  const amount = el('span', { class: 'sk-cell-amt', text: fmt(info.coins || 0) });
  if (info.waifu && done) amount.append(svgIcon(P_CARD, 'sk-cell-bonus'));

  cell.append(
    el('div', { class: 'sk-cell-top' },
      el('span', { class: 'sk-cell-day', text: String(d) }),
      svgIcon(mark, 'sk-cell-ic')),
    amount,
  );
  return cell;
}

function paintCta(cta, claimable, claimInfo) {
  cta.innerHTML = '';
  if (!claimable) {
    cta.append(svgIcon(P_CHECK), 'Claimed today — come back tomorrow');
    return;
  }
  cta.append(
    el('span', { class: 'sk-cta-coin' }),
    el('span', { text: `Claim ${fmt(claimInfo.coins || 0)} coins` }),
  );
  if (claimInfo.waifu) {
    cta.append(svgIcon(claimInfo.grand ? P_CROWN : P_CARD, 'sk-cta-bonus'));
  }
}

async function doClaim(host, st, refresh, onClaim) {
  const cta = host.querySelector('.sk-sheet-foot .sk-cta:not(.busy)');
  if (!cta || cta.classList.contains('busy')) return;
  cta.classList.add('busy');
  cta.innerHTML = '';
  cta.append(el('span', { class: 'sk-cta-dot' }), 'Claiming...');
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
    showReward(host, r, refresh);
  } catch (e) {
    toast(e.message, 'error');
    if (e.status === 409) {
      closeOverlay(activeOverlay, refresh);
      return;
    }
    const claimDay = st.claim_day || 1;
    cta.classList.remove('busy');
    paintCta(cta, !!st.can_claim, rewardFor(st, claimDay));
  }
}

function showReward(host, r, refresh) {
  host.classList.add('reward');
  host.innerHTML = '';

  const amountEl = el('span', { class: 'sk-r-amount', text: '+0' });
  const reward = el('div', { class: 'sk-reward' },
    el('div', { class: 'sk-reward-check' }, svgIcon(P_CHECK)),
    el('span', { class: 'sk-reward-kicker', text: `DAY ${r.day} REWARD` }),
    el('h2', { class: 'sk-reward-title', text: 'Reward claimed' }),
    el('div', { class: 'sk-r-coins' },
      el('span', { class: 'sk-coin-lg' }),
      amountEl),
    el('p', { class: 'sk-reward-note', text: `${fmt(r.reward.coins)} coins added to your balance.` }),
  );

  countUp(amountEl, r.reward.coins, 700, '+');

  if (r.waifu) reward.append(charBlock(r.waifu));

  reward.append(
    el('p', { class: 'sk-reward-next', text: 'Next reward unlocks tomorrow' }),
    el('button', {
      class: 'sk-cta',
      onclick: () => closeOverlay(activeOverlay, refresh),
    }, svgIcon(P_CHECK), 'Continue'),
  );

  host.append(reward);
}

function charBlock(w) {
  const art = artImg(w, 'sk-r-img');
  if (art.tagName === 'IMG') art.loading = 'eager';
  return el('div', { class: 'sk-r-waifu' },
    el('div', { class: 'sk-r-frame', style: `--rc:${w.rarity_color}` },
      w.is_new_character ? el('span', { class: 'sk-r-new' }, 'NEW') : null,
      art),
    el('div', { class: 'sk-r-winfo' },
      el('span', { class: 'sk-r-wkicker', text: 'CHARACTER ADDED' }),
      el('div', { class: 'sk-r-wname', text: w.name || '' }),
      el('div', { class: 'sk-r-wbadge' },
        rarityBadge(w.rarity_name, w.rarity_emoji, w.rarity_color))),
  );
}

function countUp(node, target, dur, prefix = '') {
  const start = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - start) / dur);
    node.textContent = prefix + fmt(Math.round(target * p));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function closeOverlay(overlay, refresh) {
  if (!overlay) return;
  if (activeOverlay === overlay) activeOverlay = null;
  document.body.classList.remove('sk-lock');
  overlay.classList.remove('show');
  overlay.classList.add('closing');
  setTimeout(() => overlay.remove(), 260);
  if (refresh) refresh();
}
