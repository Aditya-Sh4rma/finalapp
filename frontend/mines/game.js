import { coin } from '../js/coin.js?v=20261126aa';
import { api } from '../js/api.js?v=20261126aa';
import { store } from '../js/store.js?v=20261126aa';
import { el, icon, fmt, toast } from '../js/ui.js?v=20261126aa';
import { navigate, onCleanup } from '../js/router.js?v=20261126aa';
import { haptic } from '../js/tg.js?v=20261126aa';
import { playChip, playStart, playReveal, playBoom, playCashout,
         toggleMute, isMuted } from './sounds.js?v=20261126aa';

let viewGen = 0;
let state = 'LOADING';
let cfg = null;
let game = null;
let countdownTimer = null;
let starting = false;
let cashingOut = false;

let rootEl = null;
let screenEl = null;
let muteBtn = null;

const MINES_PREVIEW = { 3: 1, 4: 3, 5: 5 };

export async function render(container) {
  viewGen++;
  const gen = viewGen;
  container.classList.add('mn-page');

  const topbar = document.getElementById('topbar');
  const tabbar = document.getElementById('tabbar');
  if (topbar) topbar.style.display = 'none';
  if (tabbar) tabbar.style.display = 'none';

  rootEl = el('div', { class: 'mn-root' });
  container.append(rootEl);

  onCleanup(teardown);

  try {
    cfg = await api.get('/mines/config');
  } catch (e) {
    if (viewGen !== gen) return;
    showErrorScreen(e.message);
    return;
  }
  if (viewGen !== gen) return;

  if (cfg.active_game) {
    game = { ...cfg.active_game };
    renderPlaying();
  } else {
    renderIdle();
  }
}

function teardown() {
  viewGen++;
  if (countdownTimer !== null) { clearTimeout(countdownTimer); countdownTimer = null; }
  restoreTopbarTabbar();
  rootEl = null;
  screenEl = null;
  muteBtn = null;
  game = null;
  cfg = null;
  starting = false;
  cashingOut = false;
}

function showErrorScreen(msg) {
  rootEl.innerHTML = '';
  rootEl.append(
    el('div', { class: 'mn-header' }, mkBackBtn()),
    el('p', { class: 'muted center mt-20', text: msg }),
  );
  restoreTopbarTabbar();
}

function mkBackBtn() {
  return el('button', { class: 'mn-hdr-btn', 'aria-label': 'Back', onclick: exitGame }, icon('back'));
}

function mkMuteBtn() {
  muteBtn = el('button', { class: 'mn-hdr-btn mn-mute-btn', 'aria-label': 'Toggle sound', onclick: toggleSound });
  updateMuteIcon();
  return muteBtn;
}

function toggleSound() {
  toggleMute();
  updateMuteIcon();
  haptic('light');
}

function updateMuteIcon() {
  if (!muteBtn) return;
  muteBtn.innerHTML = '';
  muteBtn.append(icon(isMuted() ? 'volumeOff' : 'volumeOn'));
}

function exitGame() {
  teardown();
  navigate('/spin');
}

function restoreTopbarTabbar() {
  requestAnimationFrame(() => {
    const topbar = document.getElementById('topbar');
    const tabbar = document.getElementById('tabbar');
    if (topbar) topbar.style.display = '';
    if (tabbar) tabbar.style.display = '';
  });
}

/* ---------- IDLE ---------- */

function renderIdle() {
  state = 'IDLE';
  game = null;
  screenEl = el('div', { class: 'mn-screen' });
  rootEl.innerHTML = '';
  rootEl.append(
    el('div', { class: 'mn-header' },
      mkBackBtn(),
      el('div', { class: 'mn-hdr-title' }, 'MINES'),
      mkMuteBtn(),
    ),
    screenEl,
  );

  const balance = cfg.balance ?? 0;
  let betVal = Math.max(cfg.min_bet, Math.min(100, balance || cfg.min_bet));
  let gridSize = 5;
  let minesVal = MINES_PREVIEW[gridSize];

  const balanceEl = el('span', { class: 'mn-balance-val', text: fmt(balance) });
  const betInput = el('input', {
    class: 'mn-bet-input', type: 'number',
    min: String(cfg.min_bet), max: String(cfg.max_bet), value: String(betVal),
  });
  const ladderEl = el('div', { class: 'mn-ladder' });
  const minesLabel = el('span', { class: 'mn-num', text: String(minesVal) });
  const playBtn = el('button', { class: 'btn btn-primary mn-play-btn' }, icon('zap'), 'START GAME');
  const minesRange = el('input', { class: 'mn-range', type: 'range' });

  const clampBet = () => {
    let v = parseInt(betInput.value, 10);
    if (Number.isNaN(v)) v = cfg.min_bet;
    v = Math.max(cfg.min_bet, Math.min(cfg.max_bet, v));
    betInput.value = String(v);
    return v;
  };

  const updLadder = () => {
    betVal = clampBet();
    const safe = gridSize * gridSize - minesVal;
    ladderEl.innerHTML = '';
    const maxShown = Math.min(safe, 8);
    for (let k = 1; k <= maxShown; k++) {
      const m = ladderFor(k);
      if (m === null) continue;
      ladderEl.append(el('div', { class: 'mn-ladder-row' },
        el('span', { text: `${k} 💎` }),
        el('b', {}, fmt(m), ' ', coin(13)),
      ));
      if (m >= cfg.max_multiplier) break;
    }
    if (safe > maxShown) {
      ladderEl.append(el('div', { class: 'mn-ladder-row mn-ladder-more' },
        el('span', { text: `${safe} 💎` }),
        el('b', {}, fmt(ladderFor(safe)), ' ', coin(13)),
      ));
    }
  };

  function ladderFor(k) {
    const n = gridSize * gridSize;
    if (k > n - minesVal) return null;
    let m = 1.0;
    for (let i = 0; i < k; i++) m *= (n - i) / (n - minesVal - i);
    m = Math.min(m * 0.98, cfg.max_multiplier);
    const pay = Math.round(betVal * m);
    return pay;
  }

  const updMinesRange = () => {
    const maxM = gridSize * gridSize - 2;
    minesRange.min = '1';
    minesRange.max = String(maxM);
    minesRange.value = String(Math.min(minesVal, maxM));
    minesVal = parseInt(minesRange.value, 10);
    minesLabel.textContent = String(minesVal);
  };

  betInput.addEventListener('input', updLadder);

  const chips = el('div', { class: 'mn-chips' });
  const chipDefs = [
    ['50', () => 50], ['100', () => 100], ['500', () => 500],
    ['1K', () => 1000], ['5K', () => 5000],
    ['MAX', () => Math.max(cfg.min_bet, Math.min(cfg.max_bet, balance || cfg.min_bet))],
  ];
  for (const [label, val] of chipDefs) {
    chips.append(el('button', {
      class: 'mn-chip',
      onclick: () => {
        haptic('light');
        playChip();
        betInput.value = String(val());
        updLadder();
      },
    }, label));
  }

  const grids = el('div', { class: 'mn-grids' });
  for (const gs of (cfg.grid_sizes || [3, 4, 5])) {
    const b = el('button', {
      class: 'mn-grid-btn' + (gs === gridSize ? ' active' : ''),
      onclick: () => {
        haptic('light');
        playChip();
        gridSize = gs;
        minesVal = Math.min(minesVal, MINES_PREVIEW[gs] || 1);
        grids.querySelectorAll('.mn-grid-btn').forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        updMinesRange();
        updLadder();
      },
    }, `${gs}×${gs}`);
    grids.append(b);
  }

  minesRange.addEventListener('input', () => {
    minesVal = parseInt(minesRange.value, 10) || 1;
    minesLabel.textContent = String(minesVal);
    updLadder();
  });

  playBtn.addEventListener('click', () => startGame(betVal, gridSize, minesVal));

  screenEl.append(
    el('div', { class: 'mn-balance-row' },
      el('span', { class: 'mn-balance-label', text: 'BALANCE' }),
      el('span', { class: 'mn-balance' }, balanceEl, coin(17)),
    ),
    el('div', { class: 'mn-card' },
      el('div', { class: 'mn-card-title' }, 'BET AMOUNT'),
      el('div', { class: 'mn-bet-row' }, betInput),
      chips,
      el('div', { class: 'mn-card-title mt-14' }, 'GRID SIZE'),
      grids,
      el('div', { class: 'mn-mines-head' },
        el('span', { class: 'mn-card-title', text: 'MINES' }),
        minesLabel,
      ),
      minesRange,
      el('div', { class: 'mn-card-title mt-14' }, 'POTENTIAL PAYOUT'),
      ladderEl,
      playBtn,
    ),
  );

  updMinesRange();
  updLadder();
}

async function startGame(bet, gridSize, mines) {
  if (starting) return;
  if (cfg && bet > cfg.balance) {
    toast('Not enough coins', 'error');
    return;
  }
  starting = true;
  haptic('medium');
  const gen = viewGen;
  try {
    const r = await api.post('/mines/start',
      { grid_size: gridSize, mines, bet }, { timeout: 15000 });
    if (viewGen !== gen) return;
    game = {
      token: r.token,
      bet: r.bet,
      grid_size: r.grid_size,
      mines: r.mines,
      revealed: [],
      revealed_count: 0,
      multiplier: 1,
      next_multiplier: r.ladder && r.ladder.length > 1 ? r.ladder[1] : null,
      payout: r.bet,
      ladder: r.ladder || [],
    };
    store.refreshMe();
    playStart();
    renderPlaying();
  } catch (e) {
    if (viewGen !== gen) return;
    toast(e.message, 'error');
  } finally {
    starting = false;
  }
}

/* ---------- PLAYING ---------- */

function renderPlaying() {
  state = 'PLAYING';
  screenEl = el('div', { class: 'mn-screen' });
  rootEl.innerHTML = '';
  rootEl.append(
    el('div', { class: 'mn-header' },
      mkBackBtn(),
      el('div', { class: 'mn-hdr-title' }, 'MINES'),
      mkMuteBtn(),
    ),
    screenEl,
  );

  const g = game;
  const n = g.grid_size * g.grid_size;

  const multEl = el('div', { class: 'mn-mult', text: `${g.multiplier.toFixed(2)}×` });
  const payoutEl = el('div', { class: 'mn-payout-val', text: `${fmt(g.payout)} coins` });
  const nextEl = el('div', { class: 'mn-next', text: g.next_multiplier != null ? `next: ${g.next_multiplier.toFixed(2)}×` : 'last tile!' });
  const cashBtn = el('button', { class: 'mn-cash-btn', disabled: g.revealed_count === 0 ? '' : null },
    el('span', { class: 'mn-cash-main' }, 'CASH OUT'),
    el('span', { class: 'mn-cash-val' }, fmt(g.payout), ' ', coin(14)),
  );

  const gridEl = el('div', { class: 'mn-grid mn-g' + g.grid_size });
  const tiles = [];
  for (let i = 0; i < n; i++) {
    const revealed = g.revealed.includes(i);
    const t = el('button', { class: 'mn-tile' + (revealed ? ' revealed safe' : ''), 'data-i': String(i) });
    if (revealed) t.append(el('span', { class: 'mn-gem', text: '💎' }));
    else t.addEventListener('pointerdown', () => revealTile(i, t, { multEl, payoutEl, nextEl, cashBtn }));
    gridEl.append(t);
    tiles.push(t);
  }

  cashBtn.addEventListener('click', () => doCashout(cashBtn));

  screenEl.append(
    el('div', { class: 'mn-status-row' },
      el('div', { class: 'mn-status-left' },
        el('span', { class: 'mn-bet-tag', text: `${fmt(g.bet)} BET` }),
        el('span', { class: 'mn-mine-tag', text: `💣 ${g.mines}` }),
      ),
      multEl,
    ),
    gridEl,
    el('div', { class: 'mn-bottom' },
      el('div', { class: 'mn-payout-row' },
        el('span', { class: 'mn-payout-label', text: 'CURRENT' }),
        payoutEl,
        nextEl,
      ),
      cashBtn,
    ),
  );
}

async function revealTile(i, tileEl, refs) {
  if (state !== 'PLAYING' || !game || game.revealed.includes(i)) return;
  const g = game;
  g.revealed.push(i);
  tileEl.classList.add('pending');
  haptic('light');
  const gen = viewGen;
  let r;
  try {
    r = await api.post('/mines/reveal', { token: g.token, tile: i }, { timeout: 15000 });
  } catch (e) {
    if (viewGen !== gen) return;
    g.revealed = g.revealed.filter(x => x !== i);
    tileEl.classList.remove('pending');
    toast(e.message, 'error');
    return;
  }
  if (viewGen !== gen) return;

  tileEl.classList.remove('pending');

  if (r.status === 'busted') {
    playBoom();
    haptic('heavy');
    showBust(i, r, tileEl);
    return;
  }
  if (r.status === 'won') {
    playCashout();
    haptic('success');
    showWin(r, tileEl);
    return;
  }

  playReveal(g.revealed.length);
  tileEl.classList.add('revealed', 'safe');
  tileEl.append(el('span', { class: 'mn-gem', text: '💎' }));

  g.revealed_count = r.revealed_count;
  g.multiplier = r.multiplier;
  g.next_multiplier = r.next_multiplier;
  g.payout = r.payout;

  refs.multEl.textContent = `${g.multiplier.toFixed(2)}×`;
  refs.payoutEl.textContent = `${fmt(g.payout)} coins`;
  refs.nextEl.textContent = g.next_multiplier != null ? `next: ${g.next_multiplier.toFixed(2)}×` : 'last tile!';
  refs.cashBtn.disabled = false;
  refs.cashBtn.querySelector('.mn-cash-val').replaceChildren(fmt(g.payout), ' ', coin(14));
  refs.cashBtn.classList.add('mn-cash-glow');
  void refs.cashBtn.offsetWidth;
}

async function doCashout(cashBtn) {
  if (state !== 'PLAYING' || cashingOut || game.revealed_count === 0) return;
  cashingOut = true;
  haptic('medium');
  const gen = viewGen;
  try {
    const r = await api.post('/mines/cashout', { token: game.token }, { timeout: 15000 });
    if (viewGen !== gen) return;
    if (r.status === 'won') {
      playCashout();
      haptic('success');
      showWin(r, null);
    } else if (r.status === 'busted') {
      playBoom();
      haptic('heavy');
      showBust(r.tile, r, null);
    } else {
      toast('Session expired — game auto-settled', 'error');
      renderIdle();
      refreshCfg();
    }
  } catch (e) {
    if (viewGen !== gen) return;
    toast(e.message, 'error');
  } finally {
    cashingOut = false;
  }
}

async function refreshCfg() {
  try {
    cfg = await api.get('/mines/config');
  } catch (_) {}
}

/* ---------- END SCREENS ---------- */

function revealMines(positions, bustedTile) {
  const gridEl = screenEl && screenEl.querySelector('.mn-grid');
  if (!gridEl) return;
  for (const p of (positions || [])) {
    const t = gridEl.querySelector(`[data-i="${p}"]`);
    if (t && !t.classList.contains('revealed')) {
      t.classList.add('revealed', 'mine');
      t.append(el('span', { class: 'mn-mine-emoji', text: '💣' }));
      if (p === bustedTile) t.classList.add('busted-tile');
    }
  }
}

function showBust(tile, r, tileEl) {
  state = 'BUSTED';
  game = null;
  if (tileEl) {
    tileEl.classList.add('revealed', 'mine', 'busted-tile');
    tileEl.append(el('span', { class: 'mn-mine-emoji', text: '💣' }));
  }
  revealMines(r.mine_positions, tile);
  const grid = screenEl && screenEl.querySelector('.mn-grid');
  if (grid) grid.classList.add('mn-grid-shake');
  const cashBtn = screenEl && screenEl.querySelector('.mn-cash-btn');
  if (cashBtn) { cashBtn.disabled = true; cashBtn.style.display = 'none'; }

  countdownTimer = setTimeout(() => {
    countdownTimer = null;
    if (viewGen <= 0 || !screenEl) return;
    screenEl.append(endCard(false, r));
  }, 900);
}

function showWin(r, lastTile) {
  state = 'WON';
  game = null;
  if (lastTile) {
    lastTile.classList.add('revealed', 'safe');
    if (!lastTile.querySelector('.mn-gem')) lastTile.append(el('span', { class: 'mn-gem', text: '💎' }));
  }
  revealMines(r.mine_positions, null);
  const cashBtn = screenEl && screenEl.querySelector('.mn-cash-btn');
  if (cashBtn) { cashBtn.disabled = true; cashBtn.style.display = 'none'; }
  store.refreshMe();

  countdownTimer = setTimeout(() => {
    countdownTimer = null;
    if (viewGen <= 0 || !screenEl) return;
    screenEl.append(endCard(true, r));
  }, 700);
}

function endCard(won, r) {
  const overlay = el('div', { class: 'mn-end' });
  const card = el('div', { class: 'mn-end-card' + (won ? ' mn-end-win' : '') },
    el('div', { class: 'mn-end-title' }, won ? '💎 CASHED OUT!' : '💥 BOOM!'),
    won
      ? el('div', { class: 'mn-end-amount' },
          coin(64, { sparkles: true }),
          el('span', { text: `+${fmt(r.payout)}` }),
        )
      : el('div', { class: 'mn-end-amount mn-end-loss', text: `−${fmt(r.lost || 0)}` }),
    won
      ? el('div', { class: 'mn-end-mult', text: `${(r.multiplier || 0).toFixed(2)}× multiplier` })
      : el('div', { class: 'mn-end-sub', text: 'Mine hit — bet lost' }),
    el('div', { class: 'mn-end-buttons' },
      el('button', { class: 'btn btn-primary btn-block', onclick: backToLobby }, icon('zap'), 'PLAY AGAIN'),
      el('button', { class: 'btn btn-ghost btn-block', onclick: exitGame }, 'EXIT'),
    ),
  );
  if (won) addConfetti(card);
  overlay.append(card);
  return overlay;
}

function addConfetti(card) {
  const colors = ['#F1C40F', '#E74C3C', '#3498DB', '#2ECC71', '#9B59B6', '#E67E22'];
  for (let i = 0; i < 16; i++) {
    card.append(el('i', {
      class: 'mn-confetti',
      style: `left:${5 + Math.random() * 90}%;background:${colors[i % colors.length]};animation-delay:${(Math.random() * 0.5).toFixed(2)}s;animation-duration:${(1.4 + Math.random() * 0.9).toFixed(2)}s`,
    }));
  }
}

function backToLobby() {
  refreshCfg().then(() => {
    if (viewGen <= 0) return;
    renderIdle();
  });
}
