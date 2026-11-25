import { api } from '../api.js?v=20261125e';
import { store } from '../store.js?v=20261125e';
import { navigate, onCleanup } from '../router.js?v=20261125e';
import { el, icon, fmt, toast, rarityBadge, rarityGem, openSheet, artImg } from '../ui.js?v=20261125e';
import { haptic } from '../tg.js?v=20261125e';
import { renderEntry as renderBsEntry } from '../../brickstacker/entry.js?v=20261125e';
import { renderEntry as renderMnEntry } from '../../mines/entry.js?v=20261125e';
import { renderStreakCard } from '../../streak/card.js?v=20261125e';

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
const WHEEL = 272;
const FACE = WHEEL - 10;

function loadingState(label) {
  return el('div', { class: 'jp-loading-state', role: 'status', 'aria-live': 'polite' },
    el('span', { class: 'spinner', 'aria-hidden': 'true' }),
    el('span', { class: 'jp-loading-label', text: label }));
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

export async function render(container, params, query = {}) {
  const autoStreak = query.streak === '1' || String(query.streak) === '1';
  if (autoStreak) consumeStreakQuery();
  container.classList.add('jp-page');

  const sparkles = el('div', { class: 'jp-sparkles' },
    ...[0, 1, 2, 3, 4, 5].map((i) => el('i', { class: `jp-spark s${i % 3}`, style: `animation-delay:${i * 1.3}s;left:${8 + i * 15}%` })));

  /* The streak card does not need spin info, so mount it (and honour the
     Home handoff) before the arcade request finishes. */
  const gameStack = el('section', { class: 'game-stack', 'aria-label': 'Arcade games' },
    loadingState('Loading Arcade…'));

  container.append(
    el('div', { class: 'spk-head' },
      el('div', { class: 'spk-head-title' },
        el('span', { class: 'spk-kicker', text: 'GAME' }),
        el('span', { class: 'spk-name', text: 'Arcade' })),
    ),
    sparkles,
    renderStreakCard({ autoOpen: autoStreak }),
    gameStack,
  );

  let info;
  try {
    info = await api.get('/spin/info', undefined, { timeout: 20000 });
  } catch (e) {
    gameStack.replaceChildren(el('p', { class: 'muted center mt-20', text: e.message }));
    return;
  }
  store.refreshMe();
  gameStack.replaceChildren(jackpotPost(info), renderBsEntry(), renderMnEntry());

  function jackpotPost(info) {
    return el('button', { class: 'jp-post game-card', onclick: () => {
      haptic('medium');
      navigate('/spin/play');
    } },
      el('div', { class: 'jp-post-art' },
        el('div', { class: 'jp-mini-wheel' },
          el('div', { class: 'wheel-face', style: `background:conic-gradient(${SEGMENTS.map((s, i) => `${s.bg} ${i * SEG}deg ${(i + 1) * SEG}deg`).join(',')})` }),
          el('div', { class: 'jp-mini-hub' })),
        el('i', { class: 'jp-post-star s1' }),
        el('i', { class: 'jp-post-star s2' }),
      ),
      el('div', { class: 'jp-post-body' },
        el('div', { class: 'jp-post-kicker' }, 'WHEEL OF FORTUNE'),
        el('div', { class: 'jp-post-title', text: 'JACKPOT SPIN' }),
        el('div', { class: 'jp-post-sub' }, 'Spin • Win • Collect'),
        el('div', { class: 'jp-post-cost' }, coinIcon(13), el('span', {}, `${fmt(info.cost)} COINS`)),
      ),
      el('div', { class: 'jp-post-chev', 'aria-hidden': 'true' }),
    );
  }
}

export async function renderPlay(container) {
  container.classList.add('jp-page', 'jp-machine');
  container.append(loadingState('Loading Lucky Spin…'));
  let info;
  try {
    info = await api.get('/spin/info', undefined, { timeout: 20000 });
  } catch (e) {
    container.innerHTML = '';
    container.append(el('p', { class: 'muted center mt-20', text: e.message }));
    return;
  }
  store.refreshMe();
  container.innerHTML = '';
  spinning = false;

  container.append(
    el('div', { class: 'spk-head jp-play-head' },
      el('button', { class: 'spk-back', 'aria-label': 'Back', onclick: () => {
        if (!spinning) navigate('/spin');
      } }, icon('back')),
      el('div', { class: 'spk-head-title' },
        el('span', { class: 'spk-kicker', text: 'ARCADE' }),
        el('span', { class: 'spk-name', text: 'Lucky Spin' })),
      el('span', { class: 'jp-balance', title: 'Spins available' },
        icon('zap'),
        el('b', { id: 'jp-bal', text: spinCount(info.balance, info.cost) }),
        el('span', { class: 'jp-balance-label', text: 'SPINS' })),
    ),
    el('div', { class: 'jp-hero' },
      el('div', { class: 'jp-hero-kicker' },
        el('i', { class: 'jp-hero-spark' }),
        el('span', { text: 'WHEEL OF FORTUNE' }),
        el('i', { class: 'jp-hero-spark' })),
      el('h1', { class: 'jp-title', text: 'JACKPOT SPIN' }),
      el('p', { class: 'jp-tagline', text: 'SPIN • WIN • COLLECT' }),
    ),
  );

  const wheel = el('div', { class: 'wheel', style: `width:${WHEEL}px;height:${WHEEL}px` },
    el('div', { class: 'wheel-rot' }, wheelLayers(FACE)),
  );
  wheel.append(el('div', { class: 'wheel-hub' }, el('span', { text: 'SPIN' })));
  const statusEl = el('p', {
    class: 'spk-status jp-status', role: 'status', 'aria-live': 'polite',
    text: 'Every spin wins a prize.',
  });

  const stage = el('div', { class: 'jp-wheel-stage' },
    el('div', { class: 'jp-wheel-glow' }),
    el('div', { class: 'jp-wheel-ring outer' }),
    el('div', { class: 'jp-wheel-ring inner' }),
    wheel,
    el('div', { class: 'jp-pointer' },
      el('span', { class: 'jp-pointer-gem' })),
    el('div', { class: 'jp-sparkles' },
      ...[0, 1, 2, 3].map((i) => el('i', { class: `jp-spark s${i % 3}`, style: `animation-delay:${i * 1.1}s;left:${12 + i * 22}%` }))),
  );

  container.append(
    el('div', { class: 'jp-console' },
      el('div', { class: 'jp-console-rail jp-console-top' },
        el('span', { class: 'jp-console-label' },
          el('i', { class: 'jp-console-spark', text: '✦' }),
          el('span', { text: 'LUCKY DRAW' })),
        el('span', { class: 'jp-console-count', text: `${SEGMENTS.length} PRIZES` }),
      ),
      el('div', { class: 'jp-wheel-zone' }, stage),
      el('div', { class: 'jp-console-foot' },
        el('span', { class: 'jp-console-prize' },
          coinIcon(10),
          el('span', { text: 'COINS' })),
        el('i', { class: 'jp-console-sep' }),
        el('span', { class: 'jp-console-prize' },
          icon('crown'),
          el('span', { text: 'CHARACTERS' })),
      ),
    ),
    statusEl,
  );

  const cta = el('button', {
    class: 'jp-cta',
    'aria-label': `Spin the wheel for ${fmt(info.cost)} coins`,
    onclick: () => doSpin(),
  },
    el('span', { class: 'jp-cta-ic' }, icon('zap')),
    el('span', { class: 'jp-cta-copy' },
      el('span', { class: 'jp-cta-main', text: 'SPIN THE WHEEL' }),
      el('span', { class: 'jp-cta-sub', text: 'Tap to try your luck' })),
    el('span', { class: 'jp-cta-cost' }, coinIcon(12), el('span', {}, fmt(info.cost))),
  );
  if (!info.can_afford) {
    cta.setAttribute('disabled', '');
    statusEl.textContent = "You don't have enough coins for a spin.";
  }
  container.append(cta);

  onCleanup(() => { spinning = false; });

  async function doSpin() {
    if (spinning) return;
    spinning = true;
    haptic('medium');
    cta.setAttribute('disabled', '');
    cta.classList.add('loading');
    statusEl.textContent = 'Spinning the wheel…';

    let result;
    try {
      result = await api.post('/spin');
    } catch (e) {
      spinning = false;
      cta.classList.remove('loading');
      if (info.can_afford) cta.removeAttribute('disabled');
      statusEl.textContent = info.can_afford
        ? 'Every spin wins a prize.'
        : "You don't have enough coins for a spin.";
      toast(e.message, 'error');
      return;
    }

    const segIdx = SEG_IDX[result.outcome] ?? 0;
    const target = 360 * 6 + (360 - (segIdx * SEG + SEG / 2)) - (rotation % 360);
    rotation += target + (Math.random() * 12 - 6);
    const rot = wheel.querySelector('.wheel-rot');
    rot.style.transition = 'transform 4.6s cubic-bezier(.1,.82,.18,1)';
    rot.style.transform = `rotate(${rotation}deg)`;

    setTimeout(() => {
      const face = wheel.querySelector('.wheel-face');
      const oldGlow = face.querySelector('.wheel-win-glow');
      if (oldGlow) oldGlow.remove();
      face.append(el('div', {
        class: 'wheel-win-glow',
        style: `background:conic-gradient(from ${segIdx * SEG}deg, rgba(255,255,255,.20) 0 ${SEG}deg, transparent ${SEG}deg 360deg)`,
      }));
      showResult(result);
      const bal = document.getElementById('jp-bal');
      if (bal) bal.textContent = spinCount(result.balance_after, info.cost);
      store.refreshMe();
      info.balance = result.balance_after;
      info.can_afford = result.balance_after >= info.cost;
      spinning = false;
      cta.classList.remove('loading');
      if (info.can_afford) {
        cta.removeAttribute('disabled');
        statusEl.textContent = 'Every spin wins a prize.';
      } else {
        cta.setAttribute('disabled', '');
        statusEl.textContent = "You don't have enough coins for another spin.";
      }
    }, 4900);
  }

  function showResult(result) {
    let content;
    if (result.kind === 'coins') {
      content = el('div', { class: 'jp-res' },
        el('div', { class: 'jp-res-pop' },
          el('div', { class: 'jp-won' }, '✦ YOU WON ✦'),
          el('div', { class: 'jp-coin-win' }, coinIcon(30), el('span', {}, `+${fmt(result.coins)}`)),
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
}

function wheelLayers(size) {
  const R = size / 2;
  const grad = SEGMENTS.map((s, i) => `${s.bg} ${i * SEG}deg ${(i + 1) * SEG}deg`).join(',');
  const parts = [];
  SEGMENTS.forEach((s, i) => {
    const a = i * SEG + SEG / 2;
    parts.push(el('span', {
      class: 'wheel-label',
      style: `transform:translate(-50%,-50%) rotate(${a}deg) translateY(-${R * 0.68}px) rotate(${-a}deg);color:${s.fg}`,
    },
      el('i', { class: 'wl-ic' }, s.coin ? coinIcon(12) : rarityGem(s.color, 11)),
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

function coinIcon(size = 14) {
  return el('span', { class: 'sp-coin', style: `--sz:${size}px` });
}
