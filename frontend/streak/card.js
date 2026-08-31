import { api } from '../js/api.js';
import { store } from '../js/store.js';
import { el, fmt, toast, artImg, rarityBadge } from '../js/ui.js';
import { onCleanup } from '../js/router.js';
import { haptic } from '../js/tg.js';

let activeOverlay = null;

function svgIcon(paths, cls = '') {
  const s = el('span', { class: `sk-ic ${cls}`.trim() });
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  return s;
}

const P_FLAME = '<path d="M12 22c4.4 0 7-2.8 7-6.7 0-3.3-2-5.6-3.5-7.3C14 6.3 13 4.5 13 2c-3 2-4.2 4.6-4.2 6.9 0 1.2.3 2.2.7 3-1.5-.4-2.4-1.7-2.7-3C5.6 10.4 5 12.3 5 14.3 5 19.2 7.6 22 12 22z"/>';
const P_CARD = '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 15l4-4 3 3 5-5 6 6"/>';
const P_LOCK = '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>';
const P_CHECK = '<path d="M20 6 9 17l-5-5"/>';
const P_CROWN = '<path d="M3 8l4.5 3L12 4l4.5 7L21 8l-1.5 11h-15z"/><path d="M5 19h14"/>';
const P_COIN = '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>';
const P_X = '<path d="M18 6 6 18M6 6l12 12"/>';

export function renderStreakCard() {
  const card = el('button', { class: 'sk-card sk-loading', 'aria-label': 'Daily streak' });

  onCleanup(() => {
    if (activeOverlay) {
      activeOverlay.remove();
      activeOverlay = null;
    }
  });

  const refresh = () => {
    api.get('/streak/status').then(st => {
      if (st && card.isConnected) buildCard(card, st, refresh);
    }).catch(() => {});
  };
  refresh();
  return card;
}

function buildCard(card, st, refresh) {
  const claimable = !!st.can_claim;
  const day = st.current_day || 0;
  const display = day > st.max_day ? '30+' : String(day);
  const broken = claimable && day > 0 && st.claim_day === 1;

  card.className = 'sk-card' + (claimable ? ' ready' : '');
  card.innerHTML = '';

  const sub = day === 0
    ? 'Tap to start your streak'
    : broken ? 'Streak broken — restart at Day 1'
    : claimable ? `Day ${st.claim_day} reward is ready`
    : `Day ${display} claimed today`;

  card.append(
    el('div', { class: 'sk-card-ic' + (claimable ? ' hot' : '') },
      svgIcon(P_FLAME),
      el('span', { class: 'sk-card-daynum', text: display })),
    el('div', { class: 'sk-card-body' },
      el('div', { class: 'sk-card-kicker' }, 'DAILY REWARDS'),
      el('div', { class: 'sk-card-title' }, 'STREAK'),
      el('div', { class: 'sk-card-sub', text: sub })),
    claimable
      ? el('span', { class: 'sk-claim-pill' }, svgIcon(P_CHECK), 'CLAIM')
      : el('span', { class: 'sk-card-chev', 'aria-hidden': 'true' }, '›'),
  );

  card.onclick = () => {
    haptic('medium');
    openCalendar(st, refresh);
  };
}

function letterTitle(text) {
  const wrap = el('div', { class: 'sk-lt-wrap' });
  [...text].forEach((ch, i) => {
    wrap.append(el('span', {
      class: 'sk-lt',
      style: `animation-delay:${(i * 0.07).toFixed(2)}s`,
      text: ch === ' ' ? '\u00A0' : ch,
    }));
  });
  return wrap;
}

function goldStars(n) {
  const wrap = el('div', { class: 'sk-cine-stars' });
  for (let i = 0; i < n; i++) {
    wrap.append(el('i', {
      class: 'sk-star',
      style: `left:${(i * 37) % 100}%;top:${(i * 53) % 100}%;animation-delay:${(i % 8) * 0.35}s;animation-duration:${2.4 + (i % 3) * 0.7}s`,
    }));
  }
  setTimeout(() => wrap.remove(), 3500);
  return wrap;
}

function openCalendar(st, refresh) {
  if (activeOverlay) return;
  const day = st.current_day || 0;
  const claimable = !!st.can_claim;
  const claimDay = st.claim_day || 1;
  const doneCount = claimable ? claimDay - 1 : day;
  const broken = claimable && day > 0 && claimDay === 1;
  const display = day > st.max_day ? '30+' : String(day);
  const claimInfo = claimDay <= st.max_day
    ? (st.days || [])[claimDay - 1] || {}
    : { coins: st.overflow_coins, waifu: false };

  const grid = el('div', { class: 'sk-grid' });
  for (let d = 1; d <= st.max_day; d++) {
    const info = (st.days || [])[d - 1] || {};
    grid.append(dayCell(d, info, d <= doneCount, claimable && d === claimDay));
  }

  const cta = el('button', {
    class: 'sk-cta' + (claimable ? '' : ' idle'),
    disabled: claimable ? null : '',
    onclick: () => doClaim(inner, st, refresh),
  });
  paintCta(cta, claimable, day, claimDay, claimInfo, st);

  const head = el('div', { class: 'sk-full-head' },
    el('div', { class: 'sk-full-head-mid' },
      el('span', { class: 'sk-head-kicker' }, 'DAILY REWARDS'),
      el('span', { class: 'sk-head-title' }, '30-DAY STREAK')),
    el('button', {
      class: 'sk-close', 'aria-label': 'Close',
      onclick: () => closeOverlay(overlay, refresh),
    }, svgIcon(P_X)),
  );

  const hero = el('div', { class: 'sk-hero' },
    el('div', { class: 'sk-hero-flame' + (claimable ? ' hot' : '') },
      svgIcon(P_FLAME),
      el('span', { text: display })),
    letterTitle('DAILY STREAK'),
    el('div', { class: 'sk-hero-sub' + (broken ? ' broken' : ''),
      text: day === 0 ? 'Your streak starts today'
        : broken ? `Streak broken — was Day ${day}, restart at Day 1`
        : day >= st.max_day
          ? `Day 30+ rewards: ${fmt(st.overflow_coins)} coins daily`
          : `Current streak: Day ${day} • Miss a day and it resets` }),
  );

  const scroll = el('div', { class: 'sk-full-scroll' }, hero, grid);

  const inner = el('div', { class: 'sk-full-inner' },
    head,
    scroll,
    el('div', { class: 'sk-full-foot' },
      el('span', { class: 'sk-foot-note' }, 'Rewards refresh at midnight'),
      cta));

  const overlay = el('div', { class: 'sk-overlay' }, goldStars(10), inner);
  document.body.append(overlay);
  activeOverlay = overlay;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      overlay.classList.add('show');
    });
  });
  setTimeout(() => {
    if (overlay.isConnected) overlay.classList.add('show');
  }, 500);
}

function dayCell(d, info, done, today) {
  const cell = el('div', {
    class: 'sk-cell'
      + (done ? ' done' : '')
      + (today ? ' today' : '')
      + (info.grand ? ' grand' : '')
      + (info.waifu && !info.grand ? ' waifuday' : '')
      + (!done && !today ? ' lock' : ''),
  });

  const mark = el('span', { class: 'sk-cell-ic' });
  if (done) mark.append(svgIcon(P_CHECK));
  else if (info.grand) mark.append(svgIcon(P_CROWN));
  else if (info.waifu) mark.append(svgIcon(P_CARD));
  else mark.append(svgIcon(P_COIN));

  cell.append(
    el('span', { class: 'sk-cell-day', text: String(d) }),
    mark,
    el('span', { class: 'sk-cell-amt', text: fmt(info.coins || 0) }),
  );
  if (!done && !today) cell.append(svgIcon(P_LOCK, 'sk-cell-lock'));
  return cell;
}

function paintCta(cta, claimable, day, claimDay, claimInfo, st) {
  cta.innerHTML = '';
  if (!claimable) {
    cta.append(svgIcon(P_CHECK), `DAY ${day} DONE — COME BACK TOMORROW`);
    return;
  }
  cta.append(
    svgIcon(P_FLAME, 'hot'),
    el('span', { text: `CLAIM DAY ${claimDay} — ${fmt(claimInfo.coins || st.overflow_coins)} COINS` }),
    claimInfo.waifu ? svgIcon(P_CARD) : null,
  );
}

async function doClaim(host, st, refresh) {
  const cta = host.querySelector('.sk-full-foot .sk-cta:not(.busy)');
  if (!cta || cta.classList.contains('busy')) return;
  cta.classList.add('busy');
  cta.innerHTML = '';
  cta.append(el('span', { class: 'sk-cta-dot' }), 'CLAIMING...');
  haptic('medium');

  try {
    const r = await api.post('/streak/claim', {}, { timeout: 15000 });
    haptic('success');
    store.refreshMe();
    showReward(host, r, refresh);
  } catch (e) {
    toast(e.message, 'error');
    const day = st.current_day || 0;
    const claimable = !!st.can_claim;
    const claimDay = st.claim_day || 1;
    const info = claimDay <= st.max_day
      ? (st.days || [])[claimDay - 1] || {}
      : { coins: st.overflow_coins, waifu: false };
    cta.classList.remove('busy');
    paintCta(cta, claimable, day, claimDay, info, st);
  }
}

function showReward(host, r, refresh) {
  host.classList.add('reward');
  host.innerHTML = '';

  const amountEl = el('span', { class: 'sk-r-amount', text: '0' });
  const body = el('div', { class: 'sk-r-body' },
    el('div', { class: 'sk-r-hero' },
      el('div', { class: 'sk-hero-flame hot' },
        svgIcon(P_FLAME),
        el('span', { text: String(r.day) })),
      letterTitle(`DAY ${r.day} CLAIMED`)),
    el('div', { class: 'sk-r-coins' },
      el('span', { class: 'sk-coin-lg' }),
      amountEl),
  );
  countUp(amountEl, r.reward.coins, 900);

  if (r.waifu) {
    body.append(charBlock(r.waifu));
    spawnConfetti(host);
  }

  body.append(
    el('div', { class: 'sk-r-note', text: r.waifu
      ? 'A new character joins your harem!'
      : 'Next reward unlocks tomorrow' }),
  );

  host.append(body,
    el('div', { class: 'sk-full-foot' },
      el('button', {
        class: 'sk-cta',
        onclick: () => closeOverlay(activeOverlay, refresh),
      }, svgIcon(P_CHECK), 'CONTINUE')));
}

function charBlock(w) {
  return el('div', { class: 'sk-r-waifu' },
    el('div', { class: 'sk-r-frame', style: `--rc:${w.rarity_color}` },
      w.is_new_character ? el('span', { class: 'sk-r-new' }, 'NEW') : null,
      artImg(w, 'sk-r-img')),
    el('div', { class: 'sk-r-wname', text: w.name || '' }),
    el('div', { class: 'sk-r-wbadge' },
      rarityBadge(w.rarity_name, w.rarity_emoji, w.rarity_color)),
  );
}

function countUp(node, target, dur) {
  const start = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - start) / dur);
    node.textContent = fmt(Math.round(target * p));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function spawnConfetti(host) {
  const colors = ['#F1C40F', '#E74C3C', '#3498DB', '#2ECC71', '#9B59B6', '#E67E22'];
  const wrap = el('div', { class: 'sk-confetti-wrap' });
  for (let i = 0; i < 18; i++) {
    wrap.append(el('i', {
      class: 'sk-confetti',
      style: `left:${4 + Math.random() * 92}%;background:${colors[i % colors.length]};animation-delay:${(Math.random() * .5).toFixed(2)}s;animation-duration:${(1.3 + Math.random() * .8).toFixed(2)}s`,
    }));
  }
  host.append(wrap);
  setTimeout(() => wrap.remove(), 2600);
}

function closeOverlay(overlay, refresh) {
  if (!overlay) return;
  if (activeOverlay === overlay) activeOverlay = null;
  overlay.classList.remove('show');
  setTimeout(() => overlay.remove(), 260);
  if (refresh) refresh();
}
