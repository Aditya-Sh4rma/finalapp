import { api } from '../js/api.js';
import { store } from '../js/store.js';
import { el, icon, fmt, toast } from '../js/ui.js';
import { navigate, onCleanup } from '../js/router.js';
import { haptic } from '../js/tg.js';
import { playPlace, playPerfect, playMiss, playCombo, playDrop, playGameOver,
         toggleMute, isMuted } from './sounds.js';

const BRICK_COLORS = [
  '#E74C3C', '#3498DB', '#2ECC71', '#F1C40F',
  '#9B59B6', '#E67E22', '#1ABC9C', '#FF6B81',
];
const BASE_COLOR = '#5D6D7E';
const TOLERANCE = 0.18;
const PERFECT_THRESHOLD = 0.95;
const MIN_BRICK_WIDTH = 20;
const MAX_SPEED = 9;
const SPEED_STEP = 0.18;
const INITIAL_SPEED = 2.5;
const INITIAL_WIDTH_RATIO = 0.78;
const MAX_COMBO = 10;
const GRAVITY = 0.6;
const MAX_FALL_SPEED = 18;
const CAMERA_LERP = 0.07;
const SHAKE_DURATION = 70;
const PERFECT_SHAKE = 90;
const PARTICLE_LIFE = 320;
const MAX_PARTICLES = 60;
const FLASH_LIFE = 130;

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
let starting = false;

let tower = [];
let topBrick = null;
let moveDir = 1;
let moveSpeed = 0;
let brickW = 0;
let brickH = 0;
let baseY = 0;
let towerTop = 0;
let score = 0;
let height = 0;
let combo = 0;
let lastColorIdx = -1;

let falling = null;
let shearing = null;

let scroll = 0;
let shakeEnd = 0;
let shakeAmount = 0;

let particles = [];
let flashes = [];
let floats = [];
let holderOpen = 0;

let stars = [];
let bgGrad = null;
let bgVignette = null;
let bgGradKey = '';

let gameResult = null;
let sessionToken = null;

let headerEl = null;
let scoreEl = null;
let heightEl = null;
let canvasEl = null;
let muteBtn = null;
let overlayEl = null;

const gradCache = new Map();

export async function render(container) {
  viewGen++;
  const gen = viewGen;
  container.classList.add('bs-page');

  const topbar = document.getElementById('topbar');
  const tabbar = document.getElementById('tabbar');
  if (topbar) topbar.style.display = 'none';
  if (tabbar) tabbar.style.display = 'none';

  headerEl = el('div', { class: 'bs-header' },
    el('button', { class: 'bs-hdr-btn', 'aria-label': 'Back', onclick: exitGame }, icon('back')),
    el('div', { class: 'bs-hdr-title' }, 'BRICK STACKER'),
    el('div', { class: 'bs-hdr-stats' },
      el('div', { class: 'bs-hdr-stat' },
        el('span', { class: 'bs-hdr-score-label', text: 'HEIGHT' }),
        el('span', { class: 'bs-hdr-height', text: '0' }),
      ),
      el('div', { class: 'bs-hdr-stat' },
        el('span', { class: 'bs-hdr-score-label', text: 'SCORE' }),
        el('span', { class: 'bs-hdr-score', text: '0' }),
      ),
    ),
    el('button', { class: 'bs-hdr-btn bs-mute-btn', 'aria-label': 'Toggle sound', onclick: toggleSound }),
  );
  scoreEl = headerEl.querySelector('.bs-hdr-score');
  heightEl = headerEl.querySelector('.bs-hdr-height');
  muteBtn = headerEl.querySelector('.bs-mute-btn');
  updateMuteIcon();

  canvasEl = document.createElement('canvas');
  canvasEl.className = 'bs-canvas';
  overlayEl = el('div', { class: 'bs-overlay' });

  container.append(headerEl, canvasEl, overlayEl);

  onCleanup(teardown);

  let cfg;
  try {
    cfg = await api.get('/brickstacker/config');
  } catch (e) {
    if (viewGen !== gen) return;
    container.innerHTML = '';
    container.append(el('p', { class: 'muted center mt-20', text: e.message }));
    restoreTopbarTabbar();
    return;
  }
  if (viewGen !== gen) return;

  initCanvas();
  showIdle(cfg);
}

function teardown() {
  viewGen++;
  cancelAnimationFrame(raf);
  raf = 0;
  clearTimers();
  window.removeEventListener('resize', onResize);
  document.removeEventListener('keydown', onKeyDown);
  if (canvasEl) canvasEl.removeEventListener('pointerdown', onPointer);
  if (state === 'GAME_OVER' && sessionToken) submitInBackground();
  state = 'IDLE';
  starting = false;
  sessionToken = null;
  restoreTopbarTabbar();
  headerEl = null;
  scoreEl = null;
  heightEl = null;
  canvasEl = null;
  muteBtn = null;
  overlayEl = null;
  tower = [];
  topBrick = null;
  falling = null;
  shearing = null;
  particles = [];
  flashes = [];
  floats = [];
  stars = [];
  bgGrad = null;
  bgVignette = null;
  bgGradKey = '';
  gameResult = null;
}

function clearTimers() {
  if (countdownTimer !== null) { clearTimeout(countdownTimer); countdownTimer = null; }
  if (missTimer !== null) { clearTimeout(missTimer); missTimer = null; }
}

function initCanvas() {
  dpr = window.devicePixelRatio || 1;
  onResize();
  window.addEventListener('resize', onResize);
  document.addEventListener('keydown', onKeyDown);
  canvasEl.addEventListener('pointerdown', onPointer);
  requestAnimationFrame(onResize);
}

function onResize() {
  if (!canvasEl) return;
  const rect = canvasEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  dpr = window.devicePixelRatio || 1;
  const prevBaseY = baseY;
  W = rect.width;
  H = rect.height;
  canvasEl.width = Math.round(W * dpr);
  canvasEl.height = Math.round(H * dpr);
  ctx2d = canvasEl.getContext('2d');
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  baseY = H - 50;
  const dy = baseY - prevBaseY;
  if (dy !== 0 && tower.length) {
    towerTop += dy;
    for (const b of tower) if (b.y !== undefined) b.y += dy;
    if (falling) falling.y += dy;
    if (shearing) shearing.y += dy;
    if (topBrick) topBrick.y += dy;
    for (const p of particles) p.y += dy;
    for (const f of floats) f.y += dy;
  }
  initStars();
  bgGradKey = '';
}

function onKeyDown(e) {
  if (e.code === 'Space' || e.code === 'Enter') {
    e.preventDefault();
    onPointer();
  }
}

function onPointer() {
  if (state === 'PLAYING') dropBrick();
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

function showIdle(cfg) {
  state = 'IDLE';
  overlayEl.innerHTML = '';
  overlayEl.classList.add('bs-visible');
  const canPlay = cfg.balance >= cfg.cost;
  const perBrick = cfg.coins_per_brick || 1;

  overlayEl.append(
    el('div', { class: 'bs-idle' },
      el('div', { class: 'bs-idle-icon' }, '🧱'),
      el('div', { class: 'bs-idle-title', text: 'BRICK STACKER' }),
      el('div', { class: 'bs-idle-sub' }, 'Stack as high as you can!'),
      cfg.best_height > 0
        ? el('div', { class: 'bs-idle-best' }, `BEST: ${cfg.best_height} bricks`)
        : null,
      el('div', { class: 'bs-idle-perk' }, `Earn ${perBrick} coin${perBrick > 1 ? 's' : ''} per brick`),
      el('div', { class: 'bs-idle-cost' },
        el('span', { class: 'bs-coin-dot' }),
        el('span', { text: `${fmt(cfg.cost)} COINS` }),
      ),
      canPlay
        ? el('button', { class: 'btn btn-primary btn-block bs-play-btn', onclick: startGame },
            icon('zap'), 'PLAY')
        : el('div', { class: 'bs-idle-err', text: 'Not enough coins' }),
      el('button', { class: 'btn btn-ghost btn-block bs-exit-btn', onclick: exitGame }, 'EXIT'),
    )
  );
}

function startGame() {
  if (starting || state === 'COUNTDOWN' || state === 'PLAYING' || state === 'LANDING') return;
  starting = true;
  haptic('medium');
  const gen = viewGen;
  api.post('/brickstacker/start', {}, { timeout: 15000 }).then(r => {
    if (viewGen !== gen) return;
    starting = false;
    sessionToken = r.token;
    store.refreshMe();
    overlayEl.classList.remove('bs-visible');
    overlayEl.innerHTML = '';
    resetGame();
    state = 'COUNTDOWN';
    countdown(3, gen);
  }).catch(e => {
    if (viewGen !== gen) return;
    starting = false;
    toast(e.message, 'error');
  });
}

function resetGame() {
  if (!W || !H) onResize();
  tower = [];
  falling = null;
  shearing = null;
  particles = [];
  flashes = [];
  floats = [];
  score = 0;
  height = 0;
  combo = 0;
  scroll = 0;
  shakeEnd = 0;
  shakeAmount = 0;
  holderOpen = 0;
  gameResult = null;
  gradCache.clear();
  bgGradKey = '';
  if (scoreEl) scoreEl.textContent = '0';
  if (heightEl) heightEl.textContent = '0';

  brickH = Math.max(22, Math.min(34, W * 0.07));
  moveSpeed = INITIAL_SPEED;
  brickW = Math.max(MIN_BRICK_WIDTH, W * INITIAL_WIDTH_RATIO);

  tower.push({ x: W / 2, w: W * 0.55, color: BASE_COLOR });
  towerTop = baseY - brickH;

  spawnBrick();
}

function randomBrickColor() {
  let idx = Math.floor(Math.random() * BRICK_COLORS.length);
  if (idx === lastColorIdx) idx = (idx + 1) % BRICK_COLORS.length;
  lastColorIdx = idx;
  return BRICK_COLORS[idx];
}

function spawnBrick() {
  brickW = Math.max(MIN_BRICK_WIDTH, brickW);
  topBrick = {
    x: W / 2,
    y: towerTop - H - brickH,
    w: brickW,
    color: randomBrickColor(),
  };
  moveDir = Math.random() > 0.5 ? 1 : -1;
  holderOpen = 0;
}

function countdown(n, gen) {
  if (viewGen !== gen) return;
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
  overlayEl.append(el('div', { class: 'bs-countdown' }, String(n)));
  haptic('light');
  countdownTimer = setTimeout(() => countdown(n - 1, gen), 700);
}

function loop(t) {
  if (state === 'RESULT' || state === 'IDLE') {
    raf = 0;
    return;
  }
  const dt = Math.min(t - lastTime, 33);
  lastTime = t;
  update(dt);
  render_frame(t);
  raf = requestAnimationFrame(loop);
}

function update(dt) {
  const k = dt / 16.667;

  if (state === 'PLAYING' && topBrick) {
    topBrick.x += moveSpeed * moveDir * k;
    const half = topBrick.w / 2;
    if (topBrick.x + half > W - 8) { moveDir = -1; topBrick.x = W - 8 - half; }
    if (topBrick.x - half < 8) { moveDir = 1; topBrick.x = 8 + half; }
    if (topBrick.y < towerTop - brickH) topBrick.y += 3.5 * k;
  }

  if ((state === 'LANDING' || state === 'GAME_OVER') && falling) {
    falling.vy = Math.min(falling.vy + GRAVITY * k, MAX_FALL_SPEED);
    falling.y += falling.vy * k;
    if (state === 'LANDING' && falling.y + brickH >= towerTop) {
      falling.y = towerTop - brickH;
      checkCollision();
    }
    if (falling && falling.y > H - scroll + 120) falling = null;
  }

  if (shearing) {
    shearing.vy += GRAVITY * k;
    shearing.y += shearing.vy * k;
    if (shearing.y > H - scroll + 120) shearing = null;
  }

  const camTarget = Math.max(0, H * 0.55 - towerTop);
  const f = 1 - Math.pow(1 - CAMERA_LERP, Math.max(k, 0.1));
  scroll += (camTarget - scroll) * f;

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
    const fl = floats[i];
    fl.y += fl.vy * k;
    fl.life -= dt;
    if (fl.life <= 0) floats.splice(i, 1);
  }
}

function initStars() {
  stars = [];
  const n = Math.max(18, Math.round((W * H) / 11000));
  for (let i = 0; i < n; i++) {
    stars.push({
      x: Math.random() * W,
      y: Math.random() * H,
      r: Math.random() * 1.2 + 0.5,
      a: Math.random() * 0.45 + 0.15,
      ph: Math.random() * Math.PI * 2,
    });
  }
}

function drawBackground(t) {
  const hue = 218 + Math.min(height * 1.4, 120);
  const key = `${Math.round(hue)}-${W}x${H}`;
  if (key !== bgGradKey || !bgGrad) {
    bgGrad = ctx2d.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, `hsl(${hue}, 48%, 13%)`);
    bgGrad.addColorStop(0.55, `hsl(${hue}, 42%, 9%)`);
    bgGrad.addColorStop(1, `hsl(${hue}, 38%, 6%)`);
    bgVignette = ctx2d.createRadialGradient(
      W / 2, H * 0.42, Math.min(W, H) * 0.35,
      W / 2, H * 0.42, Math.max(W, H) * 0.75,
    );
    bgVignette.addColorStop(0, 'rgba(0,0,0,0)');
    bgVignette.addColorStop(1, 'rgba(0,0,0,0.38)');
    bgGradKey = key;
  }
  ctx2d.fillStyle = bgGrad;
  ctx2d.fillRect(0, 0, W, H);

  ctx2d.fillStyle = '#fff';
  for (const s of stars) {
    const y = (((s.y + scroll * 0.35) % H) + H) % H;
    const tw = 0.65 + 0.35 * Math.sin(t * 0.0018 + s.ph);
    ctx2d.globalAlpha = s.a * tw;
    ctx2d.beginPath();
    ctx2d.arc(s.x, y, s.r, 0, Math.PI * 2);
    ctx2d.fill();
  }
  ctx2d.globalAlpha = 1;

  ctx2d.fillStyle = bgVignette;
  ctx2d.fillRect(0, 0, W, H);
}

function render_frame(t) {
  if (!ctx2d) return;
  drawBackground(t || 0);
  ctx2d.save();
  ctx2d.translate(shakeAmount, scroll);

  drawRuler();
  drawTower();
  drawFlashes();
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
  const top = -scroll;
  const bottom = H - scroll;
  let y = Math.floor(top / step) * step;

  ctx2d.textAlign = 'right';
  ctx2d.textBaseline = 'middle';

  for (; y <= bottom + step; y += step) {
    const label = Math.round((baseY - y) / brickH);
    if (label <= 0) continue;

    ctx2d.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx2d.lineWidth = 1;
    ctx2d.setLineDash([4, 4]);
    ctx2d.beginPath();
    ctx2d.moveTo(32, y + brickH);
    ctx2d.lineTo(W - 8, y + brickH);
    ctx2d.stroke();
    ctx2d.setLineDash([]);

    const major = label % 10 === 0;
    ctx2d.fillStyle = major ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.22)';
    ctx2d.font = major ? '700 12px Manrope, sans-serif' : '600 11px Manrope, sans-serif';
    ctx2d.fillText(String(label), 26, y + brickH);
  }
}

function drawTower() {
  const n = tower.length;
  if (!n) return;
  let start = Math.floor((baseY - H + scroll) / brickH) - 1;
  if (start < 0) start = 0;
  for (let i = start; i < n; i++) {
    const b = tower[i];
    const y = baseY - (i + 1) * brickH;
    b.y = y;
    drawBrick(b.x, y, b.w, brickH, b.color);
  }
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((n >> 8) & 255) * f));
  const b = Math.min(255, Math.round((n & 255) * f));
  return `rgb(${r},${g},${b})`;
}

function drawBrick(x, y, w, h, color) {
  const left = x - w / 2;
  let g = gradCache.get(color);
  if (!g) {
    g = ctx2d.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, shade(color, 1.2));
    g.addColorStop(0.45, color);
    g.addColorStop(1, shade(color, 0.8));
    gradCache.set(color, g);
  }
  ctx2d.save();
  ctx2d.translate(0, y);
  ctx2d.fillStyle = g;
  ctx2d.beginPath();
  roundRect(ctx2d, left, 0, w, h, 3);
  ctx2d.fill();
  ctx2d.fillStyle = 'rgba(255,255,255,0.2)';
  ctx2d.beginPath();
  roundRect(ctx2d, left, 0, w, h * 0.35, 3);
  ctx2d.fill();
  ctx2d.fillStyle = 'rgba(0,0,0,0.22)';
  ctx2d.beginPath();
  roundRect(ctx2d, left, h * 0.7, w, h * 0.3, 3);
  ctx2d.fill();
  ctx2d.fillStyle = 'rgba(0,0,0,0.15)';
  ctx2d.fillRect(left + w - 3, 2, 3, h - 4);
  ctx2d.fillStyle = 'rgba(255,255,255,0.12)';
  ctx2d.fillRect(left, 2, 2, h - 4);
  ctx2d.restore();
}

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

  ctx2d.fillStyle = '#7F8C8D';
  ctx2d.fillRect(cx - 2, cy - armLen - 14, 4, 14);

  ctx2d.strokeStyle = '#95A5A6';
  ctx2d.lineWidth = 3;
  ctx2d.lineCap = 'round';
  ctx2d.beginPath();
  ctx2d.moveTo(cx - 2, cy - armLen + 2);
  ctx2d.lineTo(cx - topBrick.w / 2 - 2, cy + 4);
  ctx2d.stroke();

  ctx2d.beginPath();
  ctx2d.moveTo(cx + 2, cy - armLen + 2);
  ctx2d.lineTo(cx + topBrick.w / 2 + 2, cy + 4);
  ctx2d.stroke();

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

function drawFlashes() {
  if (!flashes.length) return;
  ctx2d.globalCompositeOperation = 'lighter';
  for (const f of flashes) {
    const a = Math.max(0, f.life / f.maxLife);
    ctx2d.fillStyle = `rgba(255,240,200,${(a * 0.35).toFixed(3)})`;
    ctx2d.fillRect(f.x - f.w / 2, f.y - 5, f.w, 10);
  }
  ctx2d.globalCompositeOperation = 'source-over';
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

  if (ratio < TOLERANCE) {
    onMiss();
    return;
  }

  const isPerfect = ratio >= PERFECT_THRESHOLD;
  const placedW = isPerfect ? prev.w : overlapW;
  const placedX = isPerfect ? prev.x : (overlapLeft + overlapRight) / 2;

  if (!isPerfect && ratio < 0.6) {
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

  const impactY = towerTop;
  tower.push({ x: placedX, w: placedW, color: falling.color });
  height = tower.length - 1;
  towerTop -= brickH;

  spawnImpact(placedX, impactY, placedW, falling.color, isPerfect);

  if (isPerfect) {
    combo++;
    const bonus = 2 + Math.min(combo, MAX_COMBO);
    score += bonus;
    playPerfect();
    if (combo >= 2) playCombo(combo);
    floats.push({
      text: combo >= 2 ? `PERFECT ×${combo}` : 'PERFECT!',
      x: placedX, y: towerTop - 16,
      vy: -1.2, life: 900, maxLife: 900,
      color: '#FFD700',
    });
    shakeEnd = Date.now() + PERFECT_SHAKE;
    haptic('medium');
  } else {
    combo = 0;
    score += 1;
    if (shearing) playMiss();
    else playPlace();
    shakeEnd = Date.now() + 40;
    haptic('light');
  }

  if (scoreEl) {
    scoreEl.textContent = String(score);
    scoreEl.classList.remove('bs-pop');
    void scoreEl.offsetWidth;
    scoreEl.classList.add('bs-pop');
  }
  if (heightEl) heightEl.textContent = String(height);

  moveSpeed = Math.min(MAX_SPEED, INITIAL_SPEED + height * SPEED_STEP);
  brickW = Math.max(MIN_BRICK_WIDTH, placedW);

  falling = null;
  state = 'PLAYING';
  spawnBrick();
}

function onMiss() {
  state = 'GAME_OVER';
  playGameOver();
  haptic('heavy');
  if (falling) falling.vy = 2;
  const gen = viewGen;
  missTimer = setTimeout(() => {
    missTimer = null;
    if (viewGen !== gen) return;
    submitResult();
  }, 1200);
}

function spawnImpact(x, y, w, color, perfect) {
  flashes.push({ x, y, w, life: FLASH_LIFE, maxLife: FLASH_LIFE });
  spawnParticles(x, y, color, perfect ? 14 : 8, true);
  if (perfect) spawnParticles(x, y, '#FFD700', 8, true);
}

function spawnParticles(x, y, color, count, spread) {
  for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
    const dir = Math.random() < 0.5 ? -1 : 1;
    particles.push({
      x: x + (Math.random() - 0.5) * 10,
      y: y - Math.random() * 4,
      vx: spread ? dir * (1 + Math.random() * 4) : (Math.random() - 0.5) * 6,
      vy: spread ? -Math.random() * 2.5 : -Math.random() * 4 - 1,
      r: Math.random() * 2.5 + 1,
      color,
      life: PARTICLE_LIFE,
      maxLife: PARTICLE_LIFE,
    });
  }
}

async function submitResult() {
  if (state === 'RESULT' || !sessionToken) return;
  state = 'RESULT';
  const gen = viewGen;
  const token = sessionToken;
  try {
    const r = await api.post('/brickstacker/result',
      { token, height, score }, { timeout: 15000 });
    gameResult = r;
    store.refreshMe();
  } catch (e) {
    gameResult = {
      coins_won: 0, balance_after: 0,
      best_height: height, is_new_best: false, error: e.message,
    };
  }
  if (viewGen !== gen) return;
  showResultScreen();
}

function submitInBackground() {
  const token = sessionToken;
  if (!token) return;
  const h = height;
  const s = score;
  api.post('/brickstacker/result', { token, height: h, score: s }, { timeout: 15000 })
    .then(() => store.refreshMe())
    .catch(() => {});
}

function showResultScreen() {
  if (!overlayEl) return;
  const r = gameResult || {};
  const isNew = !!r.is_new_best;
  overlayEl.innerHTML = '';
  overlayEl.classList.add('bs-visible');

  const card = el('div', { class: 'bs-res-card' + (isNew ? ' bs-res-card-best' : '') },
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
    r.error
      ? el('div', { class: 'bs-res-err', text: `Reward not credited: ${r.error}` })
      : el('div', { class: 'bs-res-coins' },
          el('span', { class: 'bs-coin-dot bs-coin-dot-lg' }),
          el('span', { class: 'bs-res-coins-val', text: `+${fmt(r.coins_won)}` }),
        ),
    el('div', { class: 'bs-res-best', text: `BEST HEIGHT: ${r.best_height || height}` }),
    el('div', { class: 'bs-res-buttons' },
      el('button', { class: 'btn btn-primary btn-block', onclick: replay }, icon('zap'), 'PLAY AGAIN'),
      el('button', { class: 'btn btn-ghost btn-block', onclick: exitGame }, 'EXIT'),
    ),
  );

  if (isNew) addConfetti(card);
  overlayEl.append(el('div', { class: 'bs-result' }, card));
}

function addConfetti(card) {
  const colors = ['#F1C40F', '#E74C3C', '#3498DB', '#2ECC71', '#9B59B6', '#E67E22'];
  for (let i = 0; i < 16; i++) {
    card.append(el('i', {
      class: 'bs-confetti',
      style: `left:${5 + Math.random() * 90}%;background:${colors[i % colors.length]};animation-delay:${(Math.random() * 0.5).toFixed(2)}s;animation-duration:${(1.4 + Math.random() * 0.9).toFixed(2)}s`,
    }));
  }
}

function replay() {
  haptic('medium');
  const gen = viewGen;
  api.get('/brickstacker/config').then(cfg => {
    if (viewGen !== gen) return;
    if (cfg.balance < cfg.cost) {
      toast('Not enough coins', 'error');
      return;
    }
    startGame();
  }).catch(e => toast(e.message, 'error'));
}

function exitGame() {
  if (state === 'GAME_OVER' && sessionToken) {
    submitInBackground();
    sessionToken = null;
  }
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
