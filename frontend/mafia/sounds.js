let ctx = null;
let master = null;
let muted = false;
let ambienceNodes = null;
let ambienceTimer = null;
let lastTickAt = 0;

try { muted = localStorage.getItem('mafia_muted') === '1'; } catch (_) {}

function getCtx() {
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch (_) {
    return null;
  }
}

function osc(c, type, freq, start, dur, vol = 0.3) {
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

function sweep(c, type, f0, f1, start, dur, vol = 0.25) {
  const t = c.currentTime + start;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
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
  return s;
}

function thump(c, start, f = 100, dur = 0.3, vol = 0.6) {
  const t = c.currentTime + start;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(f, t);
  o.frequency.exponentialRampToValueAtTime(30, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur);
}

export function playTap() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'triangle', 700, 0, 0.03, 0.15);
}

export function playChatPop() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 880, 0, 0.05, 0.12);
  osc(c, 'sine', 1320, 0.04, 0.06, 0.08);
}

export function playVoteCast() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 600, 0, 0.05, 0.2);
  osc(c, 'sine', 900, 0.05, 0.07, 0.15);
}

export function playPhaseNight() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  sweep(c, 'sine', 60, 220, 0, 1.4, 0.18);
  osc(c, 'triangle', 55, 0.6, 1.6, 0.1);
  osc(c, 'sine', 110, 0.8, 1.2, 0.08);
  noise(c, 0.3, 1.0, 0.015);
}

export function playPhaseDay() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 523, 0, 0.12, 0.2);
  osc(c, 'sine', 659, 0.12, 0.12, 0.2);
  osc(c, 'sine', 784, 0.24, 0.2, 0.22);
  osc(c, 'sine', 1047, 0.4, 0.15, 0.12);
  noise(c, 0.5, 0.3, 0.02);
}

export function playKnifeKill() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  noise(c, 0, 0.12, 0.3);
  sweep(c, 'sawtooth', 3000, 400, 0, 0.15, 0.2);
  thump(c, 0.1, 90, 0.35, 0.5);
  osc(c, 'square', 60, 0.1, 0.3, 0.2);
}

export function playGunKill() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  noise(c, 0, 0.25, 0.5);
  thump(c, 0, 120, 0.4, 0.7);
  sweep(c, 'sawtooth', 800, 60, 0, 0.3, 0.3);
  noise(c, 0.15, 0.5, 0.08);
}

export function playLynch() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  thump(c, 0, 180, 0.12, 0.5);
  thump(c, 0.18, 160, 0.12, 0.5);
  osc(c, 'sawtooth', 110, 0.3, 0.5, 0.12);
  noise(c, 0.35, 0.4, 0.05);
}

export function playRoleReveal() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 220, 0, 0.3, 0.25);
  osc(c, 'sine', 277, 0.15, 0.3, 0.2);
  osc(c, 'sine', 330, 0.3, 0.4, 0.22);
  osc(c, 'triangle', 110, 0, 0.7, 0.25);
  sweep(c, 'sine', 1200, 600, 0.5, 0.4, 0.08);
}

export function playMafiaFound() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sawtooth', 147, 0, 0.5, 0.25);
  osc(c, 'sawtooth', 139, 0, 0.5, 0.2);
  thump(c, 0.3, 70, 0.5, 0.4);
}

export function playInnocent() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 523, 0, 0.15, 0.2);
  osc(c, 'sine', 659, 0.12, 0.2, 0.2);
}

export function playTickUrgent() {
  if (muted) return;
  const now = Date.now();
  if (now - lastTickAt < 850) return;
  lastTickAt = now;
  const c = getCtx();
  if (!c) return;
  const t = c.currentTime;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(660, t);
  o.frequency.exponentialRampToValueAtTime(440, t + 0.05);
  g.gain.setValueAtTime(0.12, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.08);
}

export function playWin() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 523, 0, 0.15, 0.25);
  osc(c, 'sine', 659, 0.13, 0.15, 0.25);
  osc(c, 'sine', 784, 0.26, 0.15, 0.25);
  osc(c, 'sine', 1047, 0.39, 0.35, 0.28);
  osc(c, 'sine', 1319, 0.55, 0.3, 0.2);
  thump(c, 0.55, 200, 0.2, 0.3);
}

export function playLose() {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  osc(c, 'sine', 392, 0, 0.3, 0.25);
  osc(c, 'sine', 330, 0.25, 0.3, 0.25);
  osc(c, 'sine', 262, 0.5, 0.6, 0.25);
  osc(c, 'triangle', 98, 0.5, 0.7, 0.2);
}

export function stopAmbience() {
  if (ambienceTimer) {
    clearTimeout(ambienceTimer);
    ambienceTimer = null;
  }
  if (!ambienceNodes) return;
  try {
    if (ambienceNodes.gain && ctx) {
      ambienceNodes.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
    }
    const nodes = ambienceNodes;
    setTimeout(() => {
      try {
        if (nodes.src) nodes.src.stop();
        if (nodes.lfo) nodes.lfo.stop();
      } catch (_) {}
    }, 600);
  } catch (_) {}
  ambienceNodes = null;
}

export function setAmbience(phase) {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  if (ambienceNodes && ambienceNodes.phase === phase) return;
  stopAmbience();
  if (phase !== 'night') return;

  ambienceTimer = setTimeout(() => {
    if (muted) return;
    try {
      const cc = getCtx();
      if (!cc) return;
      const src = cc.createBufferSource();
      const len = Math.floor(cc.sampleRate * 2);
      const buf = cc.createBuffer(1, len, cc.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.15;
      src.buffer = buf;
      src.loop = true;

      const filt = cc.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.value = 2200;
      filt.Q.value = 0.6;

      const g = cc.createGain();
      g.gain.value = 0;

      const lfo = cc.createOscillator();
      const lfoGain = cc.createGain();
      lfo.type = 'sine';
      lfo.frequency.value = 0.15;
      lfoGain.gain.value = 0.008;
      lfo.connect(lfoGain).connect(g.gain);

      src.connect(filt).connect(g).connect(master);
      src.start();
      lfo.start();
      g.gain.setTargetAtTime(0.015, cc.currentTime, 1.2);

      ambienceNodes = { src, lfo, gain: g, phase };
      ambienceTimer = null;
    } catch (_) {
      ambienceNodes = null;
      ambienceTimer = null;
    }
  }, 1900);
}

export function setMuted(v) {
  muted = !!v;
  if (muted) stopAmbience();
  try { localStorage.setItem('mafia_muted', muted ? '1' : '0'); } catch (_) {}
}

export function isMuted() { return muted; }

export function toggleMute() {
  muted = !muted;
  try { localStorage.setItem('mafia_muted', muted ? '1' : '0'); } catch (_) {}
  return muted;
}
