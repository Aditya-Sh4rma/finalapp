import { coin } from '../coin.js?v=20261209a';
import { api } from '../api.js?v=20261209a';
import { store } from '../store.js?v=20261209a';
import { navigate, onCleanup } from '../router.js?v=20261209a';
import { el, icon, fmt, toast, rarityBadge, openSheet, artImg } from '../ui.js?v=20261209a';
import { haptic, openInvoice } from '../tg.js?v=20261209a';
import { telegramStarIcon } from '../telegramStar.js?v=20261209a';
import { adsConfigured, showRewardedAd } from '../adsgram.js?v=20261209a';
import { openStreakSheet } from '../../streak/card.js?v=20261209a';
import {
  WHEEL_SVG, STACKER_SVG, MINES_SVG, MAZE_SVG, COIN_SVG,
} from '../arcadeArt.js?v=20261209a';

const SEGMENTS = [
  { outcome: 'common',    emoji: '🟢', color: '#5B8DEF', top: 'COMMON',    bg: '#3157D6', fg: '#C3D7FF' },
  { outcome: 'coins_50',  coin: true, top: '+50',  bottom: 'COINS', bg: '#109B6E', fg: '#9CFFD8' },
  { outcome: 'rare',      emoji: '🟠', color: '#FF9E45', top: 'RARE',      bg: '#B02E85', fg: '#FFC0E2' },
  { outcome: 'coins_100', coin: true, top: '+100', bottom: 'COINS', bg: '#1E86D6', fg: '#A5EBFF' },
  { outcome: 'legendary', emoji: '🟡', color: '#FFD166', top: 'LEGENDARY', bg: '#C08A1A', fg: '#FFF0B8' },
  { outcome: 'mythic',    emoji: '💠', color: '#5EE7F7', top: 'MYTHIC',    bg: '#5A2BD8', fg: '#DFC2FF' },
  { outcome: 'coins_200', coin: true, top: '+200', bottom: 'COINS', bg: '#0FA476', fg: '#A6FFE4' },
  { outcome: 'astral',    emoji: '🌌', color: '#B18CFF', top: 'ASTRAL',    bg: '#6C2FD1', fg: '#EAC8FF' },
  { outcome: 'seraphic',  emoji: '🪽', color: '#FF9ECF', top: 'SERAPHIC',  bg: '#C21D52', fg: '#FFC0D2' },
];
const SEG = 360 / SEGMENTS.length;
const SEG_IDX = Object.fromEntries(SEGMENTS.map((s, i) => [s.outcome, i]));

const SOUND_MUTE_KEY = 'spin_sound_muted';

const sfx = (() => {
  let ctx = null;
  let noiseBuf = null;
  let lastTickAt = 0;
  let muted = false;
  try { muted = localStorage.getItem(SOUND_MUTE_KEY) === '1'; } catch (_) {}

  function ensureCtx() {
    if (muted) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { ctx = new AC(); } catch (_) { return null; }
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (!noiseBuf && ctx) {
      const len = Math.floor(ctx.sampleRate * 0.025);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.8);
      }
    }
    return ctx;
  }

  function bell(c, hz, start, dur, vol, type = 'triangle') {
    const o1 = c.createOscillator();
    const o2 = c.createOscillator();
    const g = c.createGain();
    o1.type = type;
    o2.type = 'sine';
    o1.frequency.setValueAtTime(hz, start);
    o2.frequency.setValueAtTime(hz * 2.003, start);
    const g2 = c.createGain();
    g2.gain.setValueAtTime(0.32, start);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o1.connect(g);
    o2.connect(g2);
    g2.connect(g);
    g.connect(c.destination);
    o1.start(start);
    o2.start(start);
    o1.stop(start + dur + 0.02);
    o2.stop(start + dur + 0.02);
  }

  function punch(c, start, vol = 0.22) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(165, start);
    o.frequency.exponentialRampToValueAtTime(48, start + 0.13);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.15);
    o.connect(g);
    g.connect(c.destination);
    o.start(start);
    o.stop(start + 0.16);
  }

  return {
    isMuted() { return muted; },
    setMuted(v) {
      muted = !!v;
      try { localStorage.setItem(SOUND_MUTE_KEY, muted ? '1' : '0'); } catch (_) {}
      if (!muted) ensureCtx();
    },
    unlock() { ensureCtx(); },
    tick(speedNorm = 0.5) {
      if (muted) return;
      const nowMs = performance.now();
      if (nowMs - lastTickAt < 26) return;
      lastTickAt = nowMs;
      const c = ensureCtx();
      if (!c || c.state !== 'running') return;
      const t = c.currentTime;
      const sp = Math.max(0, Math.min(1, speedNorm));
      const jitter = 0.96 + Math.random() * 0.08;

      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime((760 + sp * 340) * jitter, t);
      osc.frequency.exponentialRampToValueAtTime(210 * jitter, t + 0.02);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.14 + (1 - sp) * 0.06, t + 0.0018);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.026);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(t);
      osc.stop(t + 0.03);

      if (noiseBuf) {
        const src = c.createBufferSource();
        const filt = c.createBiquadFilter();
        const ng = c.createGain();
        src.buffer = noiseBuf;
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime((2500 + sp * 900) * jitter, t);
        filt.Q.setValueAtTime(2.2, t);
        ng.gain.setValueAtTime(0.075, t);
        ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.015);
        src.connect(filt);
        filt.connect(ng);
        ng.connect(c.destination);
        src.start(t);
      }
    },
    winCoins(amount = 50) {
      if (muted) return;
      const c = ensureCtx();
      if (!c || c.state !== 'running') return;
      const t0 = c.currentTime + 0.015;
      punch(c, t0, 0.16);
      bell(c, 987.77, t0, 0.22, 0.13, 'sine');
      bell(c, 1318.51, t0 + 0.07, 0.34, 0.15, 'sine');
      const count = amount >= 200 ? 5 : amount >= 100 ? 4 : 3;
      for (let i = 0; i < count; i++) {
        const st = t0 + 0.15 + i * 0.058;
        bell(c, 1567.98 + i * 165, st, 0.22, 0.085, 'sine');
      }
    },
    winCharacter(rarity = 1) {
      if (muted) return;
      const c = ensureCtx();
      if (!c || c.state !== 'running') return;
      const t0 = c.currentTime + 0.015;
      const epic = rarity >= 4;
      punch(c, t0, epic ? 0.24 : 0.18);
      if (epic) {
        const arp = [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.51, 1567.98];
        arp.forEach((hz, i) => {
          bell(c, hz, t0 + i * 0.055, i === arp.length - 1 ? 0.65 : 0.28, 0.11, 'triangle');
        });
        const ct = t0 + 0.38;
        [523.25, 659.25, 783.99, 1046.5].forEach((hz) => bell(c, hz, ct, 0.72, 0.075, 'sine'));
        [2093, 2637, 3135.96].forEach((hz, i) => bell(c, hz, ct + 0.06 + i * 0.05, 0.32, 0.04, 'sine'));
      } else {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((hz, i) => {
          bell(c, hz, t0 + i * 0.065, i === notes.length - 1 ? 0.48 : 0.22, 0.12, 'triangle');
        });
        const ct = t0 + 0.20;
        [523.25, 659.25, 783.99].forEach((hz) => bell(c, hz, ct, 0.45, 0.065, 'sine'));
      }
    },
  };
})();

function soundIcon(muted) {
  const svg = muted
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
  return el('span', { html: svg });
}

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


function buildWheelCanvas() {
  const size = 360;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const canvas = document.createElement('canvas');
  canvas.className = 'wheel-canvas';
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.scale(dpr, dpr);
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();

  SEGMENTS.forEach((s, i) => {
    const a0 = ((i * SEG) - 90) * Math.PI / 180;
    const a1 = (((i + 1) * SEG) - 90) * Math.PI / 180;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, a0, a1);
    ctx.closePath();
    ctx.fillStyle = s.bg;
    ctx.fill();
  });

  const vig = ctx.createRadialGradient(cx, cy * 0.88, r * 0.56, cx, cy, r);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, size, size);

  const gloss = ctx.createRadialGradient(cx * 0.68, cy * 0.44, 0, cx * 0.68, cy * 0.44, r * 0.9);
  gloss.addColorStop(0, 'rgba(255,255,255,0.16)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(0, 0, size, size);

  SEGMENTS.forEach((_, i) => {
    const rad = ((i * SEG) - 90) * Math.PI / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    ctx.beginPath();
    ctx.moveTo(cx + cos * (r * 0.24), cy + sin * (r * 0.24));
    ctx.lineTo(cx + cos * r, cy + sin * r);
    ctx.strokeStyle = 'rgba(240,190,90,0.75)';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx + cos * (r * 0.24), cy + sin * (r * 0.24));
    ctx.lineTo(cx + cos * r, cy + sin * r);
    ctx.strokeStyle = 'rgba(255,249,228,0.95)';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    const px = cx + cos * (r - 8);
    const py = cy + sin * (r - 8);
    ctx.beginPath();
    ctx.arc(px, py, 3.4, 0, Math.PI * 2);
    ctx.fillStyle = '#FFE7A8';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(92,52,8,0.85)';
    ctx.stroke();
  });

  const fontStack = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  SEGMENTS.forEach((s, i) => {
    const midDeg = i * SEG + SEG / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(midDeg * Math.PI / 180);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (s.coin) {
      const iy = -r * 0.77;
      const cg = ctx.createRadialGradient(-2, iy - 2, 1, 0, iy, 8.5);
      cg.addColorStop(0, '#FFF6CF');
      cg.addColorStop(0.6, '#F7BE45');
      cg.addColorStop(1, '#C58012');
      ctx.beginPath();
      ctx.arc(0, iy, 8, 0, Math.PI * 2);
      ctx.fillStyle = cg;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(255,245,205,0.85)';
      ctx.stroke();

      ctx.shadowColor = 'rgba(0,0,0,0.72)';
      ctx.shadowBlur = 3;
      ctx.shadowOffsetY = 1.5;
      ctx.fillStyle = s.fg;
      ctx.font = `800 13px ${fontStack}`;
      ctx.fillText(s.top, 0, -r * 0.625);
      ctx.font = `800 8.5px ${fontStack}`;
      ctx.globalAlpha = 0.92;
      ctx.fillText(s.bottom, 0, -r * 0.53);
    } else {
      const iy = -r * 0.76;
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 2.5;
      ctx.shadowOffsetY = 1;
      ctx.font = '18px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
      ctx.fillText(s.emoji || '✦', 0, iy);

      ctx.shadowColor = 'rgba(0,0,0,0.82)';
      ctx.shadowBlur = 3;
      ctx.shadowOffsetY = 1.5;
      ctx.fillStyle = s.fg;
      const fs = s.top.length >= 9 ? 9.2 : 10.4;
      ctx.font = `800 ${fs}px ${fontStack}`;
      ctx.fillText(s.top, 0, -r * 0.585);
    }
    ctx.restore();
  });

  ctx.restore();
  return canvas;
}

export async function renderPlay(container) {
  container.classList.add('jp-page', 'jp-machine');
  let disposed = false;
  let rafId = 0;
  let resetTimer = null;
  let resultTimer = null;

  onCleanup(() => {
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    clearInterval(resetTimer);
    clearTimeout(resultTimer);
  });

  container.append(loadingState('Loading Lucky Spin…'));
  let info;
  try {
    info = await api.get('/spin/state', undefined, { timeout: 20000 });
  } catch (e) {
    if (disposed || !container.isConnected) return;
    container.innerHTML = '';
    container.append(el('p', { class: 'muted center mt-20', text: e.message }));
    return;
  }
  if (disposed || !container.isConnected) return;
  store.refreshMe();
  container.innerHTML = '';

  let spinning = false;
  let rotation = 0;
  let resetHandled = false;
  let lastResetText = '';

  const starBalanceText = el('b', { text: fmt(info.star_balance || 0) });
  const starChip = el('button', {
    class: 'spd-star-chip',
    type: 'button',
    'aria-label': 'Open Star wallet',
    onclick: () => { haptic('light'); openStarsSheet(); },
  }, telegramStarIcon(15), starBalanceText, el('span', { class: 'spd-star-plus', text: '+' }));

  const soundBtn = el('button', {
    class: `spd-sound-btn${sfx.isMuted() ? ' is-muted' : ''}`,
    type: 'button',
    'aria-label': sfx.isMuted() ? 'Unmute spin sound' : 'Mute spin sound',
    onclick: () => {
      const next = !sfx.isMuted();
      sfx.setMuted(next);
      soundBtn.classList.toggle('is-muted', next);
      soundBtn.setAttribute('aria-label', next ? 'Unmute spin sound' : 'Mute spin sound');
      soundBtn.replaceChildren(soundIcon(next));
      haptic('light');
      if (!next) sfx.tick(0.35);
    },
  }, soundIcon(sfx.isMuted()));

  const backBtn = el('button', {
    class: 'spk-back spd-back',
    type: 'button',
    'aria-label': 'Back',
    onclick: () => { if (!spinning) navigate('/spin'); },
  }, icon('back'));

  const wheelRot = el('div', { class: 'wheel-rot' }, buildWheelCanvas());
  const hubBtn = el('button', {
    class: 'wheel-hub',
    type: 'button',
    'aria-label': 'Spin the wheel',
    onclick: () => triggerPrimarySpin(),
  }, el('span', { text: 'SPIN' }));

  const wheel = el('div', { class: 'wheel' }, wheelRot, hubBtn);
  const pointerEl = el('div', { class: 'jp-pointer' },
    el('span', { class: 'jp-pointer-gem' }));

  const stage = el('div', { class: 'jp-wheel-stage' },
    el('div', { class: 'jp-wheel-glow' }),
    el('div', { class: 'jp-wheel-ring outer' }),
    el('div', { class: 'jp-wheel-ring inner' }),
    wheel,
    pointerEl,
    el('div', { class: 'jp-sparkles' },
      ...[0, 1, 2, 3].map((i) => el('i', {
        class: `jp-spark s${i % 3}`,
        style: `animation-delay:${i * 1.1}s;left:${12 + i * 22}%`,
      }))),
  );

  const actionHost = el('div', { class: 'spd-actions' });
  const resetEl = el('p', { class: 'spd-reset' });
  const statusEl = el('p', {
    class: 'spk-status jp-status', role: 'status', 'aria-live': 'polite',
    text: 'Free spin ready.',
  });

  const consoleEl = el('div', { class: 'jp-console spd-cabinet' },
    el('div', { class: 'spd-cabinet-top' },
      backBtn,
      el('div', { class: 'spd-top-right' }, soundBtn, starChip)),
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

  function clearWinGlow() {
    const oldGlow = wheelRot.querySelector('.wheel-win-glow');
    if (oldGlow) oldGlow.remove();
  }

  function applyState(next) {
    if (!next) return;
    info = { ...info, ...next };
    starBalanceText.textContent = fmt(info.star_balance || 0);
    renderActions();
    updateReset();
  }

  async function refreshState() {
    try {
      const fresh = await api.get('/spin/state', undefined, { timeout: 15000 });
      if (!disposed && container.isConnected) applyState(fresh);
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

  function triggerPrimarySpin() {
    if (spinning) return;
    if (info.free_available) {
      runSpin(() => api.post('/spin/free'));
      return;
    }
    const paid = info.paid_cost;
    if (!info.paid_maxed && paid > 0) {
      if (info.star_balance < paid) {
        haptic('light');
        openStarsSheet();
        return;
      }
      runSpin(() => api.post('/spin/star'));
      return;
    }
    if (info.ad_available) {
      runAdSpin();
      return;
    }
    toast("Today's spins are finished. Come back after reset.");
  }

  function renderActions() {
    actionHost.classList.toggle('is-busy', spinning);
    hubBtn.disabled = spinning;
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
      disabled: freeAvailable ? spinning : (paidMaxed || spinning),
      tone: freeAvailable ? 'is-free' : 'is-star',
      onClick: triggerPrimarySpin,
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
    if (spinning) return;
    const at = Date.parse(info.reset_at || '');
    let nextText = '';
    if (Number.isFinite(at)) {
      const left = Math.max(0, at - Date.now());
      if (left <= 0) {
        nextText = 'Spins reset now';
        if (!resetHandled) {
          resetHandled = true;
          refreshState();
        }
      } else {
        const total = Math.floor(left / 1000);
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        nextText = `Resets in ${h}h ${String(m).padStart(2, '0')}m`;
      }
    }
    if (nextText !== lastResetText) {
      lastResetText = nextText;
      resetEl.textContent = nextText;
    }
  }

  function statusAfterSpin() {
    if (info.free_available) return 'Free spin ready.';
    if (info.ad_available) return 'Watch an ad for another free spin.';
    if (info.paid_maxed) return "Today's spins are done. Come back after reset.";
    return `Next spin: ${info.paid_cost}★`;
  }

  function executeSpin(request, { silentError = false } = {}) {
    sfx.unlock();
    clearWinGlow();
    stage.classList.add('is-spinning');

    const CRUISE_VEL = 1040;
    const RAMP_SEC = 0.34;
    const EASE_POW = 3.6;

    let phase = 'kickoff';
    let vel = 0;
    let kickoffElapsed = 0;
    let pendingPayload = null;
    let abortError = null;
    let landStartRot = 0;
    let landDelta = 0;
    let landDur = 4.2;
    let landElapsed = 0;
    let abortStartVel = 0;
    let abortElapsed = 0;
    let lastTs = performance.now();
    let lastPeg = Math.floor((rotation + 0.001) / SEG);
    let lastHapticAt = 0;
    let pointerAngle = 0;
    let pointerVel = 0;
    let pointerDirty = false;

    request().then((res) => {
      const result = res && res.result ? res.result : res;
      if (!result || !result.outcome) throw new Error('Spin failed');
      pendingPayload = { res, result };
    }).catch((e) => {
      abortError = e || new Error('Spin failed');
    });

    function setPointer(deg) {
      if (Math.abs(deg) < 0.08) {
        if (pointerDirty) {
          pointerEl.style.transform = 'translate3d(-50%,0,0)';
          pointerDirty = false;
        }
        return;
      }
      pointerDirty = true;
      pointerEl.style.transform = `translate3d(-50%,0,0) rotate(${deg.toFixed(2)}deg)`;
    }

    function stepPointerSpring(dt) {
      const sub = dt * 0.5;
      for (let i = 0; i < 2; i++) {
        const acc = -440 * pointerAngle - 13.5 * pointerVel;
        pointerVel += acc * sub;
        pointerAngle += pointerVel * sub;
      }
      if (pointerAngle < -46) { pointerAngle = -46; pointerVel = Math.max(0, pointerVel); }
      if (pointerAngle > 18) { pointerAngle = 18; pointerVel = Math.min(0, pointerVel); }
      setPointer(pointerAngle);
    }

    function settlePointer() {
      let prev = performance.now();
      function step(now) {
        if (disposed || !container.isConnected) { rafId = 0; return; }
        const dt = Math.min(0.04, Math.max(0.001, (now - prev) / 1000));
        prev = now;
        stepPointerSpring(dt);
        if (Math.abs(pointerAngle) < 0.15 && Math.abs(pointerVel) < 4) {
          pointerAngle = 0;
          pointerVel = 0;
          setPointer(0);
          rafId = 0;
          return;
        }
        rafId = requestAnimationFrame(step);
      }
      rafId = requestAnimationFrame(step);
    }

    function checkPegs(nowTs) {
      const peg = Math.floor((rotation + 0.001) / SEG);
      if (peg !== lastPeg) {
        lastPeg = peg;
        const speedNorm = Math.min(1, vel / CRUISE_VEL);
        sfx.tick(speedNorm);
        const kickDeg = -(25 + (1 - speedNorm) * 13);
        pointerAngle = Math.max(-44, Math.min(pointerAngle - 10, kickDeg));
        pointerVel = -(210 + speedNorm * 240);
        if (vel < 460 && nowTs - lastHapticAt > 65) {
          lastHapticAt = nowTs;
          haptic('light');
        }
      }
    }

    function finishLand() {
      rafId = 0;
      settlePointer();
      stage.classList.remove('is-spinning');
      const { res, result } = pendingPayload;
      const segIdx = SEG_IDX[result.outcome] ?? 0;
      if (result.kind === 'coins') {
        sfx.winCoins(Number(result.coins || 50));
      } else {
        sfx.winCharacter(Number(result.character?.rarity || 1));
      }

      wheelRot.append(el('div', {
        class: 'wheel-win-glow',
        style: `pointer-events:none;background:conic-gradient(from ${segIdx * SEG}deg, rgba(255,255,255,.22) 0 ${SEG}deg, transparent ${SEG}deg 360deg)`,
      }));

      resultTimer = setTimeout(() => {
        if (disposed || !container.isConnected) return;
        showResult(result);
        spinning = false;
        applyState(res && res.state);
        store.refreshMe();
        statusEl.textContent = statusAfterSpin();
        renderActions();
      }, 360);
    }

    function finishAbort() {
      rafId = 0;
      setPointer(0);
      stage.classList.remove('is-spinning');
      spinning = false;
      renderActions();
      statusEl.textContent = statusAfterSpin();
      if (!silentError) toast(abortError.message || 'Spin failed', 'error');
      haptic('error');
    }

    function frame(ts) {
      if (disposed || !container.isConnected) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;

      if (phase === 'kickoff') {
        kickoffElapsed += dt;
        const ramp = Math.min(1, kickoffElapsed / RAMP_SEC);
        vel = CRUISE_VEL * (ramp * (2 - ramp));
        rotation += vel * dt;

        if (abortError) {
          phase = 'abort';
          abortStartVel = Math.max(vel, 120);
          abortElapsed = 0;
        } else if (pendingPayload && ramp >= 1) {
          const segIdx = SEG_IDX[pendingPayload.result.outcome] ?? 0;
          const jitter = (Math.random() - 0.5) * (SEG * 0.52);
          const targetMod = ((360 - (segIdx * SEG + SEG / 2) + jitter) % 360 + 360) % 360;
          const curMod = ((rotation % 360) + 360) % 360;
          let delta = targetMod - curMod;
          if (delta < 0) delta += 360;
          delta += 360 * 3;
          landStartRot = rotation;
          landDelta = delta;
          landDur = (EASE_POW * landDelta) / CRUISE_VEL;
          landElapsed = 0;
          phase = 'landing';
        }
      } else if (phase === 'landing') {
        landElapsed += dt;
        const u = Math.min(1, landElapsed / landDur);
        const rem = 1 - u;
        rotation = landStartRot + landDelta * (1 - Math.pow(rem, EASE_POW));
        vel = (EASE_POW * landDelta / landDur) * Math.pow(rem, EASE_POW - 1);
        if (u >= 1) {
          rotation = landStartRot + landDelta;
          wheelRot.style.transform = `translate3d(0,0,0) rotate(${rotation.toFixed(3)}deg)`;
          finishLand();
          return;
        }
      } else if (phase === 'abort') {
        abortElapsed += dt;
        const u = Math.min(1, abortElapsed / 0.55);
        vel = abortStartVel * (1 - u) * (1 - u);
        rotation += vel * dt;
        if (u >= 1) {
          wheelRot.style.transform = `translate3d(0,0,0) rotate(${rotation.toFixed(3)}deg)`;
          finishAbort();
          return;
        }
      }

      wheelRot.style.transform = `translate3d(0,0,0) rotate(${rotation.toFixed(3)}deg)`;
      checkPegs(ts);
      stepPointerSpring(dt);
      rafId = requestAnimationFrame(frame);
    }

    rafId = requestAnimationFrame(frame);
  }

  function runSpin(request, opts = {}) {
    if (spinning) return;
    sfx.unlock();
    spinning = true;
    haptic('medium');
    statusEl.textContent = 'Spinning the wheel…';
    renderActions();
    executeSpin(request, opts);
  }

  async function runAdSpin() {
    if (spinning) return;
    sfx.unlock();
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
      if (disposed || !container.isConnected) return;
      if (premium) {
        statusEl.textContent = 'Spinning the wheel…';
        executeSpin(() => api.post('/spin/ad/claim', { token: token.token }));
        return;
      }
      statusEl.textContent = 'Watch the full ad to earn a spin…';
      const ad = await showRewardedAd();
      if (disposed || !container.isConnected) return;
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
      if (disposed || !container.isConnected) return;
      spinning = false;
      renderActions();
      statusEl.textContent = statusAfterSpin();
      toast(e.message || 'Could not load the ad.', 'error');
    }
  }

  function openStarsSheet() {
    haptic('light');
    const input = el('input', {
      class: 'spd-topup-input', type: 'number', min: '10', step: '1',
      inputmode: 'numeric', value: '10', 'aria-label': 'Star amount',
    });
    const presets = el('div', { class: 'spd-topup-presets' },
      ...[10, 25, 50, 100].map((n) => el('button', {
        class: 'spd-topup-preset', type: 'button', text: `${n}★`,
        onclick: () => { input.value = String(n); },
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
    haptic(result.kind === 'character' && result.character.rarity >= 4 ? 'success' : 'medium');
  }

  renderActions();
  updateReset();
  statusEl.textContent = statusAfterSpin();
  resetTimer = setInterval(updateReset, 1000);
}
