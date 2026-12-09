/* Home-only background tune.
 *
 * One lazily-created <audio> element, a soft 350ms fade, a persistent mute
 * preference, and hard guards so it can never overlap Music Room playback or
 * keep playing after Home is left / the app is hidden.
 */

const SRC = '/assets/home/home-bgm.mp3';
const MUTE_KEY = 'wr_home_bgm_muted';
const TARGET_VOLUME = 0.28;
const FADE_MS = 350;

let audio = null;
let homeActive = false;
let muted = readMuted();
let fadeRaf = 0;
let fadeSeq = 0;
let unlockBound = false;
let tgBound = false;

function readMuted() {
  try { return localStorage.getItem(MUTE_KEY) === '1'; } catch (_) { return false; }
}

function writeMuted(value) {
  try { localStorage.setItem(MUTE_KEY, value ? '1' : '0'); } catch (_) {}
}

/* Music Room audio lives in detached Audio objects, so the shared bridge is
   checked first. The DOM sweep covers any page that appends its own <audio>. */
function musicPlaying() {
  try {
    if (typeof window.__wrMusicAudioPlaying === 'function'
        && window.__wrMusicAudioPlaying()) return true;
  } catch (_) {}
  const nodes = document.querySelectorAll('audio');
  for (let i = 0; i < nodes.length; i += 1) {
    const a = nodes[i];
    if (!a.paused && !a.ended && a.currentTime > 0) return true;
  }
  return false;
}

function ensureAudio() {
  if (audio) return audio;
  try {
    const a = new Audio();
    a.loop = true;
    a.preload = 'none';
    a.playsInline = true;
    a.setAttribute('playsinline', '');
    a.volume = 0;
    a.src = SRC;
    audio = a;
    return a;
  } catch (_) {
    return null;
  }
}

function cancelFade() {
  if (fadeRaf) {
    cancelAnimationFrame(fadeRaf);
    fadeRaf = 0;
  }
  fadeSeq += 1;
}

function fadeTo(target, done) {
  if (!audio) return;
  cancelFade();
  const seq = fadeSeq;
  const from = Number(audio.volume) || 0;
  const started = performance.now();
  const step = (now) => {
    if (seq !== fadeSeq || !audio) return;
    const t = Math.min(1, (now - started) / FADE_MS);
    const vol = from + (target - from) * t;
    try { audio.volume = Math.max(0, Math.min(1, vol)); } catch (_) {}
    if (t < 1) {
      fadeRaf = requestAnimationFrame(step);
    } else {
      fadeRaf = 0;
      if (typeof done === 'function') done();
    }
  };
  fadeRaf = requestAnimationFrame(step);
}

/* Immediate stop used for hidden tabs, Music Room starts and pagehide. */
function pauseNow() {
  cancelFade();
  if (!audio) return;
  try {
    audio.volume = 0;
    audio.pause();
  } catch (_) {}
}

/* Smooth stop for leaving Home; may be cut short by pauseNow() if another
   audio source starts during the fade. */
function fadeOutAndPause() {
  if (!audio) return;
  if (audio.paused) {
    try { audio.volume = 0; } catch (_) {}
    return;
  }
  fadeTo(0, () => {
    try { audio.pause(); } catch (_) {}
  });
}

function unbindUnlock() {
  if (!unlockBound) return;
  unlockBound = false;
  document.removeEventListener('pointerdown', maybeUnlock);
  document.removeEventListener('touchstart', maybeUnlock);
  document.removeEventListener('keydown', maybeUnlock);
}

function bindUnlock() {
  if (unlockBound) return;
  unlockBound = true;
  document.addEventListener('pointerdown', maybeUnlock, { once: true, passive: true });
  document.addEventListener('touchstart', maybeUnlock, { once: true, passive: true });
  document.addEventListener('keydown', maybeUnlock, { once: true });
}

function maybeUnlock(event) {
  unbindUnlock();
  /* The mute button owns its own gesture: don't start audio just to mute it. */
  const target = event && event.target;
  if (target && target.closest && target.closest('.home-bgm-btn')) return;
  if (!homeActive || muted || document.hidden || musicPlaying()) return;
  start();
}

function start() {
  if (!homeActive || muted || document.hidden || musicPlaying()) return;
  const a = ensureAudio();
  if (!a) return;

  if (!a.paused) {
    fadeTo(TARGET_VOLUME);
    return;
  }

  cancelFade();
  try { a.volume = 0; } catch (_) {}
  let playPromise = null;
  try {
    playPromise = a.play();
  } catch (_) {
    bindUnlock();
    return;
  }
  if (playPromise && typeof playPromise.then === 'function') {
    playPromise.then(() => {
      if (!homeActive || muted || document.hidden || musicPlaying()) {
        pauseNow();
        return;
      }
      fadeTo(TARGET_VOLUME);
    }).catch(() => {
      bindUnlock();
    });
  } else {
    fadeTo(TARGET_VOLUME);
  }
}

function setHomeActive(active) {
  const next = !!active;
  if (homeActive === next) {
    if (next) start();
    return;
  }
  homeActive = next;
  bindTelegram();
  if (!next) {
    unbindUnlock();
    fadeOutAndPause();
    return;
  }
  start();
}

function toggleMute() {
  muted = !muted;
  writeMuted(muted);
  if (muted) {
    unbindUnlock();
    fadeOutAndPause();
  } else if (homeActive && !document.hidden && !musicPlaying()) {
    start();
  }
  return muted;
}

function onMusicPlayback(event) {
  const playing = !!(event && event.detail && event.detail.playing);
  if (playing) {
    pauseNow();
    return;
  }
  if (homeActive && !muted && !document.hidden) start();
}

function onVisibility() {
  if (document.hidden) {
    pauseNow();
    return;
  }
  if (homeActive && !muted) start();
}

function bindTelegram() {
  if (tgBound) return;
  const app = window.Telegram && window.Telegram.WebApp;
  if (!app || typeof app.onEvent !== 'function') return;
  tgBound = true;
  try { app.onEvent('deactivated', pauseNow); } catch (_) {}
  try {
    app.onEvent('activated', () => {
      if (homeActive && !muted && !document.hidden) start();
    });
  } catch (_) {}
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', pauseNow);
  window.addEventListener('wr:music-playback', onMusicPlayback);
  bindTelegram();
}

export const homeBgm = {
  setHomeActive,
  toggleMute,
  pause: pauseNow,
  get muted() { return muted; },
};
