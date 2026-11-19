import { api } from '../js/api.js?v=20261119a';
import { store } from '../js/store.js?v=20261119a';
import { el, icon, fmt, toast } from '../js/ui.js?v=20261119a';
import { navigate, onCleanup } from '../js/router.js?v=20261119a';
import { haptic } from '../js/tg.js?v=20261119a';
import { playPlace, playPerfect, playMiss, playCombo, playDrop, playGameOver,
         toggleMute, isMuted } from './sounds.js?v=20261119a';

/* ------------------------------------------------------------------ *
 * BRICK STACKER — night-shift skyline builder
 * Tap to drop the hanging brick. Overlap keeps the tower alive.
 * ------------------------------------------------------------------ */

const PALETTE = ['#E85D4A', '#3D8BFF', '#35C77E', '#F4C542', '#9B6BFF',
                 '#F08A3C', '#19C3B1', '#FF6F91'];
const BASE_COLOR = '#5C6B7D';

const TOLERANCE = 0.16;        // below this overlap the run ends
const PERFECT_RATIO = 0.93;    // near-flush drops count as perfect
const MIN_BRICK_W = 14;
const INITIAL_SPEED = 2.2;
const MAX_SPEED = 8.4;
const SPEED_STEP = 0.16;
const BASE_WIDTH_RATIO = 0.55;  // base and first brick share this width
const MAX_COMBO = 10;
const GRAVITY = 0.55;
const MAX_FALL_SPEED = 20;
const CAMERA_LERP = 0.09;
const ANCHOR = 0.62;           // tower top rests here once it grows
const DEMO_ANCHOR = 0.185;     // idle diorama keeps the tower top up here
const DROP_GAP = 7.6;          // brick hangs high on a short crane rope
const RAIL_RATIO = 0.265;       // overhead gantry rail position
const DEMO_DROP_GAP = 2.05;    // idle diorama keeps its brick close to the tower
const PARTICLE_LIFE = 320;
const MAX_PARTICLES = 70;
const FLASH_LIFE = 140;

const RANKS = [
  { min: 50, name: 'SKYLINE LEGEND' },
  { min: 35, name: 'SKYLINE ARCHITECT' },
  { min: 20, name: 'TOWER ARCHITECT' },
  { min: 10, name: 'BRICK BUILDER' },
  { min: 5,  name: 'APPRENTICE' },
  { min: 0,  name: 'GROUND CREW' },
];

/* ----------------------------- state ------------------------------ */
let viewGen = 0;
let state = 'IDLE';
let ctx2d = null;
let dpr = 1;
let W = 0;
let H = 0;
let raf = 0;
let lastTime = 0;
let countdownTimer = null;
let missTimer = null;
let milestoneTimer = null;
let starting = false;

let tower = [];
let topBrick = null;
let moveDir = 1;
let moveSpeed = 0;
let brickW = 0;
let brickH = 27;
let baseY = 0;
let towerTop = 0;
let score = 0;
let height = 0;
let combo = 0;
let perfects = 0;
let bestCombo = 0;
let lastColorIdx = -1;

let falling = null;
let shearing = null;

let scroll = 0;
let shakeEnd = 0;
let shakeAmount = 0;

let particles = [];
let flashes = [];
let floats = [];

let stars = [];
let clouds = [];
let cityCanvas = null;
let bgGrad = null;
let bgVignette = null;
let bgHorizon = null;
let moonGlow = null;
let bgGradKey = '';

let cfg = null;
let sessionToken = null;
let gameResult = null;
let runClaimed = false;
let bestAtStart = 0;
let bestBeaten = false;
let exitAfterClaim = false;

let page = {};
const gradCache = new Map();

/* --------------------------- demo scene --------------------------- */
let demoBrick = null;
let demoFalling = null;
let demoDir = 1;
let demoTimer = 0;
let demoRebuildAt = 0;

/* ----------------------------- entry ------------------------------ */
export async function render(container) {
  const gen = ++viewGen;
  container.classList.add('bs-page');
  container.classList.remove('bs-idle-mode');

  const topbar = document.getElementById('topbar');
  const tabbar = document.getElementById('tabbar');
  if (topbar) topbar.style.display = 'none';
  if (tabbar) tabbar.style.display = 'none';

  page = { root: container };

  const muteBtn = el('button', { class: 'bs-icon-btn', 'aria-label': 'Sound', onclick: toggleSound });
  const headerEl = el('div', { class: 'bs-header' },
    el('button', { class: 'bs-icon-btn', 'aria-label': 'Back', onclick: onBack }, icon('back')),
    el('div', { class: 'bs-brand' },
      el('span', { class: 'bs-brand-mark', 'aria-hidden': 'true' },
        el('i', { class: 'bm b3' }), el('i', { class: 'bm b2' }), el('i', { class: 'bm b1' })),
      el('div', { class: 'bs-brand-txt' },
        el('b', { text: 'BRICK STACKER' }),
        el('em', { text: 'TOWER CHALLENGE' }))),
    el('div', { class: 'bs-header-actions' },
      el('button', { class: 'bs-icon-btn', 'aria-label': 'Pause', onclick: onPause }, pauseIcon()),
      muteBtn),
  );

  const heightVal = el('b', { class: 'bs-hud-val' }, '0');
  const coinsVal = el('b', { class: 'bs-hud-val gold' }, '+0');
  const scoreVal = el('b', { class: 'bs-hud-val' }, '0');
  const hudEl = el('div', { class: 'bs-hud' },
    hudCell('FLOORS', heightVal),
    hudCell('COINS', coinsVal, true),
    hudCell('SCORE', scoreVal),
  );

  const canvasEl = document.createElement('canvas');
  canvasEl.className = 'bs-canvas';

  const hintEl = el('div', { class: 'bs-tap-hint' },
    el('span', { class: 'bs-tap-dot' }), el('span', { text: 'TAP TO DROP' }));
  const comboEl = el('div', { class: 'bs-combo' },
    icon('fire'), el('b', { text: '×2' }), el('span', { text: 'PERFECT' }));
  const bestChip = el('div', { class: 'bs-best-chip' },
    icon('trophy'), el('span', { class: 'bs-best-label', text: 'BEST 0' }));
  const milestoneEl = el('div', { class: 'bs-milestone' });
  const mainEl = el('div', { class: 'bs-main' },
    canvasEl, hintEl, comboEl, bestChip, milestoneEl);

  const overlayEl = el('div', { class: 'bs-overlay' });
  container.append(headerEl, hudEl, mainEl, overlayEl);

  page = { root: container, header: headerEl, hud: hudEl, canvas: canvasEl,
           overlay: overlayEl, hint: hintEl, combo: comboEl, bestChip, milestone: milestoneEl,
           heightVal, coinsVal, scoreVal, muteBtn };

  onCleanup(teardown);

  let conf;
  try {
    conf = await api.get('/brickstacker/config');
  } catch (e) {
    if (viewGen !== gen) return;
    showLoadError(e.message || 'Could not load the game.');
    return;
  }
  if (viewGen !== gen) return;

  cfg = conf;
  bestAtStart = Number(cfg.best_height) || 0;
  bestBeaten = false;
  if (bestAtStart > 0) {
    bestChip.querySelector('.bs-best-label').textContent = `BEST ${bestAtStart}`;
  }
  updateMuteIcon();
  initCanvas();
  setupDemo();
  lastTime = performance.now();
  raf = requestAnimationFrame(loop);
  showIdle();
}

function hudCell(label, valueNode, coin) {
  return el('div', { class: 'bs-hud-cell' + (coin ? ' coin' : '') },
    el('span', { class: 'bs-hud-label', text: label }),
    el('div', { class: 'bs-hud-line' },
      coin ? el('span', { class: 'bs-coin-dot' }) : null,
      valueNode),
  );
}

function pauseIcon() {
  const span = el('span', { class: 'ic', style: 'display:inline-flex;line-height:0' });
  span.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor">'
    + '<rect x="6.5" y="5" width="3.6" height="14" rx="1.6"/>'
    + '<rect x="13.9" y="5" width="3.6" height="14" rx="1.6"/></svg>';
  return span;
}

function toggleSound() {
  toggleMute();
  updateMuteIcon();
  haptic('light');
}

function updateMuteIcon() {
  if (!page.muteBtn) return;
  page.muteBtn.innerHTML = '';
  page.muteBtn.append(icon(isMuted() ? 'volumeOff' : 'volumeOn'));
}
/* ----------------------------- idle ------------------------------- */
function showIdle() {
  if (!page.overlay) return;
  state = 'IDLE';
  page.root.classList.add('bs-idle-mode');
  page.overlay.dataset.mode = 'idle';
  page.overlay.classList.add('bs-visible');
  page.overlay.innerHTML = '';
  page.hint.classList.remove('show');
  page.combo.classList.remove('show');

  const per = cfg.coins_per_brick || 1;
  const canPlay = cfg.cost <= 0 || cfg.balance >= cfg.cost;
  const missing = Math.max(0, cfg.cost - cfg.balance);

  page.overlay.append(el('div', { class: 'bs-sheet' },
    el('button', { class: 'bs-sheet-close', 'aria-label': 'Back to Arcade', onclick: exitToArcade }, icon('x')),
    el('div', { class: 'bs-kicker' }, el('span', { class: 'bs-kicker-dot' }), 'ARCADE · TOWER CHALLENGE'),
    el('div', { class: 'bs-lockup' },
      logoMark(),
      el('div', { class: 'bs-lockup-txt' },
        el('h1', { class: 'bs-title', text: 'BRICK STACKER' }),
        el('p', { class: 'bs-tagline', text: 'Stack clean. Chase the skyline.' }))),
    el('div', { class: 'bs-statgrid' },
      el('div', { class: 'bs-stat' },
        el('span', { text: 'PERSONAL BEST' }),
        el('b', { text: String(cfg.best_height || 0) }),
        el('i', { text: 'floors' })),
      el('div', { class: 'bs-stat' },
        el('span', { text: 'BEST SCORE' }),
        el('b', { text: String(cfg.best_score || 0) }),
        el('i', { text: 'pts' })),
      el('div', { class: 'bs-stat' },
        el('span', { text: 'PAYOUT' }),
        el('b', { text: String(per) }),
        el('i', { text: 'coins / floor' }))),
    el('div', { class: 'bs-how' },
      howRow('1', 'Drop the brick', 'Tap anywhere when it lines up over the tower'),
      howRow('2', 'Keep the overlap', 'Every miss eats width — lose it all and the run ends'),
      howRow('3', 'Nail it for a perfect', 'Flush drops keep full width and build a combo')),
    el('div', { class: 'bs-wallet' },
      el('div', { class: 'bs-wallet-left' },
        el('span', { class: 'bs-coin-dot' }),
        el('b', { text: fmt(cfg.balance) }),
        el('span', { text: 'balance' })),
      cfg.cost > 0
        ? el('div', { class: 'bs-wallet-right' },
            el('span', { text: 'ENTRY' }),
            el('b', { text: fmt(cfg.cost) }))
        : null),
    canPlay
      ? el('button', { class: 'bs-cta', onclick: startGame },
          el('span', { class: 'bs-cta-main' }, icon('zap'), 'PLAY NOW'),
          cfg.cost > 0
            ? el('span', { class: 'bs-cta-cost' },
                el('span', { class: 'bs-coin-dot' }), fmt(cfg.cost))
            : null)
      : el('button', { class: 'bs-cta', disabled: true },
          el('span', { class: 'bs-cta-main' }, icon('lock'), 'NOT ENOUGH COINS')),
    canPlay ? null : el('div', { class: 'bs-wallet-warn', text: `You need ${fmt(missing)} more coins to play` }),
    el('div', { class: 'bs-sheet-note', text: `Every floor pays ${per} coin${per > 1 ? 's' : ''} · payout is instant` }),
  ));
}

function logoMark() {
  return el('div', { class: 'bs-logo', 'aria-hidden': 'true' },
    el('i', { class: 'bl b3' }), el('i', { class: 'bl b2' }), el('i', { class: 'bl b1' }));
}

function howRow(n, title, sub) {
  return el('div', { class: 'bs-how-row' },
    el('span', { class: 'bs-how-num', text: n }),
    el('div', { class: 'bs-how-txt' },
      el('strong', { text: title }),
      el('em', { text: sub })));
}

function showLoadError(message) {
  state = 'IDLE';
  page.root.classList.add('bs-idle-mode');
  page.overlay.dataset.mode = 'idle';
  page.overlay.classList.add('bs-visible');
  page.overlay.innerHTML = '';
  page.overlay.append(el('div', { class: 'bs-sheet bs-sheet-error' },
    el('div', { class: 'bs-kicker' }, 'BRICK STACKER'),
    el('h1', { class: 'bs-title', text: 'SITE CLOSED' }),
    el('p', { class: 'bs-tagline', text: message }),
    el('button', { class: 'bs-btn bs-btn-primary', onclick: () => navigate('/spin') }, 'BACK TO ARCADE'),
  ));
}

/* ----------------------------- start ------------------------------ */
function startGame() {
  if (starting) return;
  if (state !== 'IDLE' && state !== 'RESULT') return;
  starting = true;
  haptic('medium');
  const gen = viewGen;
  api.post('/brickstacker/start', {}, { timeout: 15000 }).then((r) => {
    if (viewGen !== gen) return;
    starting = false;
    sessionToken = r.token;
    runClaimed = false;
    exitAfterClaim = false;
    gameResult = null;
    store.refreshMe();
    page.root.classList.remove('bs-idle-mode');
    clearOverlay();
    onResize();
    resetGame();
    state = 'COUNTDOWN';
    countdown(3, gen);
  }).catch((e) => {
    starting = false;
    if (viewGen === gen) toast(e.message, 'error');
  });
}

function resetGame() {
  if (!W || !H) onResize();
  tower = [];
  topBrick = null;
  falling = null;
  shearing = null;
  demoBrick = null;
  demoFalling = null;
  particles = [];
  flashes = [];
  floats = [];
  score = 0;
  height = 0;
  combo = 0;
  perfects = 0;
  bestCombo = 0;
  scroll = -H * 0.20;
  shakeEnd = 0;
  shakeAmount = 0;
  gameResult = null;
  lastColorIdx = -1;
  bestBeaten = false;
  bestAtStart = Number(cfg && cfg.best_height) || 0;
  if (page.bestChip) {
    page.bestChip.querySelector('.bs-best-label').textContent = `BEST ${bestAtStart}`;
    page.bestChip.classList.remove('show');
  }
  gradCache.clear();
  bgGradKey = '';

  brickH = Math.max(22, Math.min(30, W * 0.066));
  moveSpeed = INITIAL_SPEED;
  brickW = Math.max(MIN_BRICK_W, W * BASE_WIDTH_RATIO);

  tower.push({ x: W / 2, w: W * BASE_WIDTH_RATIO, color: BASE_COLOR });
  towerTop = baseY - brickH;

  spawnBrick();
  updateHud();
}

function countdown(n, gen) {
  if (viewGen !== gen) return;
  if (n <= 0) {
    clearOverlay();
    state = 'PLAYING';
    lastTime = performance.now();
    updateHud();
    return;
  }
  page.overlay.dataset.mode = 'count';
  page.overlay.classList.add('bs-visible');
  page.overlay.innerHTML = '';
  page.overlay.append(el('div', { class: 'bs-count' },
    el('div', { class: 'bs-count-ring' }, el('span', { text: String(n) })),
    el('p', { text: 'GET READY' }),
    el('em', { text: 'TAP ANYWHERE TO DROP' })));
  haptic('light');
  countdownTimer = setTimeout(() => { countdownTimer = null; countdown(n - 1, gen); }, 620);
}

/* ----------------------------- loop ------------------------------- */
function loop(t) {
  raf = requestAnimationFrame(loop);
  const dt = Math.min(Math.max(t - lastTime, 0), 40);
  lastTime = t;
  update(dt);
  renderFrame(t);
}

function update(dt) {
  const k = dt / 16.667;
  if (state === 'PAUSED') return;

  if (state === 'IDLE') {
    updateDemo(dt, k);
    updateFx(dt, k);
    return;
  }

  if (state === 'PLAYING' && topBrick) {
    topBrick.x += moveSpeed * moveDir * k;
    const half = topBrick.w / 2;
    if (topBrick.x + half > W - 10) { moveDir = -1; topBrick.x = W - 10 - half; }
    if (topBrick.x - half < 10) { moveDir = 1; topBrick.x = 10 + half; }
  }

  if ((state === 'LANDING' || state === 'GAME_OVER') && falling) {
    falling.vy = Math.min(falling.vy + GRAVITY * k, MAX_FALL_SPEED);
    falling.y += falling.vy * k;
    if (state === 'LANDING' && falling.y + brickH >= towerTop) {
      falling.y = towerTop - brickH;
      checkCollision();
    }
    if (falling && falling.y > H - scroll + 140) falling = null;
  }

  if (shearing) {
    shearing.vy = Math.min(shearing.vy + GRAVITY * k, MAX_FALL_SPEED);
    shearing.y += shearing.vy * k;
    shearing.x += shearing.vx * k;
    shearing.rot += 0.025 * k;
    if (shearing.y > H - scroll + 160) shearing = null;
  }

  if (state !== 'RESULT') {
    const target = Math.max(-H * 0.20, H * ANCHOR - towerTop);
    const f = 1 - Math.pow(1 - CAMERA_LERP, Math.max(k, 0.1));
    scroll += (target - scroll) * f;
  }

  updateFx(dt, k);
}

function updateFx(dt, k) {
  if (Date.now() < shakeEnd) shakeAmount = (Math.random() - 0.5) * 4;
  else shakeAmount = 0;

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * k;
    p.y += p.vy * k;
    p.vy += 0.15 * k;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
  for (let i = flashes.length - 1; i >= 0; i--) {
    flashes[i].life -= dt;
    if (flashes[i].life <= 0) flashes.splice(i, 1);
  }
  for (let i = floats.length - 1; i >= 0; i--) {
    floats[i].y += floats[i].vy * k;
    floats[i].life -= dt;
    if (floats[i].life <= 0) floats.splice(i, 1);
  }
}

/* --------------------------- demo mode ---------------------------- */
function setupDemo() {
  buildDemoTower();
  demoRebuildAt = 0;
}

function buildDemoTower() {
  tower = [{ x: W / 2, w: W * BASE_WIDTH_RATIO, color: BASE_COLOR }];
  let w = W * 0.60;
  for (let i = 0; i < 10; i++) {
    w = Math.max(W * 0.26, w * (0.91 + Math.random() * 0.05));
    tower.push({
      x: W / 2 + (Math.random() - 0.5) * Math.min(W * 0.09, 26),
      w,
      color: PALETTE[i % PALETTE.length],
    });
  }
  towerTop = baseY - tower.length * brickH;
  scroll = H * DEMO_ANCHOR - towerTop;
  particles = [];
  flashes = [];
  floats = [];
  demoFalling = null;
  spawnDemoBrick();
  demoTimer = 1200 + Math.random() * 900;
}

function spawnDemoBrick() {
  const prev = tower[tower.length - 1];
  demoBrick = {
    x: W / 2 + (Math.random() - 0.5) * W * 0.08,
    y: towerTop - brickH * DEMO_DROP_GAP,
    w: prev.w,
    color: randomBrickColor(),
  };
  demoDir = Math.random() < 0.5 ? -1 : 1;
}

function updateDemo(dt, k) {
  if (demoRebuildAt) {
    if (performance.now() >= demoRebuildAt) { demoRebuildAt = 0; buildDemoTower(); }
  }

  if (demoBrick) {
    demoBrick.x += 1.7 * demoDir * k;
    const half = demoBrick.w / 2;
    if (demoBrick.x + half > W - 10) { demoDir = -1; demoBrick.x = W - 10 - half; }
    if (demoBrick.x - half < 10) { demoDir = 1; demoBrick.x = 10 + half; }
    if (!demoRebuildAt) {
      demoTimer -= dt;
      if (demoTimer <= 0) {
        demoFalling = { ...demoBrick, vy: 0, ignore: false };
        demoBrick = null;
      }
    }
  }

  if (demoFalling) {
    demoFalling.vy = Math.min(demoFalling.vy + GRAVITY * k, MAX_FALL_SPEED);
    demoFalling.y += demoFalling.vy * k;
    if (!demoFalling.ignore && demoFalling.y + brickH >= towerTop) {
      const prev = tower[tower.length - 1];
      const fl = demoFalling.x - demoFalling.w / 2;
      const fr = demoFalling.x + demoFalling.w / 2;
      const ol = Math.max(prev.x - prev.w / 2, fl);
      const or = Math.min(prev.x + prev.w / 2, fr);
      const ow = Math.max(0, or - ol);
      const ratio = ow / demoFalling.w;
      if (ratio < 0.35 || ow < MIN_BRICK_W) {
        demoFalling.ignore = true;
        demoRebuildAt = performance.now() + 800;
      } else {
        tower.push({ x: (ol + or) / 2, w: ow, color: demoFalling.color });
        towerTop -= brickH;
        spawnImpact((ol + or) / 2, towerTop + brickH, ow, demoFalling.color, false);
        demoFalling = null;
        spawnDemoBrick();
        demoTimer = 1100 + Math.random() * 800;
        if (tower.length > 18) demoRebuildAt = performance.now() + 1200;
      }
    } else if (demoFalling && demoFalling.y > H - scroll + 160) {
      demoFalling = null;
      if (!demoBrick) demoRebuildAt = performance.now() + 600;
    }
  }

  if (state === 'IDLE') {
    const target = H * DEMO_ANCHOR - towerTop;
    scroll += (target - scroll) * (1 - Math.pow(1 - 0.08, Math.max(k, 0.1)));
  }
}

/* --------------------------- gameplay ----------------------------- */
function randomBrickColor() {
  let idx = Math.floor(Math.random() * PALETTE.length);
  if (idx === lastColorIdx) idx = (idx + 1) % PALETTE.length;
  lastColorIdx = idx;
  return PALETTE[idx];
}

function spawnBrick() {
  brickW = Math.max(MIN_BRICK_W, Math.min(brickW, W - 30));
  const half = brickW / 2;
  const left = 10 + half;
  const right = W - 10 - half;
  const fromLeft = Math.random() < 0.5;
  topBrick = {
    x: fromLeft ? left : right,
    y: towerTop - brickH * DROP_GAP,
    w: brickW,
    color: randomBrickColor(),
  };
  moveDir = fromLeft ? 1 : -1;
}

function dropBrick() {
  if (!topBrick || state !== 'PLAYING') return;
  state = 'LANDING';
  playDrop();
  haptic('light');
  falling = {
    x: topBrick.x,
    y: topBrick.y,
    vy: 0,
    color: topBrick.color,
    w: topBrick.w,
  };
  topBrick = null;
  updateHud();
}

function checkCollision() {
  if (!falling) return;

  const prev = tower[tower.length - 1];
  const prevLeft = prev.x - prev.w / 2;
  const prevRight = prev.x + prev.w / 2;
  const fallLeft = falling.x - falling.w / 2;
  const fallRight = falling.x + falling.w / 2;

  const overlapLeft = Math.max(prevLeft, fallLeft);
  const overlapRight = Math.min(prevRight, fallRight);
  const overlapW = Math.max(0, overlapRight - overlapLeft);
  const ratio = overlapW / falling.w;

  if (ratio < TOLERANCE) { onMiss(); return; }

  const isPerfect = ratio >= PERFECT_RATIO;
  const placedW = isPerfect ? prev.w : overlapW;
  const placedX = isPerfect ? prev.x : (overlapLeft + overlapRight) / 2;

  if (placedW < MIN_BRICK_W) { onMiss(); return; }

  if (!isPerfect && ratio < 0.72) {
    const shearW = falling.w - overlapW;
    if (shearW > 2) {
      const shearX = fallLeft < prevLeft
        ? placedX - placedW / 2 - shearW / 2
        : placedX + placedW / 2 + shearW / 2;
      shearing = {
        x: shearX,
        y: towerTop - brickH,
        vy: -1.5,
        vx: (fallLeft < prevLeft ? -1 : 1) * 1.4,
        rot: 0,
        w: shearW,
        color: falling.color,
      };
    }
  }

  const impactY = towerTop;
  tower.push({ x: placedX, w: placedW, color: falling.color });
  height = tower.length - 1;
  towerTop -= brickH;

  spawnImpact(placedX, impactY, placedW, falling.color, isPerfect);
  const per = cfg.coins_per_brick || 1;

  if (isPerfect) {
    perfects++;
    combo++;
    bestCombo = Math.max(bestCombo, combo);
    score += 2 + Math.min(combo, MAX_COMBO);
    playPerfect();
    if (combo >= 2) playCombo(combo);
    const perfectText = combo >= 2 ? `PERFECT ×${Math.min(combo, MAX_COMBO)}` : 'PERFECT';
    const livePerfect = floats.find((f) => f.kind === 'perfect' && f.life > f.maxLife * 0.3);
    if (livePerfect) {
      livePerfect.text = perfectText;
      livePerfect.x = placedX;
      livePerfect.y = towerTop - 16;
      livePerfect.life = livePerfect.maxLife;
    } else {
      floats.push({
        kind: 'perfect', text: perfectText,
        x: placedX, y: towerTop - 16,
        vy: -1.05, life: 820, maxLife: 820,
        color: '#FFD166',
      });
    }
    shakeEnd = Date.now() + 90;
    haptic('medium');
  } else {
    combo = 0;
    score += 1;
    if (shearing) playMiss();
    else playPlace();
    shakeEnd = Date.now() + 40;
    haptic('light');
  }

  const coinSide = placedX > W * 0.66 ? -1 : 1;
  const coinX = placedX + coinSide * (placedW / 2 + 16);
  const coinY = towerTop + brickH * 0.55;
  const liveCoin = floats.find((f) => f.kind === 'coin' && f.life > f.maxLife * 0.25);
  if (liveCoin) {
    liveCoin.value = (liveCoin.value || per) + per;
    liveCoin.text = `+${liveCoin.value}`;
    liveCoin.x = coinX;
    liveCoin.y = coinY;
    liveCoin.life = liveCoin.maxLife;
  } else {
    floats.push({
      kind: 'coin', value: per, text: `+${per}`,
      x: coinX, y: coinY,
      vy: -0.9, life: 640, maxLife: 640,
      color: '#FFE7A8', small: true,
    });
  }

  const newBest = !bestBeaten && bestAtStart > 0 && height > bestAtStart;
  if (newBest) {
    bestBeaten = true;
    page.bestChip.classList.remove('show');
  }
  if (height % 10 === 0 || newBest) {
    if (height % 10 === 0) {
      showMilestone(String(height), newBest ? 'FLOORS · NEW BEST' : 'FLOORS');
    } else {
      showMilestone('NEW BEST', `PERSONAL RECORD ${bestAtStart}`);
    }
  }

  updateHud(true);
  moveSpeed = Math.min(MAX_SPEED, INITIAL_SPEED + height * SPEED_STEP);
  brickW = placedW;

  falling = null;
  state = 'PLAYING';
  spawnBrick();
}

function onMiss() {
  state = 'GAME_OVER';
  playGameOver();
  haptic('heavy');
  if (falling) { falling.vy = 2; falling.vx = 0; }
  page.hint.classList.remove('show');
  page.combo.classList.remove('show');
  const gen = viewGen;
  missTimer = setTimeout(() => {
    missTimer = null;
    if (viewGen !== gen) return;
    finishRun(gen);
  }, 1150);
}

async function finishRun(gen) {
  if (runClaimed || !sessionToken) { showResultScreen(); return; }
  state = 'RESULT';
  showLoading('Counting your bricks');
  await claimRun();
  if (viewGen !== gen) return;
  if (exitAfterClaim) { toastResultAndExit(gen); return; }
  showResultScreen();
}

async function claimRun() {
  if (runClaimed) return gameResult;
  if (!sessionToken) return null;
  const token = sessionToken;
  try {
    const r = await api.post('/brickstacker/result',
      { token, height, score }, { timeout: 15000 });
    gameResult = r;
    runClaimed = true;
    store.refreshMe();
  } catch (e) {
    gameResult = {
      coins_won: 0, balance_after: 0,
      best_height: Math.max(bestAtStart, height),
      is_new_best: height > bestAtStart,
      error: e.message,
    };
  }
  return gameResult;
}

function submitInBackground(token, h, s) {
  if (!token) return;
  api.post('/brickstacker/result', { token, height: h, score: s }, { timeout: 15000 })
    .then(() => store.refreshMe())
    .catch(() => {});
}
/* ----------------------------- HUD -------------------------------- */
function updateHud(animate) {
  if (!page.heightVal) return;
  const per = cfg ? (cfg.coins_per_brick || 1) : 1;
  page.heightVal.textContent = String(height);
  page.coinsVal.textContent = `+${height * per}`;
  page.scoreVal.textContent = String(score);
  if (animate) { pop(page.heightVal); pop(page.scoreVal); pop(page.coinsVal); }

  const active = state === 'PLAYING' || state === 'LANDING';
  const showCombo = combo >= 2 && active;
  page.combo.classList.toggle('show', showCombo);
  if (showCombo) page.combo.querySelector('b').textContent = `×${Math.min(combo, MAX_COMBO)}`;

  const showBest = bestAtStart > 0 && !bestBeaten && state !== 'IDLE';
  page.bestChip.classList.toggle('show', showBest);
  page.hint.classList.toggle('show', active && height < 3);
}

function pop(node) {
  if (!node) return;
  node.classList.remove('bs-pop');
  void node.offsetWidth;
  node.classList.add('bs-pop');
}

function showMilestone(title, sub) {
  if (!page.milestone) return;
  page.milestone.innerHTML = '';
  page.milestone.append(el('b', { text: title }), el('span', { text: sub }));
  page.milestone.classList.remove('show');
  void page.milestone.offsetWidth;
  page.milestone.classList.add('show');
  clearTimeout(milestoneTimer);
  milestoneTimer = setTimeout(() => {
    if (page.milestone) page.milestone.classList.remove('show');
  }, 1650);
}

/* --------------------------- overlays ----------------------------- */
function clearOverlay() {
  if (!page.overlay) return;
  page.overlay.classList.remove('bs-visible');
  page.overlay.innerHTML = '';
  page.overlay.dataset.mode = '';
}

function showLoading(text) {
  if (!page.overlay) return;
  page.overlay.dataset.mode = 'loading';
  page.overlay.classList.add('bs-visible');
  page.overlay.innerHTML = '';
  page.overlay.append(el('div', { class: 'bs-loading' },
    el('div', { class: 'bs-spinner' }),
    el('p', { text })));
}

let pausedFrom = 'PLAYING';

function showPause() {
  if (state !== 'PLAYING' && state !== 'LANDING') return;
  pausedFrom = state;
  state = 'PAUSED';
  updateHud();
  const per = cfg.coins_per_brick || 1;
  const coins = height * per;
  page.overlay.dataset.mode = 'pause';
  page.overlay.classList.add('bs-visible');
  page.overlay.innerHTML = '';
  page.overlay.append(el('div', { class: 'bs-pause-card' },
    el('div', { class: 'bs-pause-kicker' }, el('span', { class: 'bs-kicker-dot' }), 'RUN PAUSED'),
    el('h2', { class: 'bs-pause-title', text: 'TAKE A BREATH' }),
    el('p', { class: 'bs-pause-sub', text: 'The crane is holding your brick.' }),
    el('div', { class: 'bs-pause-stats' },
      el('div', {}, el('span', { text: 'FLOORS' }), el('b', { text: String(height) })),
      el('div', {}, el('span', { text: 'COINS' }), el('b', { class: 'gold', text: `+${coins}` }))),
    el('button', { class: 'bs-btn bs-btn-primary', onclick: resumeGame }, 'RESUME'),
    el('button', { class: 'bs-btn bs-btn-ghost bs-btn-danger', onclick: endRunAndClaim },
      'END RUN & CLAIM'),
    el('div', { class: 'bs-pause-note', text: `${height} floor${height === 1 ? '' : 's'} will be submitted instantly` }),
  ));
}

function resumeGame() {
  if (state !== 'PAUSED') return;
  state = pausedFrom || 'PLAYING';
  lastTime = performance.now();
  clearOverlay();
  updateHud();
}

async function endRunAndClaim() {
  if (!sessionToken) { exitToArcade(); return; }
  exitAfterClaim = true;
  state = 'RESULT';
  clearTimeout(missTimer);
  showLoading('Claiming your coins');
  const gen = viewGen;
  await claimRun();
  if (viewGen !== gen) return;
  toastResultAndExit(gen);
}

function toastResultAndExit(gen) {
  const r = gameResult;
  if (r && !r.error) toast(`+${fmt(r.coins_won)} coins claimed`, 'success');
  else if (r && r.error) toast(r.error, 'error');
  setTimeout(() => { if (viewGen === gen) exitToArcade(); }, 650);
}

function showResultScreen() {
  if (!page.overlay) return;
  const r = gameResult || {};
  const isNew = !!r.is_new_best && !r.error;
  const rank = rankFor(height);
  const per = cfg ? (cfg.coins_per_brick || 1) : 1;
  const coinsWon = r.error ? 0 : (r.coins_won ?? height * per);
  const best = Number(r.best_height || Math.max(bestAtStart, height)) || height;
  const pct = best > 0 ? Math.min(100, Math.round((height / best) * 100)) : 100;

  page.overlay.dataset.mode = 'result';
  page.overlay.classList.add('bs-visible');
  page.overlay.innerHTML = '';

  const card = el('div', { class: 'bs-res-card' + (isNew ? ' is-best' : '') },
    el('div', { class: 'bs-res-kicker' }, 'RUN REPORT'),
    el('div', { class: 'bs-res-medal' + (isNew ? ' is-best' : '') },
      icon(isNew ? 'crown' : 'trophy')),
    el('div', { class: 'bs-res-rank', text: rank }),
    el('div', { class: 'bs-res-height' },
      el('b', { text: String(height) }),
      el('i', { text: 'FLOORS' })),
    el('div', { class: 'bs-res-stats' },
      resStat('SCORE', String(score)),
      resStat('PERFECTS', String(perfects)),
      resStat('BEST COMBO', comboBestText())),
    r.error
      ? el('div', { class: 'bs-res-err', text: `Reward pending · ${r.error}` })
      : el('div', { class: 'bs-res-coins' },
          el('span', { class: 'bs-coin-dot lg' }),
          el('div', { class: 'bs-res-coins-txt' },
            el('b', { text: `+${fmt(coinsWon)}` }),
            el('span', { text: `coins · balance ${fmt(r.balance_after ?? 0)}` }))),
    el('div', { class: 'bs-res-bestline' },
      el('div', { class: 'bs-res-besthead' },
        el('span', { text: isNew ? 'RECORD PROGRESS' : 'PERSONAL BEST' }),
        el('b', { text: isNew ? `${height} FLOORS` : `${best} FLOORS` })),
      el('div', { class: 'bs-res-track' },
        el('i', { style: `width:${isNew ? 100 : pct}%` }))),
    el('div', { class: 'bs-res-buttons' },
      r.error
        ? el('button', { class: 'bs-btn bs-btn-primary', onclick: retryClaim }, 'RETRY CLAIM')
        : el('button', { class: 'bs-btn bs-btn-primary', onclick: replay },
            icon('zap'), cfg && cfg.cost > 0 ? `PLAY AGAIN · ${fmt(cfg.cost)}` : 'PLAY AGAIN'),
      el('button', { class: 'bs-btn bs-btn-ghost', onclick: exitToArcade }, 'BACK TO ARCADE')),
  );

  if (isNew) addConfetti(card);
  page.overlay.append(el('div', { class: 'bs-result' }, card));
  updateHud();
}

function resStat(label, val) {
  return el('div', { class: 'bs-res-stat' },
    el('span', { text: label }), el('b', { text: val }));
}

function comboBestText() {
  return bestCombo >= 2 ? `×${bestCombo}` : '—';
}

async function retryClaim() {
  showLoading('Retrying claim');
  const gen = viewGen;
  await claimRun();
  if (viewGen !== gen) return;
  showResultScreen();
}

function replay() {
  haptic('medium');
  const gen = viewGen;
  api.get('/brickstacker/config').then((fresh) => {
    if (viewGen !== gen) return;
    if (fresh.cost > 0 && fresh.balance < fresh.cost) {
      toast(`Need ${fmt(fresh.cost - fresh.balance)} more coins`, 'error');
      return;
    }
    cfg = fresh;
    startGame();
  }).catch((e) => toast(e.message, 'error'));
}

function addConfetti(card) {
  const colors = ['#FFC857', '#E85D4A', '#3D8BFF', '#35C77E', '#9B6BFF', '#F08A3C'];
  for (let i = 0; i < 18; i++) {
    card.append(el('i', {
      class: 'bs-confetti',
      style: `left:${5 + Math.random() * 90}%;background:${colors[i % colors.length]};`
        + `animation-delay:${(Math.random() * 0.5).toFixed(2)}s;`
        + `animation-duration:${(1.4 + Math.random() * 0.9).toFixed(2)}s`,
    }));
  }
}

function rankFor(h) {
  return (RANKS.find((r) => h >= r.min) || RANKS[RANKS.length - 1]).name;
}

/* ---------------------------- navigation -------------------------- */
function onBack() {
  if (state === 'PAUSED') { resumeGame(); return; }
  if (state === 'PLAYING' || state === 'LANDING') { showPause(); return; }
  exitToArcade();
}

function onPause() {
  if (state === 'PAUSED') resumeGame();
  else if (state === 'PLAYING' || state === 'LANDING') showPause();
}

function exitToArcade() {
  haptic('light');
  navigate('/spin');
}

function onKeyDown(e) {
  if (e.code === 'Space' || e.code === 'Enter') {
    e.preventDefault();
    if (state === 'PLAYING') dropBrick();
    return;
  }
  if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
    e.preventDefault();
    onPause();
  }
}

function onVisibility() {
  if (document.hidden && (state === 'PLAYING' || state === 'LANDING')) showPause();
}

/* --------------------------- canvas setup ------------------------- */
function initCanvas() {
  dpr = window.devicePixelRatio || 1;
  onResize();
  window.addEventListener('resize', onResize);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('visibilitychange', onVisibility);
  page.canvas.addEventListener('pointerdown', onPointer);
  requestAnimationFrame(onResize);
}

function onPointer(e) {
  if (e && e.cancelable) e.preventDefault();
  if (state === 'PLAYING') dropBrick();
}

function onResize() {
  if (!page.canvas) return;
  const rect = page.canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  dpr = window.devicePixelRatio || 1;
  const prevBaseY = baseY;
  W = rect.width;
  H = rect.height;
  page.canvas.width = Math.round(W * dpr);
  page.canvas.height = Math.round(H * dpr);
  ctx2d = page.canvas.getContext('2d');
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  baseY = H - 50;
  const dy = baseY - prevBaseY;
  if (dy !== 0 && tower.length) {
    towerTop += dy;
    if (falling) falling.y += dy;
    if (shearing) shearing.y += dy;
    if (topBrick) topBrick.y += dy;
    if (demoBrick) demoBrick.y += dy;
    if (demoFalling) demoFalling.y += dy;
    for (const p of particles) p.y += dy;
    for (const f of floats) f.y += dy;
  }
  if (!state || state === 'IDLE') brickH = Math.max(22, Math.min(30, W * 0.066));
  buildStars();
  buildCity();
  bgGradKey = '';
  gradCache.clear();
}

function buildStars() {
  stars = [];
  const n = Math.max(20, Math.round((W * H) / 9000));
  for (let i = 0; i < n; i++) {
    stars.push({
      x: Math.random() * W,
      y: Math.random() * H * 0.72,
      r: 0.5 + Math.random() * 1.2,
      a: 0.15 + Math.random() * 0.45,
      ph: Math.random() * Math.PI * 2,
      sp: 0.4 + Math.random(),
    });
  }
  clouds = [];
  for (let i = 0; i < 3; i++) {
    clouds.push({
      x: Math.random() * W,
      y: H * (0.2 + Math.random() * 0.28),
      w: W * (0.32 + Math.random() * 0.26),
      h: 8 + Math.random() * 8,
      a: 0.022 + Math.random() * 0.022,
      sp: 0.0015 + Math.random() * 0.0025,
    });
  }
}

function buildCity() {
  if (!W || !H) return;
  cityCanvas = document.createElement('canvas');
  cityCanvas.width = Math.round(W * dpr);
  cityCanvas.height = Math.round(H * dpr);
  const c = cityCanvas.getContext('2d');
  c.scale(dpr, dpr);
  drawCityLayer(c, 'rgba(17,27,46,.92)', 'rgba(255,205,140,.34)', 0.30, 0.10, 0.20);
  drawCityLayer(c, 'rgba(9,15,28,.96)', 'rgba(255,210,150,.48)', 0.55, 0.05, 0.13);
}

function drawCityLayer(c, color, win, litChance, minH, maxH) {
  let x = -30;
  while (x < W + 40) {
    const w = 20 + Math.random() * 48;
    const h = H * (minH + Math.random() * (maxH - minH));
    const top = H - h + 16;
    c.fillStyle = color;
    c.fillRect(x, top, w, h);
    if (Math.random() > 0.65) {
      c.fillStyle = color;
      c.fillRect(x + w * 0.3, top - 10 - Math.random() * 16, 2, 22);
    }
    const cols = Math.max(1, Math.floor((w - 8) / 8));
    const rows = Math.max(1, Math.floor((h - 10) / 11));
    withAlpha(c, win, () => {
      for (let r = 0; r < rows; r++) {
        for (let col = 0; col < cols; col++) {
          if (Math.random() > litChance) continue;
          c.globalAlpha = 0.35 + Math.random() * 0.6;
          c.fillRect(x + 4 + col * 8, top + 7 + r * 11, 2.6, 3.6);
        }
      }
    });
    x += w + 3 + Math.random() * 9;
  }
}

function withAlpha(c, color, fn) {
  c.save();
  c.fillStyle = color;
  fn();
  c.restore();
}
/* ---------------------------- rendering --------------------------- */
function renderFrame(t) {
  if (!ctx2d) return;
  drawBackground(t || 0);
  ctx2d.save();
  ctx2d.translate(shakeAmount, scroll);
  drawRuler();
  if (state !== 'IDLE') drawCraneRail();
  drawBestMarker();
  drawTower();
  if (topBrick && state === 'PLAYING') drawGuide();
  drawShearing();
  drawFalling();
  drawDemoBricks();
  if (topBrick && (state === 'PLAYING' || state === 'COUNTDOWN' || state === 'PAUSED')) {
    drawCable(topBrick, true);
    drawBrick(topBrick.x, topBrick.y, topBrick.w, brickH, topBrick.color);
  }
  drawParticles();
  drawFloats();
  ctx2d.restore();
  drawVignette();
}

function drawBackground(t) {
  const hue = 222 + Math.min(height * 1.1, 70);
  const key = `${Math.round(hue)}-${W}x${H}`;
  if (key !== bgGradKey || !bgGrad) {
    bgGrad = ctx2d.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, `hsl(${hue}, 46%, 12%)`);
    bgGrad.addColorStop(0.52, `hsl(${hue}, 42%, 8%)`);
    bgGrad.addColorStop(1, `hsl(${hue}, 38%, 5%)`);

    bgHorizon = ctx2d.createRadialGradient(W / 2, H * 1.02, 0, W / 2, H * 1.02, H * 0.62);
    bgHorizon.addColorStop(0, 'rgba(255,148,84,0.16)');
    bgHorizon.addColorStop(0.5, 'rgba(255,148,84,0.06)');
    bgHorizon.addColorStop(1, 'rgba(255,148,84,0)');

    bgVignette = ctx2d.createLinearGradient(0, 0, 0, H);
    bgVignette.addColorStop(0, 'rgba(5,9,18,0.64)');
    bgVignette.addColorStop(0.16, 'rgba(5,9,18,0)');
    bgVignette.addColorStop(0.68, 'rgba(5,9,18,0)');
    bgVignette.addColorStop(1, 'rgba(4,7,14,0.72)');

    moonGlow = ctx2d.createRadialGradient(W * 0.76, H * 0.13, 8, W * 0.76, H * 0.13, 92);
    moonGlow.addColorStop(0, 'rgba(255,226,168,0.30)');
    moonGlow.addColorStop(0.45, 'rgba(255,214,150,0.09)');
    moonGlow.addColorStop(1, 'rgba(255,214,150,0)');

    bgGradKey = key;
  }

  ctx2d.fillStyle = bgGrad;
  ctx2d.fillRect(0, 0, W, H);

  ctx2d.fillStyle = '#fff';
  for (const s of stars) {
    const tw = 0.62 + 0.38 * Math.sin(t * 0.0016 * s.sp + s.ph);
    ctx2d.globalAlpha = s.a * tw;
    ctx2d.beginPath();
    ctx2d.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx2d.fill();
  }
  ctx2d.globalAlpha = 1;

  // soft night clouds
  ctx2d.fillStyle = '#C3D6F2';
  for (const c of clouds) {
    const cx = ((c.x + t * c.sp) % (W + c.w * 2)) - c.w;
    ctx2d.globalAlpha = c.a;
    for (let j = 0; j < 3; j++) {
      ctx2d.beginPath();
      ctx2d.ellipse(cx + (j - 1) * c.w * 0.3, c.y + (j === 1 ? 3 : 0),
        c.w * 0.3, c.h * (j === 1 ? 0.8 : 1), 0, 0, Math.PI * 2);
      ctx2d.fill();
    }
  }
  ctx2d.globalAlpha = 1;

  // moon
  ctx2d.fillStyle = moonGlow;
  ctx2d.fillRect(W * 0.76 - 100, H * 0.13 - 100, 200, 200);
  const mx = W * 0.76;
  const my = H * 0.13;
  ctx2d.fillStyle = '#F6E7C4';
  ctx2d.beginPath();
  ctx2d.arc(mx, my, 27, 0, Math.PI * 2);
  ctx2d.fill();
  ctx2d.fillStyle = 'rgba(208,190,155,0.55)';
  ctx2d.beginPath(); ctx2d.arc(mx - 8, my - 5, 4.6, 0, Math.PI * 2); ctx2d.fill();
  ctx2d.beginPath(); ctx2d.arc(mx + 7, my + 6, 3.2, 0, Math.PI * 2); ctx2d.fill();
  ctx2d.beginPath(); ctx2d.arc(mx + 2, my - 11, 2.2, 0, Math.PI * 2); ctx2d.fill();

  ctx2d.fillStyle = bgHorizon;
  ctx2d.fillRect(0, H * 0.4, W, H * 0.6);

  if (cityCanvas) {
    const cy = Math.min(72, Math.max(0, scroll * 0.035));
    ctx2d.drawImage(cityCanvas, 0, cy, W, H);
  }
}

function drawVignette() {
  if (!bgVignette) return;
  ctx2d.fillStyle = bgVignette;
  ctx2d.fillRect(0, 0, W, H);
}

function drawRuler() {
  const i0 = Math.max(1, Math.floor((baseY - H + scroll) / brickH));
  const i1 = Math.floor((baseY + scroll) / brickH) + 1;
  ctx2d.save();
  ctx2d.textAlign = 'left';
  ctx2d.textBaseline = 'middle';
  ctx2d.font = '600 10px Manrope, sans-serif';
  for (let i = i0; i <= i1; i++) {
    const y = baseY - i * brickH;
    if (y < -scroll - 2 || y > H - scroll + 2) continue;
    const major = i % 5 === 0;
    ctx2d.globalAlpha = major ? 0.5 : 0.18;
    ctx2d.fillStyle = '#fff';
    ctx2d.fillRect(14, y, major ? 10 : 6, 1);
    if (major) {
      ctx2d.globalAlpha = 0.45;
      ctx2d.fillText(String(i), 28, y);
      ctx2d.globalAlpha = 0.05;
      ctx2d.strokeStyle = '#fff';
      ctx2d.lineWidth = 1;
      ctx2d.beginPath();
      ctx2d.moveTo(46, y);
      ctx2d.lineTo(W - 12, y);
      ctx2d.stroke();
    }
  }
  ctx2d.restore();
}

function drawBestMarker() {
  if (!bestAtStart || bestBeaten) return;
  const y = baseY - bestAtStart * brickH;
  if (y + scroll < -24 || y + scroll > H + 24) return;
  ctx2d.save();
  ctx2d.setLineDash([5, 6]);
  ctx2d.strokeStyle = 'rgba(255,200,87,0.35)';
  ctx2d.lineWidth = 1;
  ctx2d.beginPath();
  ctx2d.moveTo(48, y);
  ctx2d.lineTo(W - 12, y);
  ctx2d.stroke();
  ctx2d.setLineDash([]);

  const label = `BEST ${bestAtStart}`;
  ctx2d.font = '800 9px Manrope, sans-serif';
  const tw = ctx2d.measureText(label).width;
  ctx2d.fillStyle = 'rgba(255,200,87,0.13)';
  pathRound(ctx2d, W - 12 - tw - 16, y - 9, tw + 16, 18, 9);
  ctx2d.fill();
  ctx2d.fillStyle = '#FFC857';
  ctx2d.textAlign = 'center';
  ctx2d.textBaseline = 'middle';
  ctx2d.fillText(label, W - 12 - tw / 2 - 8, y);
  ctx2d.restore();
}

function drawGuide() {
  const b = topBrick;
  if (!b) return;
  const prev = tower[tower.length - 1];
  if (!prev) return;
  const ol = Math.max(prev.x - prev.w / 2, b.x - b.w / 2);
  const or = Math.min(prev.x + prev.w / 2, b.x + b.w / 2);
  const ow = Math.max(0, or - ol);
  const perfect = ow / b.w >= PERFECT_RATIO;

  ctx2d.save();
  if (ow > 0) {
    ctx2d.fillStyle = perfect ? 'rgba(120,255,190,0.20)' : 'rgba(255,255,255,0.09)';
    pathRound(ctx2d, ol, towerTop - 5, ow, 10, 3);
    ctx2d.fill();
    ctx2d.strokeStyle = perfect ? 'rgba(120,255,190,0.75)' : 'rgba(255,255,255,0.28)';
    ctx2d.lineWidth = 1;
    ctx2d.stroke();
  }
  ctx2d.restore();
}

function drawTower() {
  const n = tower.length;
  if (!n) return;
  const first = Math.max(0, Math.floor((baseY - (H - scroll)) / brickH) - 1);
  const last = Math.min(n - 1, Math.floor((baseY + scroll) / brickH));
  for (let i = first; i <= last; i++) {
    const b = tower[i];
    const y = baseY - (i + 1) * brickH;
    b.y = y;
    drawBrick(b.x, y, b.w, brickH, b.color);
  }
}

function drawDemoBricks() {
  if (state !== 'IDLE') return;
  if (demoFalling) drawBrick(demoFalling.x, demoFalling.y, demoFalling.w, brickH, demoFalling.color, 0.95);
  if (demoBrick) {
    drawCable(demoBrick, false);
    drawBrick(demoBrick.x, demoBrick.y, demoBrick.w, brickH, demoBrick.color);
  }
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((n >> 8) & 255) * f));
  const b = Math.min(255, Math.round((n & 255) * f));
  return `rgb(${r},${g},${b})`;
}

function drawBrick(x, y, w, h, color, alpha = 1, rot = 0) {
  ctx2d.save();
  ctx2d.globalAlpha = alpha;
  ctx2d.translate(x, y);
  if (rot) ctx2d.rotate(rot);
  const left = -w / 2;

  ctx2d.fillStyle = 'rgba(0,0,0,0.30)';
  pathRound(ctx2d, left + 1, 3, w, h, 4);
  ctx2d.fill();

  let g = gradCache.get(color);
  if (!g) {
    g = ctx2d.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, shade(color, 1.18));
    g.addColorStop(0.5, color);
    g.addColorStop(1, shade(color, 0.72));
    gradCache.set(color, g);
  }
  ctx2d.fillStyle = g;
  pathRound(ctx2d, left, 0, w, h, 4);
  ctx2d.fill();

  ctx2d.fillStyle = 'rgba(255,255,255,0.20)';
  pathRound(ctx2d, left + 1, 1, w - 2, Math.max(3, h * 0.22), 3);
  ctx2d.fill();

  ctx2d.fillStyle = 'rgba(0,0,0,0.16)';
  pathRound(ctx2d, left + 1, h * 0.74, w - 2, h * 0.23, 3);
  ctx2d.fill();

  ctx2d.fillStyle = 'rgba(0,0,0,0.16)';
  ctx2d.fillRect(left + w - 2.5, 3, 2.5, h - 6);
  ctx2d.fillStyle = 'rgba(255,255,255,0.09)';
  ctx2d.fillRect(left, 3, 2, h - 6);

  if (w > 48) {
    ctx2d.strokeStyle = 'rgba(0,0,0,0.10)';
    ctx2d.lineWidth = 1;
    ctx2d.beginPath();
    const seg = Math.max(2, Math.round(w / 38));
    for (let s = 1; s < seg; s++) {
      const sx = left + (w * s) / seg;
      ctx2d.moveTo(sx, 5);
      ctx2d.lineTo(sx, h - 5);
    }
    ctx2d.stroke();
  }

  ctx2d.strokeStyle = 'rgba(0,0,0,0.24)';
  ctx2d.lineWidth = 1;
  pathRound(ctx2d, left + 0.5, 0.5, w - 1, h - 1, 4);
  ctx2d.stroke();

  if (h >= 20 && w >= 34) {
    ctx2d.fillStyle = shade(color, 1.22);
    const studs = Math.max(2, Math.floor(w / 46));
    const gap = w / studs;
    for (let s = 0; s < studs; s++) {
      const sx = left + gap * (s + 0.5);
      pathRound(ctx2d, sx - 4, -2.5, 8, 4.5, 2);
      ctx2d.fill();
    }
  }
  ctx2d.restore();
}

function pathRound(c, x, y, w, h, r) {
  c.beginPath();
  if (c.roundRect) { c.roundRect(x, y, w, h, r); return; }
  const rr = Math.min(r, w / 2, h / 2);
  c.moveTo(x + rr, y);
  c.lineTo(x + w - rr, y);
  c.quadraticCurveTo(x + w, y, x + w, y + rr);
  c.lineTo(x + w, y + h - rr);
  c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  c.lineTo(x + rr, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - rr);
  c.lineTo(x, y + rr);
  c.quadraticCurveTo(x, y, x + rr, y);
  c.closePath();
}

function craneRailScreenY(b) {
  const fallback = H * RAIL_RATIO;
  if (!b) return Math.max(8, fallback);
  return Math.max(8, Math.min(fallback, b.y + scroll - 88));
}

function drawCraneRail() {
  const b = topBrick || falling;
  const y = craneRailScreenY(b) - scroll;
  const tx = b ? b.x : W / 2;

  ctx2d.fillStyle = 'rgba(14, 22, 37, 0.88)';
  ctx2d.fillRect(0, y, W, 4);
  ctx2d.fillStyle = 'rgba(158, 186, 224, 0.16)';
  ctx2d.fillRect(0, y, W, 1);

  ctx2d.strokeStyle = 'rgba(130, 158, 198, 0.10)';
  ctx2d.lineWidth = 1;
  ctx2d.beginPath();
  for (let gx = -10; gx < W + 10; gx += 24) {
    ctx2d.moveTo(gx, y + 4);
    ctx2d.lineTo(gx + 9, y + 12);
  }
  ctx2d.stroke();

  ctx2d.fillStyle = 'rgba(158, 186, 224, 0.18)';
  ctx2d.fillRect(0, y - 3, 4, 10);
  ctx2d.fillRect(W - 4, y - 3, 4, 10);

  ctx2d.fillStyle = '#26364F';
  pathRound(ctx2d, tx - 13, y + 2, 26, 9, 3);
  ctx2d.fill();
  ctx2d.fillStyle = '#FFC857';
  ctx2d.fillRect(tx - 3, y + 5, 6, 3);
  ctx2d.fillStyle = 'rgba(190, 210, 235, 0.55)';
  ctx2d.beginPath();
  ctx2d.arc(tx - 8, y + 2.5, 2, 0, Math.PI * 2);
  ctx2d.arc(tx + 8, y + 2.5, 2, 0, Math.PI * 2);
  ctx2d.fill();
}

function drawCable(b, useRail) {
  const topY = useRail ? craneRailScreenY(b) - scroll + 11 : -scroll - 10;
  ctx2d.save();
  ctx2d.strokeStyle = 'rgba(210,222,240,0.20)';
  ctx2d.lineWidth = 1.4;
  ctx2d.beginPath();
  ctx2d.moveTo(b.x, topY);
  ctx2d.lineTo(b.x, b.y - 15);
  ctx2d.stroke();

  ctx2d.fillStyle = '#31405A';
  pathRound(ctx2d, b.x - 10, b.y - 18, 20, 8, 3);
  ctx2d.fill();
  ctx2d.fillStyle = '#FFC857';
  ctx2d.fillRect(b.x - 2, b.y - 16, 4, 3);

  ctx2d.strokeStyle = 'rgba(220,230,245,0.55)';
  ctx2d.lineWidth = 2;
  ctx2d.beginPath();
  ctx2d.moveTo(b.x - 7, b.y - 10);
  ctx2d.lineTo(b.x - 7, b.y - 3);
  ctx2d.moveTo(b.x + 7, b.y - 10);
  ctx2d.lineTo(b.x + 7, b.y - 3);
  ctx2d.stroke();
  ctx2d.restore();
}

function drawFalling() {
  if (!falling) return;
  drawBrick(falling.x, falling.y, falling.w, brickH, falling.color);
}

function drawShearing() {
  if (!shearing) return;
  drawBrick(shearing.x, shearing.y, shearing.w, brickH, shearing.color, 0.8, shearing.rot);
}

function drawParticles() {
  for (const p of particles) {
    const alpha = Math.max(0, p.life / p.maxLife);
    ctx2d.globalAlpha = alpha * 0.85;
    ctx2d.fillStyle = p.color;
    ctx2d.beginPath();
    ctx2d.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx2d.fill();
  }
  ctx2d.globalAlpha = 1;
}

function drawFloats() {
  for (const f of floats) {
    const alpha = Math.max(0, f.life / f.maxLife);
    const scale = 1 + (1 - alpha) * 0.18;
    const size = Math.round((f.small ? 13 : 18) * scale);
    ctx2d.globalAlpha = Math.min(1, alpha * 1.4);
    ctx2d.fillStyle = f.color;
    ctx2d.font = `800 ${size}px Manrope, sans-serif`;
    ctx2d.textAlign = 'center';
    ctx2d.textBaseline = 'middle';
    ctx2d.shadowColor = 'rgba(0, 0, 0, 0.6)';
    ctx2d.shadowBlur = 8;
    ctx2d.lineWidth = f.small ? 2.5 : 3.5;
    ctx2d.strokeStyle = 'rgba(14, 9, 4, 0.55)';
    ctx2d.strokeText(f.text, f.x, f.y);
    ctx2d.fillText(f.text, f.x, f.y);
    ctx2d.shadowBlur = 0;
  }
  ctx2d.globalAlpha = 1;
}

function spawnImpact(x, y, w, color, perfect) {
  flashes.push({ x, y, w, life: FLASH_LIFE, maxLife: FLASH_LIFE });
  spawnParticles(x, y, color, perfect ? 14 : 8);
  if (perfect) spawnParticles(x, y, '#FFD166', 8);
}

function spawnParticles(x, y, color, count) {
  for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
    const dir = Math.random() < 0.5 ? -1 : 1;
    particles.push({
      x: x + (Math.random() - 0.5) * 10,
      y: y - Math.random() * 4,
      vx: dir * (1 + Math.random() * 4),
      vy: -Math.random() * 2.5,
      r: Math.random() * 2.5 + 1,
      color,
      life: PARTICLE_LIFE,
      maxLife: PARTICLE_LIFE,
    });
  }
}

/* ---------------------------- teardown ---------------------------- */
function teardown() {
  viewGen++;
  cancelAnimationFrame(raf);
  raf = 0;
  clearTimeout(countdownTimer); countdownTimer = null;
  clearTimeout(missTimer); missTimer = null;
  clearTimeout(milestoneTimer); milestoneTimer = null;

  window.removeEventListener('resize', onResize);
  document.removeEventListener('keydown', onKeyDown);
  document.removeEventListener('visibilitychange', onVisibility);
  if (page.canvas) page.canvas.removeEventListener('pointerdown', onPointer);

  if (sessionToken && !runClaimed && height > 0
      && (state === 'PLAYING' || state === 'LANDING' || state === 'PAUSED'
          || state === 'COUNTDOWN' || state === 'GAME_OVER' || state === 'RESULT')) {
    const t = sessionToken;
    const h = height;
    const s = score;
    sessionToken = null;
    submitInBackground(t, h, s);
  }
  sessionToken = null;
  state = 'IDLE';
  starting = false;
  gameResult = null;
  runClaimed = false;
  exitAfterClaim = false;
  cfg = null;
  bestAtStart = 0;
  bestBeaten = false;
  tower = [];
  topBrick = null;
  falling = null;
  shearing = null;
  particles = [];
  flashes = [];
  floats = [];
  stars = [];
  demoBrick = null;
  demoFalling = null;
  demoRebuildAt = 0;
  cityCanvas = null;
  bgGrad = null;
  bgVignette = null;
  bgHorizon = null;
  moonGlow = null;
  bgGradKey = '';
  gradCache.clear();
  page = {};
  restoreChrome();
}

function restoreChrome() {
  requestAnimationFrame(() => {
    const topbar = document.getElementById('topbar');
    const tabbar = document.getElementById('tabbar');
    if (topbar) topbar.style.display = '';
    if (tabbar) tabbar.style.display = '';
  });
}
