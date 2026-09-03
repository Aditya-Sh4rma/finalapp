let currentAudio = null;
let nextAudio = null;
let unlocked = false;
let serverOffset = 0;
let hasOffset = false;          /* FIX: pehli measurement hamesha accept —
                                   pehle <1.5s ka clock offset kabhi learn
                                   nahi hota tha (permanent desync) */
let lastSeekAt = 0;
let syncTimer = null;
let activeMode = 'audio';
let userVolume = 1;             /* FIX: user volume track — unlock-fail
                                   volume-0 bug ka safety net */
let _errorHandler = null;       /* FIX: stream fail pe callback — pehle
                                   silent death thi, koi pata nahi chalta */
let _onPlaying = null;          /* FIX: purane 'playing' listeners ka track
                                   (stale seek bug) */

const DRIFT_THRESHOLD = 2.5;
const SEEK_COOLDOWN = 8000;
const SYNC_INTERVAL = 30000;

/* FIX: src compare hamesha getAttribute() se karo — .src property
   ABSOLUTE url return karta hai, hum relative set karte hain.
   Pehle includes(video_id) substring match tha (collision bug) */
function srcOf(a) {
  return a ? (a.getAttribute('src') || '') : '';
}

export function initAudio() {
  if (currentAudio) return currentAudio;
  currentAudio = new Audio();
  nextAudio = new Audio();
  currentAudio.preload = 'auto';
  nextAudio.preload = 'auto';

  /* FIX: error listeners dono elements pe (swap ke baad bhi kaam karein) */
  [currentAudio, nextAudio].forEach((a) => {
    a.addEventListener('error', () => {
      const src = srcOf(a);
      if (_errorHandler && src.startsWith('/api/')) {
        try { _errorHandler(src); } catch (_) {}
      }
    });
    /* FIX: song natural end pe sync loop band — warna loop
       duration ke aage seek karta rehta tha */
    a.addEventListener('ended', () => {
      if (a === currentAudio) stopSyncLoop();
    });
  });
  return currentAudio;
}

let _silentUrl = null;

function _silentWavUrl() {
  if (_silentUrl) return _silentUrl;
  try {
    /* FIX: 1s silent WAV (pehle 0.1s tha) — kuch WebViews/Telegram
       WebView ultra-short clip ko "real play" count nahi karte the,
       isliye unlock silently fail hota tha (Enable Sound overlay
       isi wajah se baar-baar dikhta tha) */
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
    for (let i = 44; i < len; i++) b[i] = 128; /* silence */
    _silentUrl = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  } catch (_) {}
  return _silentUrl;
}

export function unlockAudio() {
  return new Promise((resolve) => {
    /* FIX: agar already unlocked hai YA real song baj rahi hai to
       unlock mat bolo — warna unlock chalu hone pe chalti song ka
       src overwrite karke music maar deta tha */
    const realPlaying = currentAudio && !currentAudio.paused
      && srcOf(currentAudio).startsWith('/api/');
    if (unlocked || realPlaying) { unlocked = true; resolve(true); return; }

    if (!currentAudio) initAudio();
    if (!currentAudio) { resolve(false); return; }

    const sources = [];
    const wav = _silentWavUrl();
    if (wav) sources.push(wav);
    sources.push('data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA/+M4wAAAAAAAAAAAAElhbmWUl8uB9D4F//////////+sOAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');

    /* FIX (CRITICAL): FAIL path pe bhi volume restore — pehle dono
       sources fail hote to volume 0 pe stuck reh jata tha aur aage
       ki saari songs SILENT bajti thi */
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
            /* FIX: success pe volume restore (yahi pe tha, ab fail
               path pe bhi hai) */
            try { currentAudio.volume = 1; currentAudio.muted = false; } catch (_) {}
            try { currentAudio.removeAttribute('src'); currentAudio.load(); } catch (_) {}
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
    if (!isFinite(sTime)) return;          /* FIX: invalid date guard */
    const now = Date.now();
    const newOffset = sTime - now;
    /* FIX: PEHLI measurement hamesha accept — pehle |1400-0| < 1500
       reject hota tha aur client hamesha 1.5s desynced rehta tha */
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

/* FIX: user volume apply helper (iOS-safe: volume read-only hai
   wahan, 0 ke liye muted use karo) */
function applyVolume(a) {
  try { a.volume = userVolume; a.muted = (userVolume === 0); } catch (_) {}
}

export function playSong(current) {
  if (!currentAudio || !current) return;
  const mode = current.mode || 'audio';
  activeMode = mode;

  applyVolume(currentAudio);   /* FIX: stuck volume safety net */

  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;

  if (elapsed > (current.duration || Infinity)) return;

  const url = streamUrl(current.video_id, mode);
  /* FIX: SAME url pe src reset MAT karo — browser same URL pe bhi
   poora stream re-fetch karta tha. Yahi bubble→room entry aur
   resume pe stutter ka ek cause tha. Sirf seek+play karo. */
  if (srcOf(currentAudio) !== url) {
    currentAudio.src = url;
  }
  lastSeekAt = 0;              /* FIX: per-song reset — pehle purane
                                   song ka cooldown naye song pe lagta tha */

  try { currentAudio.currentTime = Math.max(0, elapsed); } catch (_) {}

  /* FIX: 'playing' event par EK baar turant re-sync — buffering
     mein 3-5s guzar jaate the, user pura song utna hi peeche sun
     leta tha (30s sync loop se pehle). Ab actual playback start hote
     hi position correct ho jayegi. */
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
  applyVolume(currentAudio);
  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;
  if (elapsed > (current.duration || Infinity)) return;
  const url = streamUrl(current.video_id, 'video');
  if (srcOf(currentAudio) !== url) currentAudio.src = url;
  lastSeekAt = 0;
  try { currentAudio.currentTime = Math.max(0, elapsed); } catch (_) {}
  /* FIX: retry fallback missing tha (play fail = kabhi nahi bajta) */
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
  /* FIX: EXACT URL match (pehle includes(videoId) substring tha) */
  if (srcOf(nextAudio) === nextSrc) {
    [currentAudio, nextAudio] = [nextAudio, currentAudio];
  } else {
    currentAudio.src = nextSrc;
  }
  applyVolume(currentAudio);   /* FIX: swap ke baad naya element */

  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;
  if (elapsed > (current.duration || Infinity)) return;  /* FIX: guard missing tha */
  lastSeekAt = 0;              /* FIX: per-song reset */
  try { currentAudio.currentTime = Math.max(0, elapsed); } catch (_) {}
  /* FIX: retry fallback missing tha */
  currentAudio.play().catch(() => {
    const retry = () => { currentAudio.play().catch(() => {}); };
    document.addEventListener('pointerdown', retry, { once: true });
  });
  startSyncLoop(current);
}

export function preloadNext(videoId, mode = 'audio') {
  if (!nextAudio || !videoId) return;
  const url = streamUrl(videoId, mode);
  if (srcOf(nextAudio) === url) return;   /* FIX: exact match */
  nextAudio.src = url;
  nextAudio.preload = 'auto';
  applyVolume(nextAudio);      /* FIX: preloaded element bhi volume pe */
  try { nextAudio.load(); } catch (_) {}
}

/* FIX: naya export — room.js isse check karega ki next song preloaded
   hai ya nahi, phir switchToNext use karega (gapless transition) */
export function isNextPreloaded(videoId, mode = 'audio') {
  if (!nextAudio || !videoId) return false;
  return srcOf(nextAudio) === streamUrl(videoId, mode);
}

export function pauseLocal() {
  if (currentAudio && !currentAudio.paused) currentAudio.pause();
}

export function resumeLocal(current) {
  if (!currentAudio || !current) return;
  applyVolume(currentAudio);   /* FIX: safety net */
  const target = new Date(current.started_at).getTime();
  const elapsed = (nowMs() - target) / 1000;
  if (isFinite(elapsed) && Math.abs(currentAudio.currentTime - elapsed) > 1.5) {
    try { currentAudio.currentTime = Math.max(0, elapsed); } catch (_) {}
  }
  if (currentAudio.paused && srcOf(currentAudio)) {
    /* FIX: retry fallback add (resume fail = music dead) */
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
  vol = Math.min(1, Math.max(0, vol));   /* FIX: clamp — 0-100 scale bheje
                                            to IndexSizeError aata tha */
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
    if (currentAudio.paused) return;     /* FIX: paused state mein seek
                                             mat karo (harmless weirdness) */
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

/* FIX: naya export — room.js stream errors handle kar payega
   (abhi tak error pe player chup-chaap marta tha) */
export function onAudioError(fn) {
  _errorHandler = (typeof fn === 'function') ? fn : null;
}

export function destroyAudio() {
  stopSyncLoop();
  unlocked = false;
  activeMode = 'audio';
  hasOffset = false;           /* FIX: offset state bhi reset */
  serverOffset = 0;
  _onPlaying = null;
  /* FIX: src='' galat pattern tha (browser page URL ko audio ki
     tarah load karta tha → error noise) — proper cleanup */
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
