let currentAudio = null;
let nextAudio = null;
let unlocked = false;
let serverOffset = 0;
let hasOffset = false;          /* FIX: pehli measurement hamesha accept */
let lastSeekAt = 0;
let syncTimer = null;
let userVolume = 1;             /* FIX: user volume track */
let _errorHandler = null;       /* FIX: stream fail pe callback */
let _onPlaying = null;          /* FIX: purane 'playing' listeners ka track */
let _retryFn = null;
let _intentionallyPaused = false;
const _endedHandlers = new Set();
const _bufferingHandlers = new Set();

function notifyBuffering(v) {
  for (const fn of [..._bufferingHandlers]) {
    try { fn(!!v); } catch (_) {}
  }
}

/* Tell the Home BGM controller (and any other listener) when the shared Music
   Room player actually starts or stops. Detached Audio objects are invisible
   to DOM queries, so this event is the reliable clash guard. */
function emitPlayback(playing) {
  try {
    window.dispatchEvent(new CustomEvent('wr:music-playback', {
      detail: { playing: !!playing },
    }));
  } catch (_) {}
}

function clearPlayRetry() {
  if (!_retryFn) return;
  try { document.removeEventListener('pointerdown', _retryFn); } catch (_) {}
  _retryFn = null;
}

function schedulePlayRetry() {
  clearPlayRetry();
  const fn = () => {
    clearPlayRetry();
    if (_intentionallyPaused || !currentAudio || !srcOf(currentAudio)) return;
    currentAudio.play().catch(() => {});
  };
  _retryFn = fn;
  document.addEventListener('pointerdown', fn, { once: true });
}

const DRIFT_THRESHOLD = 2.5;
const SEEK_COOLDOWN = 8000;
const SYNC_INTERVAL = 30000;

/* ============ STALL RECOVERY ============
 * A dead range request can leave <audio> stuck in waiting/stalled forever —
 * Telegram's WebView does not always fire `playing` again. After 8s without
 * any progress make one clean recovery (seek to the server-clock position,
 * or reload in place), then stay quiet for 15s. */
const STALL_AFTER = 8000;
const STALL_COOLDOWN = 15000;
let _stallTimer = null;
let _stallMark = 0;
let _lastStallAt = 0;
let _activeSong = null;

function clearStallWatch() {
  if (_stallTimer) {
    clearTimeout(_stallTimer);
    _stallTimer = null;
  }
}

function armStallWatch(a) {
  if (_stallTimer || !a || a !== currentAudio) return;
  _stallMark = a.currentTime;
  _stallTimer = setTimeout(() => {
    _stallTimer = null;
    if (!a || a !== currentAudio) return;
    if (a.paused || !isStreamSrc(a)) return;
    /* Anything moved = the browser recovered on its own. */
    if (Math.abs(a.currentTime - _stallMark) > 0.35) return;

    const now = Date.now();
    if (now - _lastStallAt < STALL_COOLDOWN) return;
    _lastStallAt = now;

    const song = _activeSong;
    let expected = 0;
    try {
      const started = song && new Date(song.started_at).getTime();
      if (started && isFinite(started)) {
        expected = Math.max(0, (nowMs() - started) / 1000);
      }
    } catch (_) {}
    const dur = song && isFinite(song.duration) ? song.duration : Infinity;
    if (isFinite(dur)) expected = Math.min(expected, Math.max(0, dur - 1));

    try {
      if (expected > a.currentTime + 3) {
        /* Fresh range request at the live position — this also resets a
           half-open HTTP response that WKWebView will never resume. */
        a.currentTime = expected;
        a.play().catch(() => {});
      } else {
        const pos = a.currentTime;
        a.addEventListener('loadedmetadata', () => {
          try {
            if (pos > 0.5 && Math.abs(a.currentTime - pos) > 0.5) {
              a.currentTime = pos;
            }
          } catch (_) {}
          a.play().catch(() => {});
        }, { once: true });
        a.load();
      }
    } catch (_) {}
  }, STALL_AFTER);
}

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
      if (a !== currentAudio) return;
      clearStallWatch();
      notifyBuffering(false);
      emitPlayback(false);
      if (_errorHandler && isStreamSrc(a)) {
        try { _errorHandler(srcOf(a)); } catch (_) {}
      }
    });
    a.addEventListener('waiting', () => {
      if (a === currentAudio && !a.paused && isStreamSrc(a)) {
        notifyBuffering(true);
        armStallWatch(a);
      }
    });
    a.addEventListener('stalled', () => {
      if (a === currentAudio && !a.paused && isStreamSrc(a)) {
        notifyBuffering(true);
        armStallWatch(a);
      }
    });
    a.addEventListener('playing', () => {
      if (a !== currentAudio) return;
      clearPlayRetry();
      clearStallWatch();
      notifyBuffering(false);
      emitPlayback(true);
    });
    a.addEventListener('canplay', () => {
      if (a === currentAudio) {
        clearStallWatch();
        notifyBuffering(false);
      }
    });
    a.addEventListener('pause', () => {
      if (a === currentAudio) {
        clearStallWatch();
        notifyBuffering(false);
        emitPlayback(false);
      }
    });
    a.addEventListener('ended', () => {
      if (a !== currentAudio) return;
      clearStallWatch();
      notifyBuffering(false);
      emitPlayback(false);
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
  _intentionallyPaused = false;
  clearPlayRetry();
  const mode = current.mode || 'audio';
  silenceNext();

  applyVolume(currentAudio);

  const target = new Date(current.started_at).getTime();
  const elapsed = Math.max(0, (nowMs() - target) / 1000);
  const dur = current.duration || Infinity;

  if (elapsed > dur) return;

  const url = streamUrl(current.video_id, mode);
  const same = sameSrc(currentAudio, url) && !currentAudio.error;
  if (!same) {
    notifyBuffering(true);
    currentAudio.src = url;
  }
  lastSeekAt = 0;

  /* Avoid forcing a range-seek for a fresh start (<1.8s) or an already
     synced stream when re-entering the room from the mini player. */
  if (!same) {
    if (elapsed > 1.8) {
      const seekInit = () => {
        const exp = Math.max(0, (nowMs() - target) / 1000);
        if (exp < dur - 2) {
          try { currentAudio.currentTime = exp; } catch (_) {}
        }
      };
      if (currentAudio.readyState >= 1) seekInit();
      else currentAudio.addEventListener('loadedmetadata', seekInit, { once: true });
    }
  } else if (currentAudio.paused
      || Math.abs(currentAudio.currentTime - elapsed) > 2.5) {
    try { currentAudio.currentTime = elapsed; } catch (_) {}
  }

  if (_onPlaying) {
    try { currentAudio.removeEventListener('playing', _onPlaying); } catch (_) {}
    _onPlaying = null;
  }
  const onPlaying = () => {
    try { currentAudio.removeEventListener('playing', onPlaying); } catch (_) {}
    if (_onPlaying === onPlaying) _onPlaying = null;
    const exp = Math.max(0, (nowMs() - target) / 1000);
    if (exp < dur - 2 && Math.abs(currentAudio.currentTime - exp) > 2.5) {
      try { currentAudio.currentTime = exp; } catch (_) {}
    }
  };
  _onPlaying = onPlaying;
  currentAudio.addEventListener('playing', onPlaying);

  currentAudio.play().catch(() => {
    notifyBuffering(false);
    schedulePlayRetry();
  });

  startSyncLoop(current);
}

export function switchToNext(current) {
  if (!currentAudio || !current) return;
  const mode = current.mode || 'audio';
  const nextSrc = streamUrl(current.video_id, mode);
  const preloaded = sameSrc(nextAudio, nextSrc)
    && !nextAudio.error && nextAudio.readyState >= 2;

  if (!preloaded) {
    playSong(current);
    return;
  }

  _intentionallyPaused = false;
  clearPlayRetry();
  silenceNext();
  try { currentAudio.pause(); } catch (_) {}

  const outgoing = currentAudio;
  [currentAudio, nextAudio] = [nextAudio, currentAudio];
  try { outgoing.removeAttribute('src'); outgoing.load(); } catch (_) {}
  applyVolume(currentAudio);

  const target = new Date(current.started_at).getTime();
  const elapsed = Math.max(0, (nowMs() - target) / 1000);
  if (elapsed > (current.duration || Infinity)) return;
  lastSeekAt = 0;
  if (Math.abs(currentAudio.currentTime - elapsed) > 1.8) {
    try { currentAudio.currentTime = elapsed; } catch (_) {}
  }
  currentAudio.play().catch(schedulePlayRetry);
  startSyncLoop(current);
}

export function preloadNext(videoId, mode = 'audio') {
  if (!nextAudio || !videoId) return;
  const url = streamUrl(videoId, mode);
  if (sameSrc(nextAudio, url) && !nextAudio.error) return;
  nextAudio.src = url;
  nextAudio.preload = 'auto';
  applyVolume(nextAudio);
  try { nextAudio.load(); } catch (_) {}
}

export function isNextPreloaded(videoId, mode = 'audio') {
  if (!nextAudio || !videoId) return false;
  return sameSrc(nextAudio, streamUrl(videoId, mode))
    && !nextAudio.error && nextAudio.readyState >= 2;
}

export function pauseLocal() {
  _intentionallyPaused = true;
  clearPlayRetry();
  clearStallWatch();
  stopSyncLoop();
  notifyBuffering(false);
  if (currentAudio && !currentAudio.paused) currentAudio.pause();
}

export function resumeLocal(current, seek = true) {
  if (!currentAudio || !current) return;
  _intentionallyPaused = false;
  clearPlayRetry();
  applyVolume(currentAudio);
  const target = new Date(current.started_at).getTime();
  const elapsed = Math.max(0, (nowMs() - target) / 1000);
  if (seek && isFinite(elapsed)
      && Math.abs(currentAudio.currentTime - elapsed) > 2.0) {
    try { currentAudio.currentTime = elapsed; } catch (_) {}
  }
  if (currentAudio.paused && srcOf(currentAudio)) {
    currentAudio.play().catch(schedulePlayRetry);
  }
  if (seek) startSyncLoop(current);
}

export function stopAudio() {
  _intentionallyPaused = true;
  clearPlayRetry();
  clearStallWatch();
  notifyBuffering(false);
  emitPlayback(false);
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
  _activeSong = current;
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

export function onAudioBuffering(fn) {
  if (typeof fn !== 'function') return () => {};
  _bufferingHandlers.add(fn);
  return () => _bufferingHandlers.delete(fn);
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
  _intentionallyPaused = true;
  clearPlayRetry();
  clearStallWatch();
  notifyBuffering(false);
  emitPlayback(false);
  stopSyncLoop();
  _endedHandlers.clear();
  _bufferingHandlers.clear();
  unlocked = false;
  _activeSong = null;
  _lastStallAt = 0;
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

/* Shared, non-import bridge: Home BGM can ask whether Music Room is playing
   without pulling the whole audio module into the first-screen bundle. */
try {
  window.__wrMusicAudioPlaying = isPlaying;
} catch (_) {}
