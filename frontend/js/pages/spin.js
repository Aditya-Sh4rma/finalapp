import { coin } from '../coin.js?v=20261126ae';
import { api } from '../api.js?v=20261126ae';
import { store } from '../store.js?v=20261126ae';
import { navigate, onCleanup } from '../router.js?v=20261126ae';
import { el, icon, fmt, toast, rarityBadge, rarityGem, openSheet, artImg } from '../ui.js?v=20261126ae';
import { haptic, openInvoice } from '../tg.js?v=20261126ae';
import { telegramStarIcon } from '../telegramStar.js?v=20261126ae';
import { adsConfigured, showRewardedAd } from '../adsgram.js?v=20261126ae';
import { renderEntry as renderBsEntry } from '../../brickstacker/entry.js?v=20261126ae';
import { renderEntry as renderMnEntry } from '../../mines/entry.js?v=20261126ae';
import { renderEntry as renderPmEntry } from '../../pacman/entry.js?v=20261126ae';
import { renderStreakCard } from '../../streak/card.js?v=20261126ae';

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
  gameStack.replaceChildren(jackpotPost(info), renderBsEntry(), renderMnEntry(), renderPmEntry());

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
        el('div', { class: 'jp-post-cost' }, icon('gift'),
          el('span', {}, info.free_available ? 'FREE SPIN READY' : 'DAILY FREE SPIN')),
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
      applyState(await api.get('/spin/info', undefined, { timeout: 15000 }));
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
