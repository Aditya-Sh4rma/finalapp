/* Brick Stacker — Web Audio API sound synthesis.
   All sounds are generated at runtime, no external files. */

let ctx = null;
let muted = false;

function getCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function osc(c, type, freq, start, dur) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.35, c.currentTime + start);
  g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + start + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + start);
  o.stop(c.currentTime + start + dur);
}

function noise(c, start, dur, vol = 0.15) {
  const buf = c.createBuffer(1, c.sampleRate * dur, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource();
  s.buffer = buf;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, c.currentTime + start);
  g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + start + dur);
  s.connect(g).connect(c.destination);
  s.start(c.currentTime + start);
  s.stop(c.currentTime + start + dur);
}

export function playPlace() {
  if (muted) return;
  const c = getCtx();
  osc(c, 'sine', 220, 0, 0.12);
  osc(c, 'triangle', 110, 0, 0.08);
  noise(c, 0, 0.06, 0.12);
}

export function playPerfect() {
  if (muted) return;
  const c = getCtx();
  osc(c, 'sine', 880, 0, 0.15);
  osc(c, 'sine', 1100, 0.05, 0.12);
  osc(c, 'sine', 1320, 0.1, 0.1);
  osc(c, 'triangle', 660, 0, 0.2);
}

export function playMiss() {
  if (muted) return;
  const c = getCtx();
  osc(c, 'sawtooth', 150, 0, 0.3);
  osc(c, 'square', 80, 0.05, 0.25);
  noise(c, 0.1, 0.15, 0.1);
}

export function playCombo(n) {
  if (muted) return;
  const c = getCtx();
  const base = 660 + Math.min(n, 10) * 80;
  osc(c, 'sine', base, 0, 0.12);
  osc(c, 'sine', base * 1.25, 0.06, 0.1);
}

export function playDrop() {
  if (muted) return;
  const c = getCtx();
  osc(c, 'sine', 440, 0, 0.06);
  osc(c, 'triangle', 220, 0, 0.04);
}

export function playGameOver() {
  if (muted) return;
  const c = getCtx();
  osc(c, 'sine', 440, 0, 0.15);
  osc(c, 'sine', 370, 0.12, 0.15);
  osc(c, 'sine', 311, 0.24, 0.3);
  osc(c, 'sawtooth', 150, 0.3, 0.4);
  noise(c, 0.35, 0.2, 0.08);
}

export function setMuted(v) { muted = v; }
export function isMuted() { return muted; }
export function toggleMute() { muted = !muted; return muted; }
