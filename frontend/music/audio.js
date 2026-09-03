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

export function unlockAudio() {
  return new Promise((resolve) => {
    if (unlocked || !currentAudio) {
      unlocked = true;
      resolve(true);
      return;
    }
    try {
      currentAudio.src = 'data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA/+M4wAAAAAAAAAAAAElhbmWUl8uB9D4F//////////+sOAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
      currentAudio.volume = 0;
      currentAudio.play().then(() => {
        currentAudio.pause();
        currentAudio.volume = 1;
        unlocked = true;
        resolve(true);
      }).catch(() => {
        currentAudio.volume = 1;
        resolve(false);
      });
    } catch (_) {
      resolve(false);
    }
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
