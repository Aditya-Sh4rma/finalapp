let currentAudio = null;
let nextAudio = null;
let unlocked = false;
let serverOffset = 0;
let lastSeekAt = 0;
let syncTimer = null;
let active = false;
let activeMode = 'audio';

const DRIFT_THRESHOLD = 2.5;
const SEEK_COOLDOWN = 8000;
const SYNC_INTERVAL = 30000;

export function initAudio() {
  if (currentAudio) return currentAudio;
  currentAudio = new Audio();
  nextAudio = new Audio();
  currentAudio.preload = 'auto';
  nextAudio.preload = 'auto';
  active = true;
  return currentAudio;
}

let _silentUrl = null;

function _silentWavUrl() {
  if (_silentUrl) return _silentUrl;
  try {
    /* 0.1s silent WAV generate — iOS data:URI block karta hai,
       blob URL ko real file jaisa treat karta hai */
    const n = 800;
    const len = 44 + n;
    const b = new Uint8Array(len);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
    w(0, 'RIFF');
    b[4] = (len - 8) & 255; b[5] = ((len - 8) >> 8) & 255;
    w(8, 'WAVE'); w(12, 'fmt ');
    w(16, '\x10\x00\x00\x00'); w(20, '\x01\x00');
    w(22, '\x40\x1f\x00\x00'); w(24, '\x40\x1f\x00\x00');
    w(28, '\x01\x00'); w(30, '\x08\x00');
    w(32, 'data');
    b[36] = n & 255; b[37] = (n >> 8) & 255;
    b[38] = (n >> 16) & 255; b[39] = (n >> 24) & 255;
    for (let i = 44; i < len; i++) b[i] = 128; /* silence */
    _silentUrl = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  } catch (_) {}
  return _silentUrl;
}

export function unlockAudio() {
  return new Promise((resolve) => {
    if (unlocked) { resolve(true); return; }
    if (!currentAudio) initAudio();
    if (!currentAudio) { resolve(false); return; }  /* FIX: unlocked=true mat bolo */

    /* source chain: blob WAV (iOS-friendly) → data URI (fallback) */
    const sources = [];
    const wav = _silentWavUrl();
    if (wav) sources.push(wav);
    sources.push('data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA/+M4wAAAAAAAAAAAAElhbmWUl8uB9D4F//////////+sOAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');

    let idx = 0;
    const tryNext = () => {
      if (idx >= sources.length) { resolve(false); return; }
      const src = sources[idx++];
      try {
        currentAudio.src = src;
        currentAudio.volume = 0;
        const p = currentAudio.play();
        if (p && p.then) {
          p.then(() => {
            try { currentAudio.pause(); } catch (_) {}
            currentAudio.volume = 1;
            currentAudio.removeAttribute('src');
            try { currentAudio.load(); } catch (_) {}
            unlocked = true;
            resolve(true);
          }).catch(tryNext);
        } else {
          unlocked = true;
          resolve(true);
        }
      } catch (_) { tryNext(); }
    };
    tryNext();
  });
}

export function syncServerTime(serverIso) {
  if (!serverIso) return;
  try {
    const sTime = new Date(serverIso).getTime();
    const now = Date.now();
    const newOffset = sTime - now;
    if (Math.abs(newOffset - serverOffset) > 1500) {
      serverOffset = newOffset;
    }
  } catch (_) {}
}

export function nowMs() {
  return Date.now() + serverOffset;
}

function streamUrl(videoId, mode = 'audio') {
  const m = mode === 'video' ? 'video' : 'audio';
  return `/api/v1/music/stream/${videoId}?mode=${m}`;
}

export function playSong(current) {
  if (!currentAudio || !current) return;
  const mode = current.mode || 'audio';
  activeMode = mode;
  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;

  if (elapsed > current.duration) return;

  currentAudio.src = streamUrl(current.video_id, mode);
  currentAudio.currentTime = Math.max(0, elapsed);

  currentAudio.play().catch(() => {
    const retry = () => {
      currentAudio.play().catch(() => {});
      document.removeEventListener('pointerdown', retry);
    };
    document.addEventListener('pointerdown', retry, { once: true });
  });

  startSyncLoop(current);
}

export function playVideoSong(current) {
  if (!currentAudio || !current) return;
  activeMode = 'video';
  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;
  if (elapsed > current.duration) return;
  currentAudio.src = streamUrl(current.video_id, 'video');
  currentAudio.currentTime = Math.max(0, elapsed);
  currentAudio.play().catch(() => {});
  startSyncLoop(current);
}

export function switchToNext(current) {
  if (!currentAudio || !current) return;
  const mode = current.mode || 'audio';

  const nextSrc = streamUrl(current.video_id, mode);
  if (nextAudio.src && nextAudio.src.includes(current.video_id)) {
    [currentAudio, nextAudio] = [nextAudio, currentAudio];
  } else {
    currentAudio.src = nextSrc;
  }

  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;
  currentAudio.currentTime = Math.max(0, elapsed);
  currentAudio.play().catch(() => {});
  startSyncLoop(current);
}

export function preloadNext(videoId, mode = 'audio') {
  if (!nextAudio || !videoId) return;
  const url = streamUrl(videoId, mode);
  if (nextAudio.src && nextAudio.src.includes(videoId)) return;
  nextAudio.src = url;
  nextAudio.preload = 'auto';
  try { nextAudio.load(); } catch (_) {}
}

export function pauseLocal() {
  if (currentAudio && !currentAudio.paused) currentAudio.pause();
}

export function resumeLocal(current) {
  if (!currentAudio || !current) return;
  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;
  if (Math.abs(currentAudio.currentTime - elapsed) > 1.5) {
    try { currentAudio.currentTime = Math.max(0, elapsed); } catch (_) {}
  }
  if (currentAudio.paused && currentAudio.src) {
    currentAudio.play().catch(() => {});
  }
}

export function stopAudio() {
  stopSyncLoop();
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.removeAttribute('src');
    currentAudio.load();
  }
  if (nextAudio) {
    nextAudio.pause();
    nextAudio.removeAttribute('src');
    nextAudio.load();
  }
}

export function setVolume(v) {
  if (currentAudio) currentAudio.volume = v;
  if (nextAudio) nextAudio.volume = v;
}

export function isPlaying() {
  return !!(currentAudio && !currentAudio.paused && currentAudio.src);
}

export function getCurrentPosition() {
  if (!currentAudio || !currentAudio.src) return 0;
  return currentAudio.currentTime;
}

function startSyncLoop(current) {
  stopSyncLoop();
  const songInfo = current;
  syncTimer = setInterval(() => {
    if (!currentAudio || !currentAudio.src) return;
    const target = new Date(songInfo.started_at).getTime();
    const expected = (nowMs() - target) / 1000;
    const actual = currentAudio.currentTime;
    const diff = Math.abs(actual - expected);

    if (diff > DRIFT_THRESHOLD) {
      const now = Date.now();
      if (now - lastSeekAt > SEEK_COOLDOWN) {
        lastSeekAt = now;
        try {
          currentAudio.currentTime = expected;
        } catch (_) {}
      }
    }
  }, SYNC_INTERVAL);
}

function stopSyncLoop() {
  if (syncTimer) {
    clearInterval(syncTimer);
    syncTimer = null;
  }
}

export function destroyAudio() {
  stopSyncLoop();
  active = false;
  unlocked = false;
  activeMode = 'audio';
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = '';
  }
  if (nextAudio) {
    nextAudio.pause();
    nextAudio.src = '';
  }
  currentAudio = null;
  nextAudio = null;
}

export function isUnlocked() {
  return unlocked;
}
