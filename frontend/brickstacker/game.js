/* Brick Stacker — Canvas game engine.
   Self-contained module: physics, rendering, particles, camera, scoring. */
import { api } from '../js/api.js';
import { el, icon, fmt, toast, openSheet } from '../js/ui.js';
import { navigate, onCleanup } from '../js/router.js';
import { haptic } from '../js/tg.js';
import { playPlace, playPerfect, playMiss, playCombo, playDrop, playGameOver,
         toggleMute, isMuted } from './sounds.js';

/* ── constants ── */
const BRICK_COLORS = [
  '#E74C3C', '#3498DB', '#2ECC71', '#F1C40F',
  '#9B59B6', '#E67E22', '#1ABC9C', '#FF6B81',
];
const TOLERANCE = 0.18;          /* overlap below this = miss */
const PERFECT_THRESHOLD = 0.95;  /* overlap above this = perfect */
const MIN_BRICK_RATIO = 0.25;    /* min brick width as fraction of playfield */
const SPEED_STEP = 0.18;         /* px/frame speed increase per brick */
const WIDTH_STEP = 0.008;        /* brick width decrease per brick */
const INITIAL_SPEED = 2.5;
const INITIAL_WIDTH_RATIO = 0.78;
const GRAVITY = 0.6;
const MAX_FALL_SPEED = 18;
const CAMERA_LERP = 0.07;
const SHAKE_DURATION = 70;
const PARTICLE_LIFE = 300;
const MAX_PARTICLES = 40;

/* ── state ── */
let state = 'IDLE';  /* IDLE | COUNTDOWN | PLAYING | LANDING | GAME_OVER | RESULT */
let canvas, ctx2d, dpr;
let W, H;            /* canvas logical size */
let raf = 0;
let lastTime = 0;

/* game objects */
let tower = [];       /* { x, w, color } — each placed brick */
let topBrick = null;  /* current brick at top */
let holderX = 0;      /* holder horizontal position */
let moveDir = 1;      /* 1=right, -1=left */
let moveSpeed = 0;
let brickW = 0;       /* current brick width in px */
let brickH = 0;       /* brick height in px */
let baseY = 0;        /* Y of the base platform */
let towerTop = 0;     /* Y of tower's top surface */
let score = 0;
let height = 0;
let combo = 0;

/* falling brick state */
let falling = null;   /* { x, y, vy, color, w } or null */
let shearing = null;  /* { x, y, vy, w, color } — piece falling off */

/* camera */
let camY = 0;
let targetCamY = 0;
let shakeEnd = 0;
let shakeAmount = 0;

/* particles */
let particles = [];

/* floating texts */
let floats = [];      /* { text, x, y, vy, life, maxLife, color } */

/* holder */
let holderOpen = 0;   /* 0 = closed, 1 = fully open */

/* result */
let gameResult = null; /* { coins_won, balance_after, best_height, is_new_best } */
let sessionToken = null;

/* UI elements */
let headerEl, scoreEl, canvasEl, muteBtn, overlayEl;
let containerRef = null;

/* ── entry point ── */
export async function render(container) {
  containerRef = container;
  container.classList.add('bs-page');

  /* hide global topbar/tabbar */
  const topbar = document.getElementById('topbar');
  const tabbar = document.getElementById('tabbar');
  if (topbar) topbar.style.display = 'none';
  if (tabbar) tabbar.style.display = 'none';

  /* game header */
  headerEl = el('div', { class: 'bs-header' },
    el('button', { class: 'bs-hdr-btn', 'aria-label': 'Back', onclick: exitGame }, icon('back')),
    el('div', { class: 'bs-hdr-title' }, 'BRICK STACKER'),
    el('div', { class: 'bs-hdr-score-wrap' },
      el('span', { class: 'bs-hdr-score-label', text: 'SCORE' }),
      el('span', { class: 'bs-hdr-score', text: '0' }),
    ),
    el('button', { class: 'bs-hdr-btn bs-mute-btn', 'aria-label': 'Mute', onclick: () => {
      const m = toggleMute();
      muteBtn.innerHTML = m ? icon('lock') : icon('settings');
      haptic();
    } }, icon('settings')),
  );
  scoreEl = headerEl.querySelector('.bs-hdr-score');
  muteBtn = headerEl.querySelector('.bs-mute-btn');
  if (isMuted()) muteBtn.innerHTML = icon('lock');

  /* canvas */
  canvasEl = document.createElement('canvas');
  canvasEl.className = 'bs-canvas';

  /* overlay (idle/result) */
  overlayEl = el('div', { class: 'bs-overlay' });

  container.append(headerEl, canvasEl, overlayEl);

  /* fetch config */
  let cfg;
  try {
    cfg = await api.get('/brickstacker/config');
  } catch (e) {
    container.innerHTML = '';
    container.append(el('p', { class: 'muted center mt-20', text: e.message }));
    restoreTopbarTabbar();
    return;
  }

  initCanvas();
  showIdle(cfg);

  onCleanup(() => {
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onKeyDown);
    canvasEl.removeEventListener('pointerdown', onPointer);
  });
}

/* ── canvas init ── */
function initCanvas() {
  dpr = window.devicePixelRatio || 1;
  /* wait a frame for layout to settle before measuring */
  requestAnimationFrame(() => {
    onResize();
    /* draw a blank frame so the canvas isn't empty during idle */
    ctx2d.clearRect(0, 0, W, H);
  });
  window.addEventListener('resize', onResize);
  document.addEventListener('keydown', onKeyDown);
  canvasEl.addEventListener('pointerdown', onPointer);
}

function onResize() {
  const rect = canvasEl.getBoundingClientRect();
  W = rect.width;
  H = rect.height;
  canvasEl.width = W * dpr;
  canvasEl.height = H * dpr;
  ctx2d = canvasEl.getContext('2d');
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  baseY = H - 50;
}

function onKeyDown(e) {
  if (e.code === 'Space' || e.code === 'Enter') {
    e.preventDefault();
    onPointer();
  }
}

function onPointer() {
  if (state === 'IDLE' || state === 'COUNTDOWN') return;
  if (state === 'PLAYING') {
    dropBrick();
  }
}

/* ── screens ── */
function showIdle(cfg) {
  state = 'IDLE';
  overlayEl.innerHTML = '';
  overlayEl.classList.add('bs-visible');

  const canPlay = cfg.balance >= cfg.cost;
  const bestLine = cfg.best_height > 0
    ? el('div', { class: 'bs-idle-best' }, `BEST: ${cfg.best_height} bricks`)
    : null;

  overlayEl.append(
    el('div', { class: 'bs-idle' },
      el('div', { class: 'bs-idle-icon' }, '🧱'),
      el('div', { class: 'bs-idle-title', text: 'BRICK STACKER' }),
      el('div', { class: 'bs-idle-sub' }, 'Stack as high as you can!'),
      bestLine,
      el('div', { class: 'bs-idle-cost' },
        el('span', { class: 'bs-coin-dot' }),
        el('span', { text: `${fmt(cfg.cost)} COINS` }),
      ),
      canPlay
        ? el('button', { class: 'btn btn-primary btn-block bs-play-btn', onclick: () => startGame(cfg) },
            icon('zap'), 'PLAY')
        : el('div', { class: 'bs-idle-err', text: 'Not enough coins' }),
      el('button', { class: 'btn btn-ghost btn-block bs-exit-btn', onclick: exitGame }, 'EXIT'),
    )
  );
}

function startGame(cfg) {
  haptic('medium');
  api.post('/brickstacker/start').then(r => {
    sessionToken = r.token;
    overlayEl.classList.remove('bs-visible');
    overlayEl.innerHTML = '';
    resetGame();
    state = 'COUNTDOWN';
    countdown(3);
  }).catch(e => {
    toast(e.message, 'error');
  });
}

function resetGame() {
  tower = [];
  falling = null;
  shearing = null;
  particles = [];
  floats = [];
  score = 0;
  height = 0;
  combo = 0;
  camY = 0;
  targetCamY = 0;
  shakeEnd = 0;
  holderOpen = 0;
  gameResult = null;
  scoreEl.textContent = '0';

  /* brick sizing */
  brickH = Math.max(22, Math.min(34, W * 0.07));
  moveSpeed = INITIAL_SPEED;
  brickW = W * INITIAL_WIDTH_RATIO;

  /* base platform */
  tower.push({ x: W / 2, w: W * 0.55, color: '#5D6D7E' });
  towerTop = baseY;

  /* spawn first brick above screen */
  spawnBrick();
}

function spawnBrick() {
  const w = Math.max(W * MIN_BRICK_RATIO, brickW);
  brickW = w;
  const x = W / 2;
  const y = towerTop - H - brickH;  /* start above viewport */
  const color = BRICK_COLORS[height % BRICK_COLORS.length];
  topBrick = { x, y, w, color };
  moveDir = Math.random() > 0.5 ? 1 : -1;
  holderX = x;
  holderOpen = 0;
}

function countdown(n) {
  if (n <= 0) {
    overlayEl.classList.remove('bs-visible');
    overlayEl.innerHTML = '';
    state = 'PLAYING';
    lastTime = performance.now();
    raf = requestAnimationFrame(loop);
    return;
  }
  overlayEl.innerHTML = '';
  overlayEl.classList.add('bs-visible');
  overlayEl.append(
    el('div', { class: 'bs-countdown' }, String(n))
  );
  haptic('light');
  setTimeout(() => countdown(n - 1), 700);
}

/* ── game loop ── */
function loop(t) {
  if (state === 'RESULT' || state === 'IDLE') return;
  const dt = Math.min(t - lastTime, 33);
  lastTime = t;

  update(dt);
  render_frame();

  if (state === 'PLAYING' || state === 'LANDING') {
    raf = requestAnimationFrame(loop);
  } else if (state === 'GAME_OVER') {
    raf = requestAnimationFrame(loop);
  }
}

function update(dt) {
  if (state === 'PLAYING' && topBrick) {
    /* move brick horizontally */
    topBrick.x += moveSpeed * moveDir;
    holderX = topBrick.x;

    /* bounce at edges */
    const half = topBrick.w / 2;
    if (topBrick.x + half > W - 8) { moveDir = -1; topBrick.x = W - 8 - half; }
    if (topBrick.x - half < 8) { moveDir = 1; topBrick.x = 8 + half; }

    /* move brick down towards tower */
    if (topBrick.y < towerTop - brickH) {
      topBrick.y += 3.5;
    }
  }

  /* update falling brick in LANDING or GAME_OVER states */
  if ((state === 'LANDING' || state === 'GAME_OVER') && falling) {
    falling.vy += GRAVITY;
    if (falling.vy > MAX_FALL_SPEED) falling.vy = MAX_FALL_SPEED;
    falling.y += falling.vy;

    /* check if brick has reached tower top (only during LANDING) */
    if (state === 'LANDING' && falling.y + brickH >= towerTop) {
      falling.y = towerTop - brickH;
      checkCollision();
    }

    if (falling && falling.y > H + camY + 100) falling = null;
  }

  if (shearing) {
    shearing.vy += GRAVITY;
    shearing.y += shearing.vy;
    if (shearing.y > H + camY + 100) shearing = null;
  }

  /* camera — only update during gameplay */
  if (state === 'PLAYING' || state === 'LANDING' || state === 'GAME_OVER') {
    const camTarget = Math.max(0, towerTop - H * 0.55);
    camY += (camTarget - camY) * CAMERA_LERP;
  }

  /* shake decay */
  if (Date.now() < shakeEnd) {
    shakeAmount = (Math.random() - 0.5) * 4;
  } else {
    shakeAmount = 0;
  }

  /* update particles */
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy += 0.15;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }

  /* update floating texts */
  for (let i = floats.length - 1; i >= 0; i--) {
    const f = floats[i];
    f.y += f.vy;
    f.life -= dt;
    if (f.life <= 0) floats.splice(i, 1);
  }
}

/* ── rendering ── */
function render_frame() {
  ctx2d.clearRect(0, 0, W, H);
  ctx2d.save();
  ctx2d.translate(shakeAmount, -camY);

  drawRuler();
  drawTower();
  drawFalling();
  drawShearing();
  drawHolder();
  drawCurrentBrick();
  drawParticles();
  drawFloats();

  ctx2d.restore();
}

function drawRuler() {
  const step = brickH * 5;
  const start = Math.floor(camY / step) * step;
  const end = camY + H + step;

  ctx2d.textAlign = 'right';
  ctx2d.textBaseline = 'middle';

  for (let y = start; y <= end; y += step) {
    const screenY = y + brickH;
    const label = Math.round((baseY - y) / brickH);
    if (label <= 0) continue;

    /* dashed line */
    ctx2d.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx2d.lineWidth = 1;
    ctx2d.setLineDash([4, 4]);
    ctx2d.beginPath();
    ctx2d.moveTo(32, screenY);
    ctx2d.lineTo(W - 8, screenY);
    ctx2d.stroke();
    ctx2d.setLineDash([]);

    /* label */
    ctx2d.fillStyle = 'rgba(255,255,255,0.25)';
    ctx2d.font = '600 11px Manrope, sans-serif';
    ctx2d.fillText(String(label), 26, screenY);
  }
}

function drawTower() {
  if (tower.length === 0) return;
  for (let i = 0; i < tower.length; i++) {
    const b = tower[i];
    const y = i === 0 ? baseY - brickH : tower[i - 1].y - brickH;
    b.y = y;  /* cache for later use */
    drawBrick(b.x, y, b.w, brickH, b.color);
  }
}

function drawBrick(x, y, w, h, color) {
  const left = x - w / 2;
  const top = y;

  /* main face */
  ctx2d.fillStyle = color;
  ctx2d.beginPath();
  roundRect(ctx2d, left, top, w, h, 3);
  ctx2d.fill();

  /* top highlight */
  ctx2d.fillStyle = 'rgba(255,255,255,0.22)';
  ctx2d.beginPath();
  roundRect(ctx2d, left, top, w, h * 0.35, 3);
  ctx2d.fill();

  /* bottom shadow */
  ctx2d.fillStyle = 'rgba(0,0,0,0.25)';
  ctx2d.beginPath();
  roundRect(ctx2d, left, top + h * 0.7, w, h * 0.3, 3);
  ctx2d.fill();

  /* right edge shadow */
  ctx2d.fillStyle = 'rgba(0,0,0,0.15)';
  ctx2d.fillRect(left + w - 3, top + 2, 3, h - 4);

  /* left edge highlight */
  ctx2d.fillStyle = 'rgba(255,255,255,0.12)';
  ctx2d.fillRect(left, top + 2, 2, h - 4);
}

/* roundRect polyfill for older browsers */
function roundRect(c, x, y, w, h, r) {
  if (c.roundRect) {
    c.roundRect(x, y, w, h, r);
  } else {
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y);
    c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r);
    c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r);
    c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }
}

function drawCurrentBrick() {
  if (!topBrick || state !== 'PLAYING') return;
  drawBrick(topBrick.x, topBrick.y, topBrick.w, brickH, topBrick.color);
}

function drawHolder() {
  if (!topBrick || state !== 'PLAYING') return;
  const cx = topBrick.x;
  const cy = topBrick.y - 6;
  const armLen = 16 + holderOpen * 12;

  /* vertical rod */
  ctx2d.fillStyle = '#7F8C8D';
  ctx2d.fillRect(cx - 2, cy - armLen - 14, 4, 14);

  /* left arm */
  ctx2d.strokeStyle = '#95A5A6';
  ctx2d.lineWidth = 3;
  ctx2d.lineCap = 'round';
  ctx2d.beginPath();
  ctx2d.moveTo(cx - 2, cy - armLen + 2);
  ctx2d.lineTo(cx - topBrick.w / 2 - 2, cy + 4);
  ctx2d.stroke();

  /* right arm */
  ctx2d.beginPath();
  ctx2d.moveTo(cx + 2, cy - armLen + 2);
  ctx2d.lineTo(cx + topBrick.w / 2 + 2, cy + 4);
  ctx2d.stroke();

  /* claw tips */
  ctx2d.fillStyle = '#BDC3C7';
  ctx2d.beginPath();
  ctx2d.arc(cx - topBrick.w / 2 - 2, cy + 4, 3, 0, Math.PI * 2);
  ctx2d.fill();
  ctx2d.beginPath();
  ctx2d.arc(cx + topBrick.w / 2 + 2, cy + 4, 3, 0, Math.PI * 2);
  ctx2d.fill();
}

function drawFalling() {
  if (!falling) return;
  drawBrick(falling.x, falling.y, falling.w, brickH, falling.color);
}

function drawShearing() {
  if (!shearing) return;
  ctx2d.globalAlpha = 0.7;
  drawBrick(shearing.x, shearing.y, shearing.w, brickH, shearing.color);
  ctx2d.globalAlpha = 1;
}

function drawParticles() {
  for (const p of particles) {
    const alpha = Math.max(0, p.life / p.maxLife);
    ctx2d.globalAlpha = alpha * 0.8;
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
    const scale = 1 + (1 - alpha) * 0.3;
    ctx2d.globalAlpha = alpha;
    ctx2d.fillStyle = f.color;
    ctx2d.font = `800 ${Math.round(22 * scale)}px Manrope, sans-serif`;
    ctx2d.textAlign = 'center';
    ctx2d.textBaseline = 'middle';
    ctx2d.fillText(f.text, f.x, f.y);
  }
  ctx2d.globalAlpha = 1;
}

/* ── brick drop ── */
function dropBrick() {
  if (!topBrick) return;
  state = 'LANDING';
  playDrop();
  holderOpen = 1;

  falling = {
    x: topBrick.x,
    y: topBrick.y,
    vy: 0,
    color: topBrick.color,
    w: topBrick.w,
  };
  topBrick = null;
}

/* ── collision ── */
function checkCollision() {
  if (!falling) return;

  const prev = tower[tower.length - 1];
  const prevLeft = prev.x - prev.w / 2;
  const prevRight = prev.x + prev.w / 2;
  const fallLeft = falling.x - falling.w / 2;
  const fallRight = falling.x + falling.w / 2;

  /* horizontal overlap */
  const overlapLeft = Math.max(prevLeft, fallLeft);
  const overlapRight = Math.min(prevRight, fallRight);
  const overlapW = Math.max(0, overlapRight - overlapLeft);
  const ratio = overlapW / falling.w;

  if (ratio < TOLERANCE) {
    /* MISS */
    onMiss();
    return;
  }

  /* placement */
  const isPerfect = ratio >= PERFECT_THRESHOLD;
  const placedW = isPerfect ? prev.w : overlapW;
  const placedX = (overlapLeft + overlapRight) / 2;

  if (!isPerfect && ratio < 0.6) {
    /* poor placement — shear off unsupported portion */
    const shearW = falling.w - overlapW;
    const shearX = fallLeft < prevLeft
      ? placedX - placedW / 2 - shearW / 2
      : placedX + placedW / 2 + shearW / 2;
    shearing = {
      x: shearX,
      y: towerTop - brickH,
      vy: 0,
      w: shearW,
      color: falling.color,
    };
  }

  /* add brick to tower */
  tower.push({ x: placedX, w: placedW, color: falling.color });
  height = tower.length - 1;
  towerTop = towerTop - brickH;

  /* scoring */
  if (isPerfect) {
    combo++;
    const bonus = 2 + combo;
    score += bonus;
    playPerfect();
    if (combo >= 2) playCombo(combo);
    spawnParticles(placedX, towerTop, falling.color, 12);
    floats.push({
      text: combo >= 2 ? `PERFECT ×${combo}` : 'PERFECT!',
      x: placedX, y: towerTop - 20,
      vy: -1.2, life: 900, maxLife: 900,
      color: '#FFD700',
    });
    shakeEnd = Date.now() + SHAKE_DURATION;
  } else {
    combo = 0;
    score += 1;
    playPlace();
    spawnParticles(placedX, towerTop, falling.color, 6);
    shakeEnd = Date.now() + 40;
  }

  scoreEl.textContent = String(score);
  haptic('light');

  /* increase difficulty */
  moveSpeed = Math.min(9, INITIAL_SPEED + height * SPEED_STEP);
  brickW = Math.max(W * MIN_BRICK_RATIO, W * INITIAL_WIDTH_RATIO - height * WIDTH_STEP * W);

  /* camera will follow */
  falling = null;
  state = 'PLAYING';
  spawnBrick();
}

function onMiss() {
  state = 'GAME_OVER';
  playGameOver();
  haptic('heavy');

  /* give the missed brick some initial velocity so it falls off screen */
  if (falling) falling.vy = 2;

  /* show result after a delay */
  setTimeout(() => submitResult(), 1200);
}

/* ── particles ── */
function spawnParticles(x, y, color, count) {
  for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
    particles.push({
      x, y,
      vx: (Math.random() - 0.5) * 6,
      vy: -Math.random() * 4 - 1,
      r: Math.random() * 2.5 + 1,
      color,
      life: PARTICLE_LIFE,
      maxLife: PARTICLE_LIFE,
    });
  }
}

/* ── result ── */
async function submitResult() {
  if (state === 'RESULT') return;
  state = 'RESULT';

  try {
    const r = await api.post('/brickstacker/result', {
      token: sessionToken,
      height,
      score,
    });
    gameResult = r;
  } catch (e) {
    gameResult = { coins_won: 0, balance_after: 0, best_height: height, is_new_best: false, error: e.message };
  }

  showResultScreen();
}

function showResultScreen() {
  overlayEl.innerHTML = '';
  overlayEl.classList.add('bs-visible');
  const r = gameResult;
  const isNew = r.is_new_best;

  overlayEl.append(
    el('div', { class: 'bs-result' },
      el('div', { class: 'bs-res-card' },
        el('div', { class: 'bs-res-title' }, isNew ? '★ NEW BEST! ★' : 'GAME OVER'),
        el('div', { class: 'bs-res-row' },
          el('div', { class: 'bs-res-stat' },
            el('div', { class: 'bs-res-label', text: 'HEIGHT' }),
            el('div', { class: 'bs-res-val', text: String(height) }),
          ),
          el('div', { class: 'bs-res-stat' },
            el('div', { class: 'bs-res-label', text: 'SCORE' }),
            el('div', { class: 'bs-res-val', text: String(score) }),
          ),
        ),
        el('div', { class: 'bs-res-coins' },
          el('span', { class: 'bs-coin-dot bs-coin-dot-lg' }),
          el('span', { class: 'bs-res-coins-val', text: `+${fmt(r.coins_won)}` }),
        ),
        el('div', { class: 'bs-res-buttons' },
          el('button', { class: 'btn btn-primary btn-block', onclick: replay }, icon('zap'), 'PLAY AGAIN'),
          el('button', { class: 'btn btn-ghost btn-block', onclick: exitGame }, 'EXIT'),
        ),
      )
    )
  );
}

function replay() {
  haptic('medium');
  api.get('/brickstacker/config').then(cfg => {
    if (cfg.balance < cfg.cost) {
      toast('Not enough coins', 'error');
      return;
    }
    startGame(cfg);
  }).catch(e => toast(e.message, 'error'));
}

function exitGame() {
  cancelAnimationFrame(raf);
  state = 'IDLE';
  restoreTopbarTabbar();
  navigate('/spin');
}

function restoreTopbarTabbar() {
  const topbar = document.getElementById('topbar');
  const tabbar = document.getElementById('tabbar');
  if (topbar) topbar.style.display = '';
  if (tabbar) tabbar.style.display = '';
}

/* ── collision trigger (called from loop when landing) ── */
