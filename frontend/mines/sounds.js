let ctx = null;
let master = null;
let muted = false;

try { muted = localStorage.getItem('mines_muted') === '1'; } catch (_) {}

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

function coinTing(c, start, freq) {
  osc(c, 'sine', freq, start, 0.09, 0.28);
  osc(c, 'sine', freq * 2.01, start, 0.07, 0.14);
}

export function playChip() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'triangle', 720, 0, 0.035, 0.18);
}

export function playStart() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 392, 0, 0.09, 0.3);
  osc(c, 'sine', 523, 0.08, 0.12, 0.3);
}

export function playReveal(n) {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  const base = 480 + Math.min(n, 12) * 42;
  osc(c, 'sine', base, 0, 0.1, 0.3);
  osc(c, 'sine', base * 1.5, 0.05, 0.09, 0.22);
}

export function playBoom() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  const t = c.currentTime;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(35, t + 0.35);
  g.gain.setValueAtTime(0.9, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.44);
  noise(c, 0, 0.35, 0.32);
  osc(c, 'square', 80, 0, 0.2, 0.22);
}

export function playCashout() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 130, 0, 0.12, 0.35);
  osc(c, 'sine', 523, 0.05, 0.12, 0.28);
  osc(c, 'sine', 659, 0.12, 0.12, 0.28);
  osc(c, 'sine', 784, 0.19, 0.12, 0.28);
  osc(c, 'sine', 1047, 0.26, 0.22, 0.3);
  coinTing(c, 0.3, 1319);
  coinTing(c, 0.38, 1568);
}

export function setMuted(v) {
  muted = !!v;
  try { localStorage.setItem('mines_muted', muted ? '1' : '0'); } catch (_) {}
}

export function isMuted() { return muted; }

export function toggleMute() {
  muted = !muted;
  try { localStorage.setItem('mines_muted', muted ? '1' : '0'); } catch (_) {}
  return muted;
}
