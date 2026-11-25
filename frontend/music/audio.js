let currentAudio = null;
let nextAudio = null;
let unlocked = false;
let serverOffset = 0;
let hasOffset = false;          /* FIX: pehli measurement hamesha accept */
let lastSeekAt = 0;
let syncTimer = null;
let activeMode = 'audio';
let userVolume = 1;             /* FIX: user volume track */
let _errorHandler = null;       /* FIX: stream fail pe callback */
let _onPlaying = null;          /* FIX: purane 'playing' listeners ka track */
const _endedHandlers = new Set();

const DRIFT_THRESHOLD = 2.5;
const SEEK_COOLDOWN = 8000;
const SYNC_INTERVAL = 30000;

/* ============ FIX 3: ROBUST URL MATCHING ============ */
function sameSrc(a, url) {
  if (!a || !url) return false;
  const s = a.getAttribute('src') || '';
  if (!s) return false;
  if (s === url) return true;
  try {
    return new URL(s, location.href).href === new URL(url, location.href).href;
  } catch (_) { return false; }
}

function isStreamSrc(a) {
  if (!a) return false;
  const s = a.getAttribute('src') || '';
  if (!s) return false;
  if (s.includes('/api/v1/music/stream/')) return true;
  try {
    return new URL(s, location.href).href.includes('/api/v1/music/stream/');
  } catch (_) { return false; }
}

function srcOf(a) {
  return a ? (a.getAttribute('src') || '') : '';
}

export function initAudio() {
  if (currentAudio) return currentAudio;
  currentAudio = new Audio();
  nextAudio = new Audio();
  currentAudio.preload = 'auto';
  nextAudio.preload = 'auto';

  [currentAudio, nextAudio].forEach((a) => {
    a.addEventListener('error', () => {
      if (a === currentAudio && _errorHandler && isStreamSrc(a)) {
        try { _errorHandler(srcOf(a)); } catch (_) {}
      }
    });
    a.addEventListener('ended', () => {
      if (a !== currentAudio) return;
      stopSyncLoop();
      const src = srcOf(a);
      for (const fn of [..._endedHandlers]) {
        try { fn(src); } catch (_) {}
      }
    });
  });

  try { window.__mrAudioDebug = getAudioDebug; } catch (_) {}

  return currentAudio;
}

let _silentUrl = null;

function _silentWavUrl() {
  if (_silentUrl) return _silentUrl;
  try {
    const n = 8000;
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
    for (let i = 44; i < len; i++) b[i] = 128;
    _silentUrl = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  } catch (_) {}
  return _silentUrl;
}

export function unlockAudio() {
  return new Promise((resolve) => {
    const realPlaying = currentAudio && !currentAudio.paused && isStreamSrc(currentAudio);
    if (unlocked || realPlaying) { unlocked = true; resolve(true); return; }

    if (!currentAudio) initAudio();
    if (!currentAudio) { resolve(false); return; }

    /* ============ ★ PATCH 3: PENDING SONG GUARD (CRITICAL) ============
     * Agar SONG pending hai (src set + play autoplay-block ho ke paused
     * baithi hai) — unlock dance uska src OVERWRITE karke silent-wav
     * laga deta tha = song MURDER. Ab: usi song ko gesture-context me
     * seedha khelo. Play chala = unlocked. Fail ho = src KO HAATH MAT
     * LAGAO — audio.js ka pointerdown-retry khud theek karega.
     * (anyTapUnlock v2 isliye is patch ke BINA kaam nahi karta!) */
    if (currentAudio.paused && isStreamSrc(currentAudio)) {
      const p = currentAudio.play();
      const done = (ok) => { if (ok) unlocked = true; resolve(ok); };
      if (p && p.then) { p.then(() => done(true)).catch(() => done(false)); }
      else { done(true); }
      return;
    }

    const sources = [];
    const wav = _silentWavUrl();
    if (wav) sources.push(wav);
    sources.push('data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA/+M4wAAAAAAAAAAAAElhbmWUl8uB9D4F//////////+sOAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');

    const fail = () => {
      try { currentAudio.volume = 1; currentAudio.muted = false; } catch (_) {}
      try { currentAudio.pause(); } catch (_) {}
      try { currentAudio.removeAttribute('src'); currentAudio.load(); } catch (_) {}
      resolve(false);
    };

    let idx = 0;
    const tryNext = () => {
      if (idx >= sources.length) { fail(); return; }
      const src = sources[idx++];
      try {
        currentAudio.src = src;
        currentAudio.volume = 0;
        const p = currentAudio.play();
        if (p && p.then) {
          p.then(() => {
            try { currentAudio.pause(); } catch (_) {}
            try { currentAudio.volume = 1; currentAudio.muted = false; } catch (_) {}
            try { currentAudio.removeAttribute('src'); currentAudio.load(); } catch (_) {}

            /* FIX E: nextAudio ko bhi bless — swap-safe iOS */
            try {
              if (nextAudio) {
                nextAudio.src = src;
                nextAudio.volume = 0;
                const p2 = nextAudio.play();
                if (p2 && p2.then) {
                  p2.then(() => {
                    try { nextAudio.pause(); } catch (_) {}
                    try { nextAudio.volume = 1; } catch (_) {}
                    try { nextAudio.removeAttribute('src'); } catch (_) {}
                  }).catch(() => {});
                }
              }
            } catch (_) {}

            unlocked = true;
            resolve(true);
          }).catch(tryNext);
        } else {
          try { currentAudio.volume = 1; } catch (_) {}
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
    if (!isFinite(sTime)) return;
    const now = Date.now();
    const newOffset = sTime - now;
    if (!hasOffset || Math.abs(newOffset - serverOffset) > 1500) {
      serverOffset = newOffset;
      hasOffset = true;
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

function applyVolume(a) {
  try { a.volume = userVolume; a.muted = (userVolume === 0); } catch (_) {}
}

/* The preload element must never be audible. Pausing it costs nothing and
   stops any stray playback from bleeding into the current song. */
function silenceNext() {
  if (!nextAudio) return;
  try { nextAudio.pause(); } catch (_) {}
}

export function hasCurrentSource(videoId, mode = 'audio') {
  return !!(currentAudio && sameSrc(currentAudio, streamUrl(videoId, mode)));
}

export function playSong(current) {
  if (!currentAudio || !current) return;
  const mode = current.mode || 'audio';
  activeMode = mode;
  silenceNext();

  applyVolume(currentAudio);

  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;

  if (elapsed > (current.duration || Infinity)) return;

  const url = streamUrl(current.video_id, mode);
  const same = sameSrc(currentAudio, url);
  if (!same) {
    currentAudio.src = url;
  }
  lastSeekAt = 0;

  /* Re-entering the room from the floating player must not seek a stream
     that is already playing correctly. */
  if (!same || currentAudio.paused
      || Math.abs(currentAudio.currentTime - elapsed) > 1.5) {
    try { currentAudio.currentTime = Math.max(0, elapsed); } catch (_) {}
  }

  if (_onPlaying) {
    try { currentAudio.removeEventListener('playing', _onPlaying); } catch (_) {}
    _onPlaying = null;
  }
  const onPlaying = () => {
    try { currentAudio.removeEventListener('playing', onPlaying); } catch (_) {}
    if (_onPlaying === onPlaying) _onPlaying = null;
    const exp = (nowMs() - target) / 1000;
    if (Math.abs(currentAudio.currentTime - exp) > 1.0) {
      try { currentAudio.currentTime = Math.max(0, exp); } catch (_) {}
    }
  };
  _onPlaying = onPlaying;
  currentAudio.addEventListener('playing', onPlaying);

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
  silenceNext();
  applyVolume(currentAudio);
  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;
  if (elapsed > (current.duration || Infinity)) return;
  const url = streamUrl(current.video_id, 'video');
  if (!sameSrc(currentAudio, url)) currentAudio.src = url;
  lastSeekAt = 0;
  try { currentAudio.currentTime = Math.max(0, elapsed); } catch (_) {}
  currentAudio.play().catch(() => {
    const retry = () => { currentAudio.play().catch(() => {}); };
    document.addEventListener('pointerdown', retry, { once: true });
  });
  startSyncLoop(current);
}

export function switchToNext(current) {
  if (!currentAudio || !current) return;
  const mode = current.mode || 'audio';
  const nextSrc = streamUrl(current.video_id, mode);
  const preloaded = sameSrc(nextAudio, nextSrc);

  // Stop both elements before changing which one is current. The outgoing
  // song used to keep playing after the swap: it became nextAudio while the
  // new song started as currentAudio, so Skip played two songs together.
  silenceNext();
  try { currentAudio.pause(); } catch (_) {}

  if (preloaded) {
    const outgoing = currentAudio;
    [currentAudio, nextAudio] = [nextAudio, currentAudio];
    try { outgoing.removeAttribute('src'); outgoing.load(); } catch (_) {}
  } else {
    currentAudio.src = nextSrc;
  }
  applyVolume(currentAudio);

  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;
  if (elapsed > (current.duration || Infinity)) return;
  lastSeekAt = 0;
  try { currentAudio.currentTime = Math.max(0, elapsed); } catch (_) {}
  currentAudio.play().catch(() => {
    const retry = () => { currentAudio.play().catch(() => {}); };
    document.addEventListener('pointerdown', retry, { once: true });
  });
  startSyncLoop(current);
}

export function preloadNext(videoId, mode = 'audio') {
  if (!nextAudio || !videoId) return;
  const url = streamUrl(videoId, mode);
  if (sameSrc(nextAudio, url)) return;
  nextAudio.src = url;
  nextAudio.preload = 'auto';
  applyVolume(nextAudio);
  try { nextAudio.load(); } catch (_) {}
}

export function isNextPreloaded(videoId, mode = 'audio') {
  if (!nextAudio || !videoId) return false;
  return sameSrc(nextAudio, streamUrl(videoId, mode));
}

export function pauseLocal() {
  if (currentAudio && !currentAudio.paused) currentAudio.pause();
}

export function resumeLocal(current, seek = true) {
  if (!currentAudio || !current) return;
  applyVolume(currentAudio);
  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;
  if (seek && isFinite(elapsed)
      && Math.abs(currentAudio.currentTime - elapsed) > 1.5) {
    try { currentAudio.currentTime = Math.max(0, elapsed); } catch (_) {}
  }
  if (currentAudio.paused && srcOf(currentAudio)) {
    currentAudio.play().catch(() => {
      const retry = () => { currentAudio.play().catch(() => {}); };
      document.addEventListener('pointerdown', retry, { once: true });
    });
  }
}

export function stopAudio() {
  stopSyncLoop();
  if (_onPlaying && currentAudio) {
    try { currentAudio.removeEventListener('playing', _onPlaying); } catch (_) {}
    _onPlaying = null;
  }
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
  let vol = Number(v);
  if (!isFinite(vol)) return;
  vol = Math.min(1, Math.max(0, vol));
  userVolume = vol;
  if (currentAudio) applyVolume(currentAudio);
  if (nextAudio) applyVolume(nextAudio);
}

export function isPlaying() {
  return !!(currentAudio && !currentAudio.paused && srcOf(currentAudio));
}

export function getCurrentPosition() {
  if (!currentAudio || !srcOf(currentAudio)) return 0;
  return currentAudio.currentTime;
}

function startSyncLoop(current) {
  stopSyncLoop();
  const songInfo = current;
  syncTimer = setInterval(() => {
    if (!currentAudio || !srcOf(currentAudio)) return;
    if (currentAudio.paused) return;
    const target = new Date(songInfo.started_at).getTime();
    const expected = (nowMs() - target) / 1000;
    const actual = currentAudio.currentTime;
    const diff = Math.abs(actual - expected);

    if (diff > DRIFT_THRESHOLD) {
      const now = Date.now();
      if (now - lastSeekAt > SEEK_COOLDOWN) {
        lastSeekAt = now;
        try { currentAudio.currentTime = expected; } catch (_) {}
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

export function onAudioError(fn) {
  _errorHandler = (typeof fn === 'function') ? fn : null;
}

/* Natural end-of-song hook. Room/mini-player use it to reconcile state
   when the server's auto-next broadcast was missed (e.g. a dead WS). */
export function onAudioEnded(fn) {
  if (typeof fn !== 'function') return () => {};
  _endedHandlers.add(fn);
  return () => _endedHandlers.delete(fn);
}

/* DEBUG TOOL — console se __mrAudioDebug() */
export function getAudioDebug() {
  const info = (a) => a ? {
    src: srcOf(a),
    paused: a.paused,
    currentTime: a.currentTime,
    readyState: a.readyState,
    networkState: a.networkState,
    volume: a.volume,
    muted: a.muted,
    error: a.error ? { code: a.error.code, msg: a.error.message } : null,
  } : null;
  return {
    unlocked,
    serverOffset,
    current: info(currentAudio),
    next: info(nextAudio),
  };
}

export function destroyAudio() {
  stopSyncLoop();
  _endedHandlers.clear();
  unlocked = false;
  activeMode = 'audio';
  hasOffset = false;
  serverOffset = 0;
  _onPlaying = null;
  for (const a of [currentAudio, nextAudio]) {
    if (a) {
      try { a.pause(); } catch (_) {}
      try { a.removeAttribute('src'); } catch (_) {}
      try { a.load(); } catch (_) {}
    }
  }
  currentAudio = null;
  nextAudio = null;
}

export function isUnlocked() {
  return unlocked;
}
