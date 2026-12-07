import { coin } from '../coin.js?v=20261207b';
import { api } from '../api.js?v=20261207b';
import { store } from '../store.js?v=20261207b';
import { navigate, onCleanup } from '../router.js?v=20261207b';
import { el, icon, fmt, toast, rarityBadge, rarityGem, openSheet, artImg } from '../ui.js?v=20261207b';
import { haptic, openInvoice } from '../tg.js?v=20261207b';
import { telegramStarIcon } from '../telegramStar.js?v=20261207b';
import { adsConfigured, showRewardedAd } from '../adsgram.js?v=20261207b';
import { openStreakSheet } from '../../streak/card.js?v=20261207b';
import {
  WHEEL_SVG, STACKER_SVG, MINES_SVG, MAZE_SVG, COIN_SVG,
} from '../arcadeArt.js?v=20261207b';

let spinning = false;
let rotation = 0;

const SEGMENTS = [
  { outcome: 'common',    color: '#5B8DEF', top: 'COMMON',    bg: '#3157D6', fg: '#C3D7FF' },
  { outcome: 'coins_50',  coin: true, top: '+50',  bottom: 'COINS', bg: '#109B6E', fg: '#9CFFD8' },
  { outcome: 'rare',      color: '#FF9E45', top: 'RARE',      bg: '#B02E85', fg: '#FFC0E2' },
  { outcome: 'coins_100', coin: true, top: '+100', bottom: 'COINS', bg: '#1E86D6', fg: '#A5EBFF' },
  { outcome: 'legendary', color: '#FFD166', top: 'LEGENDARY', bg: '#C08A1A', fg: '#FFF0B8' },
  { outcome: 'mythic',    color: '#5EE7F7', top: 'MYTHIC',    bg: '#5A2BD8', fg: '#DFC2FF' },
  { outcome: 'coins_200', coin: true, top: '+200', bottom: 'COINS', bg: '#0FA476', fg: '#A6FFE4' },
  { outcome: 'astral',    color: '#B18CFF', top: 'ASTRAL',    bg: '#6C2FD1', fg: '#EAC8FF' },
  { outcome: 'seraphic',  color: '#FF9ECF', top: 'SERAPHIC',  bg: '#C21D52', fg: '#FFC0D2' },
];
const SEG = 360 / SEGMENTS.length;
const SEG_IDX = Object.fromEntries(SEGMENTS.map((s, i) => [s.outcome, i]));

function loadingState(label) {
  return el('div', { class: 'jp-loading-state', role: 'status', 'aria-live': 'polite' },
    el('span', { class: 'spinner', 'aria-hidden': 'true' }),
    el('span', { class: 'jp-loading-label', text: label }));
}

/* Full-page curtain for the Arcade lobby. The page is built underneath it and
   only revealed once streak, spin and all game configs have answered. */
function arcadeLoader() {
  return el('div', { class: 'arcade-page-loader', role: 'status', 'aria-live': 'polite' },
    el('span', { class: 'spinner', 'aria-hidden': 'true' }),
    el('span', { class: 'arcade-page-loader-label', text: 'Loading arcade…' }));
}

/* Home sends players here with ?streak=1. Consume it once so refreshes and
   back-navigation don't reopen the sheet unexpectedly. */
function consumeStreakQuery() {
  try {
    const raw = location.hash || '';
    const qIdx = raw.indexOf('?');
    if (qIdx < 0) return false;
    const qs = new URLSearchParams(raw.slice(qIdx + 1));
    if (qs.get('streak') !== '1') return false;
    qs.delete('streak');
    const query = qs.toString();
    history.replaceState(
      null,
      '',
      location.pathname + location.search + raw.slice(0, qIdx) + (query ? `?${query}` : ''),
    );
    return true;
  } catch (_) {
    return false;
  }
}

function arcadeCoin() {
  return el('span', { class: 'arcade-coin', html: COIN_SVG });
}

function arcadeSep() {
  return el('span', { class: 'arc-sep', text: '·' });
}

function setMeta(meta, parts) {
  meta.replaceChildren(...parts.filter(Boolean));
}

function paintSpinBadge(badgeText, dot, subtitle, info) {
  if (!info) {
    badgeText.textContent = 'Daily Spin';
    subtitle.textContent = 'Tap to open the wheel';
    dot.classList.remove('is-ready');
    return;
  }
  if (info.free_available) {
    badgeText.textContent = '1 Free Spin';
    subtitle.textContent = 'Daily wheel is ready to spin';
    dot.classList.remove('is-ready');
  } else if (info.ad_available) {
    badgeText.textContent = 'Ad Spin Ready';
    subtitle.textContent = 'Watch an ad for another spin';
    dot.classList.add('is-ready');
  } else if (!info.paid_maxed && info.paid_cost > 0) {
    badgeText.textContent = `${info.paid_cost}★ Spin`;
    subtitle.textContent = 'Continue with Telegram Stars';
    dot.classList.remove('is-ready');
  } else {
    badgeText.textContent = 'Come back tomorrow';
    subtitle.textContent = 'Daily spins are finished';
    dot.classList.remove('is-ready');
  }
}

function paintStreak(card, st) {
  const maxDay = (st && st.max_day) || 30;
  const day = st ? (st.current_day || 0) : 0;
  const claimable = !!(st && st.can_claim);
  const broken = !!(st && st.broken);
  const claimDay = (st && st.claim_day) || 1;
  const display = !st ? '—' : (day > maxDay ? '30+' : String(day));

  /* The seven circles show the current 7-day cycle, not the whole streak.
     Day 8 starts a fresh row, so day 9 shows two filled circles. */
  const streakDay = !st ? 1 : (broken || day === 0 ? 1 : (claimable ? claimDay : day));
  const cycleDay = ((Math.max(1, streakDay) - 1) % 7) + 1;
  const cycleStart = Math.max(1, streakDay - (cycleDay - 1));
  const done = !st ? 0 : (claimable ? cycleDay - 1 : cycleDay);
  const today = cycleDay;
  const activeIndex = !st ? 1 : Math.min(7, done + (claimable && done < 7 ? 1 : 0));
  const progress = activeIndex > 1 ? ((activeIndex - 1) / 6) : 0;

  let pill;
  if (!st) {
    pill = el('span', { class: 'streak-pill ready', text: '…' });
  } else if (broken) {
    pill = el('span', { class: 'streak-pill reset', text: 'Reset' });
  } else if (claimable) {
    pill = el('span', { class: 'streak-pill ready' },
      coin(12), el('span', { text: 'Claim' }));
  } else {
    pill = el('span', { class: 'streak-pill claimed' },
      icon('check', '', 2.6), el('span', { text: 'Claimed' }));
  }

  const caption = !st ? "Loading today's streak…"
    : broken ? 'Streak reset · Claim Day 1 to restart'
      : day === 0 ? 'Claim Day 1 to start your streak'
        : claimable ? `Day ${claimDay} reward ready · Tap to claim`
          : "Today's reward collected · Come back tomorrow";

  const stepper = el('div', { class: 'streak-stepper' },
    el('div', { class: 'streak-track-bg' }),
    el('div', {
      class: 'streak-track-fill',
      style: `width:calc((100% - 32px) * ${progress.toFixed(4)})`,
    }),
    ...Array.from({ length: 7 }, (_, i) => {
      const d = i + 1;
      const isDone = d <= done;
      const isToday = !isDone && d === today;
      const actualDay = cycleStart + i;
      return el('span', {
        class: 'step-node ' + (isDone ? 'done' : isToday ? 'today' : 'upcoming'),
        'aria-label': `Day ${actualDay}${isDone ? ' claimed' : isToday ? ' today' : ''}`,
      }, isDone ? icon('check', '', 2.8) : String(d));
    }));

  card.setAttribute(
    'aria-label',
    `Daily streak, ${display} day${display === '1' ? '' : 's'}${claimable ? ', reward ready to claim' : ''}`,
  );
  card.replaceChildren(
    el('div', { class: 'streak-card-top' },
      el('div', { class: 'streak-count-wrap' },
        el('span', { class: 'streak-num', text: display }),
        el('span', { class: 'streak-label', text: 'day streak' })),
      pill),
    stepper,
    el('div', { class: 'streak-card-caption', text: caption }),
  );
}

function paintStackerMeta(meta, cfg) {
  if (!cfg) {
    setMeta(meta, [arcadeCoin(), el('b', { text: '—' })]);
    return;
  }
  const parts = [];
  if (cfg.cost > 0) {
    parts.push(arcadeCoin(), el('b', { text: fmt(cfg.cost) }));
  } else {
    parts.push(el('b', { text: 'FREE PLAY' }));
  }
  if (cfg.best_height > 0) {
    parts.push(arcadeSep(), el('span', { text: `Best ${fmt(cfg.best_height)}` }));
  }
  setMeta(meta, parts);
}

function paintMinesMeta(meta, cfg) {
  if (!cfg) {
    setMeta(meta, [arcadeCoin(), el('b', { text: '—' })]);
    return;
  }
  const parts = [arcadeCoin(), el('b', { text: `${fmt(cfg.min_bet)}+` })];
  if (cfg.max_multiplier) {
    parts.push(arcadeSep(), el('span', { text: `Up to ${Math.round(cfg.max_multiplier)}×` }));
  }
  setMeta(meta, parts);
}

function paintMazeMeta(meta, cfg) {
  if (!cfg) {
    setMeta(meta, [arcadeCoin(), el('b', { text: '—' })]);
    return;
  }
  const parts = [];
  if (cfg.cost > 0) {
    parts.push(arcadeCoin(), el('b', { text: fmt(cfg.cost) }));
  } else {
    parts.push(el('b', { text: 'FREE PLAY' }));
  }
  if (cfg.best_score > 0) {
    parts.push(arcadeSep(), el('span', { text: `Best ${fmt(cfg.best_score)}` }));
  }
  setMeta(meta, parts);
}

export async function render(container, params, query = {}) {
  const autoStreak = query.streak === '1' || String(query.streak) === '1';
  if (autoStreak) consumeStreakQuery();
  container.classList.add('arcade-page');

  let disposed = false;
  onCleanup(() => { disposed = true; });

  const loader = arcadeLoader();
  document.body.append(loader);
  container.setAttribute('aria-busy', 'true');
  let loaderDone = false;
  const finishLoader = () => {
    if (loaderDone) return;
    loaderDone = true;
    container.removeAttribute('aria-busy');
    loader.classList.add('is-out');
    setTimeout(() => loader.remove(), 220);
  };
  onCleanup(() => {
    loader.remove();
    container.removeAttribute('aria-busy');
  });

  let streakStatus = null;
  let autoOpened = false;
  const handleStreakUpdate = (st) => {
    if (!st || disposed || !streakCard.isConnected) return;
    streakStatus = st;
    paintStreak(streakCard, st);
  };

  /* Daily streak */
  const streakCard = el('button', {
    id: 'arcadeStreakCard',
    class: 'streak-card arcade-tap',
    type: 'button',
    'aria-label': 'Daily streak',
    onclick: () => {
      openStreakSheet({ status: streakStatus, onChange: handleStreakUpdate });
    },
  });
  paintStreak(streakCard, null);

  let midnightTimer = null;
  const refreshStreak = () => api.get('/streak/status', undefined, { timeout: 8000 })
    .then((st) => {
      if (!st || disposed || !streakCard.isConnected) return null;
      streakStatus = st;
      paintStreak(streakCard, st);
      return st;
    })
    .catch(() => null);
  const refreshIfVisible = () => {
    if (document.visibilityState === 'visible') refreshStreak();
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
      refreshStreak();
      scheduleMidnightRefresh();
    }, Math.max(1000, nextIstMidnight - now));
  };
  document.addEventListener('visibilitychange', refreshIfVisible);
  window.addEventListener('focus', refreshIfVisible);
  scheduleMidnightRefresh();
  onCleanup(() => {
    clearTimeout(midnightTimer);
    document.removeEventListener('visibilitychange', refreshIfVisible);
    window.removeEventListener('focus', refreshIfVisible);
  });

  /* Jackpot Spin */
  const spinBadgeText = el('span', { class: 'arcade-spin-badge-text', text: 'Daily Spin' });
  const spinDot = el('span', { class: 'arcade-spin-dot' });
  const spinSub = el('p', { class: 'arcade-spin-sub', text: 'Tap to open the wheel' });
  const spinCard = el('button', {
    class: 'arcade-spin arcade-tap',
    type: 'button',
    'aria-label': 'Open Jackpot Spin',
    onclick: () => {
      haptic('medium');
      navigate('/spin/play');
    },
  },
    el('div', { class: 'arcade-spin-copy' },
      el('div', {},
        el('div', { class: 'arcade-spin-badge' }, spinDot, spinBadgeText)),
      el('div', {},
        el('h2', { class: 'arcade-spin-title', text: 'Jackpot Spin' }),
        spinSub)),
    el('div', { class: 'arcade-spin-art', html: WHEEL_SVG }),
  );

  /* Brick Stacker + Mines */
  const stackerMeta = el('div', { class: 'arcade-meta' });
  paintStackerMeta(stackerMeta, null);
  const stackerArt = el('div', { class: 'arcade-game-art', html: STACKER_SVG });
  stackerArt.append(el('span', { class: 'arcade-combo', text: '×3' }));
  const stackerCard = el('button', {
    class: 'arcade-game is-stacker arcade-tap',
    type: 'button',
    'aria-label': 'Open Brick Stacker',
    onclick: () => {
      haptic('medium');
      navigate('/brickstacker');
    },
  },
    stackerArt,
    el('div', {},
      el('h3', { class: 'arcade-game-title', text: 'Brick Stacker' }),
      el('p', { class: 'arcade-game-sub', text: 'Drop blocks, build your tower' }),
      stackerMeta),
  );

  const minesMeta = el('div', { class: 'arcade-meta' });
  paintMinesMeta(minesMeta, null);
  const minesCard = el('button', {
    class: 'arcade-game is-mines arcade-tap',
    type: 'button',
    'aria-label': 'Open Mines',
    onclick: () => {
      haptic('medium');
      navigate('/mines');
    },
  },
    el('div', { class: 'arcade-game-art', html: MINES_SVG }),
    el('div', {},
      el('h3', { class: 'arcade-game-title', text: 'Mines' }),
      el('p', { class: 'arcade-game-sub', text: 'Find gems, dodge the bombs' }),
      minesMeta),
  );

  /* Maze Chase */
  const mazeMeta = el('div', { class: 'arcade-meta' });
  paintMazeMeta(mazeMeta, null);
  const mazeCard = el('button', {
    class: 'arcade-maze arcade-tap',
    type: 'button',
    'aria-label': 'Open Maze Chase',
    onclick: () => {
      haptic('medium');
      navigate('/pacman');
    },
  },
    el('div', { class: 'arcade-maze-copy' },
      el('h3', { class: 'arcade-maze-title', text: 'Maze Chase' }),
      el('p', { class: 'arcade-maze-sub', text: 'Sweep the maze, beat the ghosts' }),
      mazeMeta),
    el('div', { class: 'arcade-maze-art', html: MAZE_SVG }),
  );

  container.append(
    el('h1', { class: 'arcade-title', text: 'Arcade' }),
    streakCard,
    spinCard,
    el('div', { class: 'arcade-grid' }, stackerCard, minesCard),
    mazeCard,
  );

  const [infoRes, streakRes, stackerRes, minesRes, mazeRes] = await Promise.allSettled([
    api.get('/spin/state', undefined, { timeout: 10000 }),
    refreshStreak(),
    api.get('/brickstacker/config', undefined, { timeout: 6000 }),
    api.get('/mines/config', undefined, { timeout: 6000 }),
    api.get('/pacman/config', undefined, { timeout: 6000 }),
  ]);

  if (disposed || !container.isConnected) {
    finishLoader();
    return;
  }

  if (infoRes.status === 'fulfilled' && infoRes.value) {
    paintSpinBadge(spinBadgeText, spinDot, spinSub, infoRes.value);
    store.refreshMe();
  }

  if (streakRes.status === 'fulfilled' && streakRes.value) {
    streakStatus = streakRes.value;
    paintStreak(streakCard, streakStatus);
  }

  if (stackerRes.status === 'fulfilled') paintStackerMeta(stackerMeta, stackerRes.value);
  if (minesRes.status === 'fulfilled') paintMinesMeta(minesMeta, minesRes.value);
  if (mazeRes.status === 'fulfilled') paintMazeMeta(mazeMeta, mazeRes.value);

  finishLoader();

  if (autoStreak && !autoOpened) {
    autoOpened = true;
    openStreakSheet({ status: streakStatus, onChange: handleStreakUpdate });
  }
}

export async function renderPlay(container) {
  container.classList.add('jp-page', 'jp-machine');
  container.append(loadingState('Loading Lucky Spin…'));
  let info;
  try {
    info = await api.get('/spin/state', undefined, { timeout: 20000 });
  } catch (e) {
    container.innerHTML = '';
    container.append(el('p', { class: 'muted center mt-20', text: e.message }));
    return;
  }
  store.refreshMe();
  container.innerHTML = '';
  spinning = false;

  let actionHost = null;
  let statusEl = null;
  let resetEl = null;
  let starBalanceText = null;
  let resetHandled = false;
  let resultTimer = null;

  starBalanceText = el('b', { text: fmt(info.star_balance || 0) });
  const starChip = el('button', {
    class: 'spd-star-chip',
    type: 'button',
    'aria-label': 'Open Star wallet',
    onclick: () => { haptic('light'); openStarsSheet(); },
  }, telegramStarIcon(15), starBalanceText, el('span', { class: 'spd-star-plus', text: '+' }));

  const backBtn = el('button', {
    class: 'spk-back spd-back',
    'aria-label': 'Back',
    onclick: () => { if (!spinning) navigate('/spin'); },
  }, icon('back'));

  const wheel = el('div', { class: 'wheel' },
    el('div', { class: 'wheel-rot' }, wheelLayers()),
  );
  wheel.append(el('div', { class: 'wheel-hub' }, el('span', { text: 'SPIN' })));

  const stage = el('div', { class: 'jp-wheel-stage' },
    el('div', { class: 'jp-wheel-glow' }),
    el('div', { class: 'jp-wheel-ring outer' }),
    el('div', { class: 'jp-wheel-ring inner' }),
    wheel,
    el('div', { class: 'jp-pointer' },
      el('span', { class: 'jp-pointer-gem' })),
    el('div', { class: 'jp-sparkles' },
      ...[0, 1, 2, 3].map((i) => el('i', {
        class: `jp-spark s${i % 3}`,
        style: `animation-delay:${i * 1.1}s;left:${12 + i * 22}%`,
      }))),
  );

  actionHost = el('div', { class: 'spd-actions' });
  resetEl = el('p', { class: 'spd-reset' });
  statusEl = el('p', {
    class: 'spk-status jp-status', role: 'status', 'aria-live': 'polite',
    text: 'Free spin ready.',
  });

  const consoleEl = el('div', { class: 'jp-console spd-cabinet' },
    el('div', { class: 'spd-cabinet-top' }, backBtn, starChip),
    el('div', { class: 'spd-cabinet-title' },
      el('span', { class: 'spd-kicker', text: 'WHEEL OF FORTUNE' }),
      el('h1', { class: 'spd-title jp-title', text: 'JACKPOT SPIN' }),
      el('p', { class: 'spd-tagline', text: 'SPIN • WIN • COLLECT' })),
    el('div', { class: 'jp-console-rail jp-console-top' },
      el('span', { class: 'jp-console-label' },
        el('i', { class: 'jp-console-spark', text: '✦' }),
        el('span', { text: 'LUCKY DRAW' })),
      el('span', { class: 'jp-console-count', text: `${SEGMENTS.length} PRIZES` })),
    el('div', { class: 'jp-wheel-zone' }, stage),
    actionHost,
    resetEl,
    statusEl,
  );

  container.append(consoleEl);

  onCleanup(() => {
    spinning = false;
    clearInterval(resetTimer);
    clearTimeout(resultTimer);
  });

  function applyState(next) {
    if (!next) return;
    info = { ...info, ...next };
    if (starBalanceText) starBalanceText.textContent = fmt(info.star_balance || 0);
    renderActions();
    updateReset();
  }

  async function refreshState() {
    try {
      applyState(await api.get('/spin/state', undefined, { timeout: 15000 }));
    } catch (_) {}
  }

  function actionCard({ iconNode, title, sub, disabled = false, tone = '', onClick }) {
    return el('button', {
      class: `spd-action${tone ? ' ' + tone : ''}`,
      type: 'button',
      disabled: disabled ? '' : null,
      'aria-disabled': String(disabled),
      onclick: disabled ? null : onClick,
    },
      el('span', { class: 'spd-action-ic' }, iconNode),
      el('span', { class: 'spd-action-copy' },
        el('span', { class: 'spd-action-title', text: title }),
        el('span', { class: 'spd-action-sub', text: sub })),
    );
  }

  function renderActions() {
    if (!actionHost) return;
    actionHost.classList.toggle('is-busy', spinning);
    const paid = info.paid_cost;
    const paidMaxed = !!info.paid_maxed;
    const freeAvailable = !!info.free_available;
    const adReady = adsConfigured();
    const premium = !!store.me?.is_premium || !!store.me?.is_staff;
    const primarySub = freeAvailable
      ? '1 free today'
      : paidMaxed
        ? 'Limit reached'
        : `${paid} Star${paid > 1 ? 's' : ''}${info.star_balance < paid ? ' · Add' : ''}`;
    const primary = actionCard({
      iconNode: freeAvailable ? icon('gift', '', 1.9) : telegramStarIcon(19),
      title: freeAvailable ? 'Free spin' : 'New spin',
      sub: primarySub,
      disabled: freeAvailable ? spinning : (!paidMaxed && !spinning ? false : true),
      tone: freeAvailable ? 'is-free' : 'is-star',
      onClick: () => {
        if (freeAvailable) {
          runSpin(() => api.post('/spin/free'));
          return;
        }
        if (!paid || paidMaxed) return;
        if (info.star_balance < paid) {
          haptic('light');
          openStarsSheet();
          return;
        }
        runSpin(() => api.post('/spin/star'));
      },
    });
    const ad = actionCard({
      iconNode: icon('zap', '', 1.9),
      title: premium ? 'Ad spin' : 'Watch ad',
      sub: !info.ad_available
        ? 'Used today'
        : premium ? 'Included with Premium'
          : adReady ? '1 free spin' : 'Ads not found',
      disabled: !info.ad_available || spinning,
      tone: 'is-ad',
      onClick: runAdSpin,
    });
    actionHost.replaceChildren(primary, ad);
  }

  function updateReset() {
    if (!resetEl) return;
    const at = Date.parse(info.reset_at || '');
    if (!Number.isFinite(at)) {
      resetEl.textContent = '';
      return;
    }
    const left = Math.max(0, at - Date.now());
    if (left <= 0) {
      resetEl.textContent = 'Spins reset now';
      if (!resetHandled) {
        resetHandled = true;
        refreshState();
      }
      return;
    }
    const total = Math.floor(left / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    resetEl.textContent = `Resets in ${h}h ${String(m).padStart(2, '0')}m`;
  }

  function statusAfterSpin() {
    if (info.free_available) return 'Free spin ready.';
    if (info.ad_available) return 'Watch an ad for another free spin.';
    if (info.paid_maxed) return "Today's spins are done. Come back after reset.";
    return `Next spin: ${info.paid_cost}★`;
  }

  function executeSpin(request, { silentError = false } = {}) {
    request().then((res) => {
      const result = res && res.result ? res.result : res;
      if (!result || !result.outcome) throw new Error('Spin failed');
      const segIdx = SEG_IDX[result.outcome] ?? 0;
      const target = 360 * 6 + (360 - (segIdx * SEG + SEG / 2)) - (rotation % 360);
      rotation += target + (Math.random() * 12 - 6);
      const rot = wheel.querySelector('.wheel-rot');
      rot.style.transition = 'transform 4.6s cubic-bezier(.1,.82,.18,1)';
      rot.style.transform = `rotate(${rotation}deg)`;
      resultTimer = setTimeout(() => {
        if (!container.isConnected) return;
        const face = wheel.querySelector('.wheel-face');
        const oldGlow = face.querySelector('.wheel-win-glow');
        if (oldGlow) oldGlow.remove();
        face.append(el('div', {
          class: 'wheel-win-glow',
          style: `background:conic-gradient(from ${segIdx * SEG}deg, rgba(255,255,255,.20) 0 ${SEG}deg, transparent ${SEG}deg 360deg)`,
        }));
        showResult(result);
        spinning = false;
        applyState(res && res.state);
        store.refreshMe();
        statusEl.textContent = statusAfterSpin();
        renderActions();
      }, 4900);
    }).catch((e) => {
      spinning = false;
      renderActions();
      statusEl.textContent = statusAfterSpin();
      if (!silentError) toast(e.message || 'Spin failed', 'error');
      haptic('error');
    });
  }

  function runSpin(request, opts = {}) {
    if (spinning) return;
    spinning = true;
    haptic('medium');
    statusEl.textContent = 'Spinning the wheel…';
    renderActions();
    executeSpin(request, opts);
  }

  async function runAdSpin() {
    if (spinning) return;
    const premium = !!store.me?.is_premium || !!store.me?.is_staff;
    if (!premium && !adsConfigured()) {
      toast('Ads not found right now. Try again later.');
      return;
    }
    if (!info.ad_available) return;
    spinning = true;
    haptic('medium');
    statusEl.textContent = premium ? 'Spinning…' : 'Loading ad…';
    renderActions();
    try {
      const token = await api.post('/spin/ad/start');
      if (premium) {
        // Premium members skip the ad entirely; the daily ad spin is still
        // enforced by the one-time server token and the daily limit.
        statusEl.textContent = 'Spinning the wheel…';
        executeSpin(() => api.post('/spin/ad/claim', { token: token.token }));
        return;
      }
      statusEl.textContent = 'Watch the full ad to earn a spin…';
      const ad = await showRewardedAd();
      if (!ad.ok) {
        const msg = ad.reason === 'not_completed'
          ? 'Watch the full ad to earn a spin.' : 'Ads not found right now.';
        toast(msg, 'error');
        spinning = false;
        renderActions();
        statusEl.textContent = statusAfterSpin();
        return;
      }
      statusEl.textContent = 'Spinning the wheel…';
      executeSpin(() => api.post('/spin/ad/claim', { token: token.token }));
    } catch (e) {
      spinning = false;
      renderActions();
      statusEl.textContent = statusAfterSpin();
      toast(e.message || 'Could not load the ad.', 'error');
    }
  }

  function openStarsSheet() {
    haptic('light');
    let amount = 10;
    const input = el('input', {
      class: 'spd-topup-input', type: 'number', min: '10', step: '1',
      inputmode: 'numeric', value: '10', 'aria-label': 'Star amount',
    });
    const presets = el('div', { class: 'spd-topup-presets' },
      ...[10, 25, 50, 100].map((n) => el('button', {
        class: 'spd-topup-preset', type: 'button', text: `${n}★`,
        onclick: () => { amount = n; input.value = String(n); },
      })));
    const note = el('p', {
      class: 'spd-topup-note',
      text: 'Minimum 10 Stars. Stars are added to your in-app wallet.',
    });
    const submit = el('button', {
      class: 'btn btn-primary btn-block mt-16', type: 'button', text: 'Continue to Telegram',
    });
    const sheet = openSheet(el('div', { class: 'spd-topup-sheet' },
      el('h2', { class: 'sheet-title', text: 'Add Stars' }),
      el('p', { class: 'sheet-sub', text: 'Top up with Telegram Stars and use them for spins.' }),
      el('label', { class: 'form-label', text: 'Amount' }, input),
      presets, note, submit,
    ), { sheetClass: 'spd-topup-wrap' });
    input.addEventListener('input', () => { amount = Number(input.value) || 0; });
    submit.addEventListener('click', async () => {
      const value = Number(input.value);
      if (!Number.isInteger(value) || value < 10) {
        toast('Minimum top-up is 10 Stars', 'error');
        input.focus();
        return;
      }
      if (submit.disabled) return;
      submit.disabled = true;
      submit.textContent = 'Opening…';
      try {
        const res = await api.post('/stars/topup/invoice', { amount: value }, { timeout: 20000 });
        const status = await openInvoice(res.invoice_link);
        if (status === 'paid') {
          sheet?.close();
          toast('Stars added. Balance will refresh in a moment.');
          setTimeout(refreshState, 1200);
          setTimeout(refreshState, 3500);
        } else if (status === 'cancelled' || status === 'failed') {
          toast('Payment was not completed.', 'error');
          submit.disabled = false;
          submit.textContent = 'Continue to Telegram';
        } else {
          toast('Open this app inside Telegram to top up Stars.', 'error');
          submit.disabled = false;
          submit.textContent = 'Continue to Telegram';
        }
      } catch (e) {
        toast(e.message || 'Could not open the Stars invoice.', 'error');
        submit.disabled = false;
        submit.textContent = 'Continue to Telegram';
      }
    });
  }

  function showResult(result) {
    let content;
    if (result.kind === 'coins') {
      content = el('div', { class: 'jp-res' },
        el('div', { class: 'jp-res-pop' },
          el('div', { class: 'jp-won' }, '✦ YOU WON ✦'),
          el('div', { class: 'jp-coin-win' }, coin(160, { sparkles: true }), el('span', {}, `+${fmt(result.coins)}`)),
          el('div', { class: 'jp-coin-label', text: 'COINS' }),
          el('p', { class: 'muted fs-13 mt-8', text: 'Coins added to your balance.' }),
          el('button', { class: 'btn btn-primary btn-block mt-16', onclick: () => ov.close() }, 'COLLECT'),
        ));
    } else {
      const c = result.character;
      content = el('div', { class: 'jp-res' },
        el('div', { class: 'jp-res-pop' },
          el('div', { class: 'jp-won' }, '✦ YOU WON ✦'),
          el('div', { class: 'spk-char-frame', style: `--rc:${c.rarity_color}` },
            result.is_new_character ? el('span', { class: 'new-badge', text: 'NEW' }) : null,
            artImg(c, 'sp-char-img')),
          el('p', { class: 'muted fs-12 mt-12', text: 'You received' }),
          el('h2', { class: 'spk-char-name', text: c.name }),
          el('div', { class: 'mt-8', style: 'display:flex;justify-content:center' },
            rarityBadge(c.rarity_name, c.rarity_emoji, c.rarity_color)),
          el('p', { class: 'muted fs-12 mt-12', text: 'Added to your Harem' }),
          el('div', { class: 'row mt-12', style: 'gap:10px' },
            el('button', { class: 'btn btn-ghost grow', onclick: () => ov.close(), text: 'COLLECT' }),
            el('button', { class: 'btn btn-primary grow', onclick: () => { ov.close(); navigate(`/char/${c.id}`); } },
              icon('crown'), 'View'),
          ),
        ));
    }
    const ov = openSheet(content, { closable: false });
    haptic(result.kind === 'character' && result.character.rarity >= 4 ? 'success' : 'light');
  }

  renderActions();
  updateReset();
  statusEl.textContent = statusAfterSpin();
  const resetTimer = setInterval(updateReset, 1000);
}

function wheelLayers() {
  const grad = SEGMENTS.map((s, i) => `${s.bg} ${i * SEG}deg ${(i + 1) * SEG}deg`).join(',');
  const parts = [];
  SEGMENTS.forEach((s, i) => {
    // percentage radius keeps labels locked to the sector at any wheel size
    const a = (i * SEG + SEG / 2) * Math.PI / 180;
    const px = (50 + Math.sin(a) * 34).toFixed(3);
    const py = (50 - Math.cos(a) * 34).toFixed(3);
    parts.push(el('span', {
      class: 'wheel-label',
      style: `left:${px}%;top:${py}%;color:${s.fg}`,
    },
      el('i', { class: 'wl-ic' }, s.coin ? coin(16) : rarityGem(s.color, 11)),
      el('b', { class: 'wl-tx wl-strong', text: s.top }),
      s.bottom ? el('b', { class: 'wl-tx', text: s.bottom }) : null,
    ));
  });
  return el('div', {
    class: 'wheel-face',
    style: `background:conic-gradient(${grad})`,
  }, parts);
}

function spinCount(balance, cost) {
  if (!cost || cost <= 0) return '∞';
  return fmt(Math.max(0, Math.floor((balance || 0) / cost)));
}
