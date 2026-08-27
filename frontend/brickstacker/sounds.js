let ctx = null;
let master = null;
let muted = false;

try { muted = localStorage.getItem('bs_muted') === '1'; } catch (_) {}

function getCtx() {
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = 0.45;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch (_) {
    return null;
  }
}

function osc(c, type, freq, start, dur, vol = 0.35) {
  const t = c.currentTime + start;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur);
}

function noise(c, start, dur, vol = 0.15) {
  const t = c.currentTime + start;
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource();
  s.buffer = buf;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(g).connect(master);
  s.start(t);
  s.stop(t + dur);
}

export function playPlace() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 220, 0, 0.12);
  osc(c, 'triangle', 110, 0, 0.08);
  noise(c, 0, 0.06, 0.12);
}

export function playPerfect() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 880, 0, 0.15, 0.3);
  osc(c, 'sine', 1100, 0.05, 0.12, 0.3);
  osc(c, 'sine', 1320, 0.1, 0.1, 0.3);
  osc(c, 'triangle', 660, 0, 0.2, 0.28);
  osc(c, 'sine', 100, 0, 0.1, 0.4);
}

export function playMiss() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sawtooth', 150, 0, 0.3, 0.25);
  osc(c, 'square', 80, 0.05, 0.25, 0.2);
  noise(c, 0.1, 0.15, 0.1);
}

export function playCombo(n) {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  const base = 660 + Math.min(n, 10) * 80;
  osc(c, 'sine', base, 0, 0.12);
  osc(c, 'sine', base * 1.25, 0.06, 0.1);
}

export function playDrop() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 440, 0, 0.06);
  osc(c, 'triangle', 220, 0, 0.04);
}

export function playGameOver() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 440, 0, 0.15);
  osc(c, 'sine', 370, 0.12, 0.15);
  osc(c, 'sine', 311, 0.24, 0.3);
  osc(c, 'sawtooth', 150, 0.3, 0.4, 0.22);
  noise(c, 0.35, 0.2, 0.08);
}

export function setMuted(v) {
  muted = !!v;
  try { localStorage.setItem('bs_muted', muted ? '1' : '0'); } catch (_) {}
}

export function isMuted() { return muted; }

export function toggleMute() {
  muted = !muted;
  try { localStorage.setItem('bs_muted', muted ? '1' : '0'); } catch (_) {}
  return muted;
}
