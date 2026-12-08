import { api, devAuth, authHeaders } from '../js/api.js?v=20261207e';
import { el } from '../js/ui.js?v=20261207e';
import { navigate } from '../js/router.js?v=20261207e';
import { mediaSource } from '../js/mediaShield.js?v=20261207e';
import { haptic, isTelegram, wsAuthProtocols } from '../js/tg.js?v=20261207e';
import { playSong, stopAudio, pauseLocal, resumeLocal, isPlaying,
         getCurrentPosition, syncServerTime, onAudioEnded, nowMs,
         preloadNext, isNextPreloaded, switchToNext,
         hasCurrentSource } from './audio.js?v=20261207e';

const SIZE = 60;
const FLING_SPEED = 1.2;
const IDLE_MS = 6000;
const POS_KEY = 'mr_bubble_pos2';
const PONG_TIMEOUT = 90000;
const RING_R = 31;
const RING_C = 2 * Math.PI * RING_R;

const P_PAUSE = '<path d="M7 5v14M17 5v14"/>';
const P_PLAY  = '<path d="M8 5v14l11-7z"/>';
const P_ROOM  = '<path d="M15 18l-6-6 6-6"/>';

function ic(paths) {
  const s = el('span', {});
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  return s;
}

let session = null;
let hidden = false;
let nullStreak = 0;
let endedTimer = null;

/* Natural end-of-song recovery while the room page is closed. */
onAudioEnded((src) => {
  if (!session || hidden) return;
  /* Capture the ended song now — session.cur may already be the next one
     when the timer fires. */
  const endedId = (String(src || '').match(/\/(?:music\/)?stream\/([^?/]+)/) || [])[1];
  const ended = session.cur;
  if (!ended || !endedId || ended.video_id !== endedId || ended.paused) return;
  clearTimeout(endedTimer);
  endedTimer = setTimeout(async () => {
    if (!session) return;
    const shown = session.cur;
    if (!shown || shown.video_id !== ended.video_id
        || shown.started_at !== ended.started_at) return;
    try {
      const r = await api.get(`/music/rooms/${session.roomId}`);
      if (!session) return;
      const cur = r.room.current;
      const sameSong = cur && cur.video_id === ended.video_id
        && cur.started_at === ended.started_at;
      /* Do not restart a song whose audio already ended. */
      if (!sameSong) {
        applyState(r.room);
        return;
      }
      if (!(r.room.queue || []).length) return;
      await api.post(`/music/rooms/${session.roomId}/advance`,
        { video_id: ended.video_id, started_at: ended.started_at },
        { timeout: 12000 });
      const r2 = await api.get(`/music/rooms/${session.roomId}`);
      if (!session) return;
      const cur2 = r2.room.current;
      if (cur2 && cur2.video_id === ended.video_id
          && cur2.started_at === ended.started_at) return;
      applyState(r2.room);
    } catch (_) {}
  }, 1600);
});
let bubbleEl = null, discEl = null, thumbEl = null, noteEl = null,
    panelEl = null, playBtn = null, titleEl = null, roomBtn = null,
    ringProgEl = null;
let pos = { x: 0, y: 0 };
let expanded = false;
let idleTimer = null;
let progTimer = null;
let safeBottom = 0;

function refreshSafeBottom() {
  try {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;left:0;bottom:0;height:0;visibility:hidden;'
      + 'pointer-events:none;padding-bottom:env(safe-area-inset-bottom,0px)';
    document.body.append(probe);
    safeBottom = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
    probe.remove();
  } catch (_) { safeBottom = 0; }
}

let ws = null, pingTimer = null, reconnectTimer = null, pollTimer = null;
let lastWsMsg = 0;
let beaconRoomId = null;
let beaconBound = false, routeBound = false, resizeBound = false;

function clampPos(p) {
  const maxX = Math.max(8, window.innerWidth - SIZE - 8);
  const maxY = Math.max(8, window.innerHeight - SIZE - safeBottom - 8);
  return { x: Math.min(Math.max(8, p.x), maxX), y: Math.min(Math.max(8, p.y), maxY) };
}

function defaultPos() {
  let lift = 74;
  try {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue('--tabbar-h');
    const n = parseFloat(raw);
    if (isFinite(n) && n > 0) lift = n + 14;
  } catch (_) {}
  return clampPos({
    x: window.innerWidth - SIZE - 14,
    y: window.innerHeight - SIZE - lift - safeBottom,
  });
}

function loadPos() {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
    if (p && isFinite(p.x) && isFinite(p.y)) return clampPos(p);
  } catch (_) {}
  return null;
}

function savePos(p) { try { localStorage.setItem(POS_KEY, JSON.stringify(p)); } catch (_) {} }

function setTransform(p) { if (bubbleEl) bubbleEl.style.transform = `translate(${p.x}px, ${p.y}px)`; }

function makeRing() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 68 68');
  svg.classList.add('mr-bub-ring');
  const mk = (cls) => {
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('cx', '34');
    c.setAttribute('cy', '34');
    c.setAttribute('r', String(RING_R));
    c.setAttribute('fill', 'none');
    c.setAttribute('stroke-width', '2.5');
    c.setAttribute('stroke-linecap', 'round');
    c.classList.add(cls);
    svg.append(c);
    return c;
  };
  mk('track');
  const prog = mk('prog');
  prog.style.strokeDasharray = String(RING_C);
  prog.style.strokeDashoffset = String(RING_C);
  return { svg, prog };
}

function ensureProgTimer() {
  if (progTimer) clearInterval(progTimer);
  progTimer = setInterval(() => {
    if (!ringProgEl || !session || !session.cur) return;
    const dur = session.cur.duration || 0;
    if (!dur) return;
    const t = getCurrentPosition();
    if (!isFinite(t)) return;
    const p = Math.min(1, Math.max(0, t / dur));
    ringProgEl.style.strokeDashoffset = String(RING_C * (1 - p));
  }, 500);
}

function stopProgTimer() {
  if (progTimer) { clearInterval(progTimer); progTimer = null; }
}

function buildBubble() {
  if (bubbleEl) return;
  refreshSafeBottom();

  thumbEl = el('img', { class: 'mr-bub-thumb', alt: '', referrerpolicy: 'no-referrer' });
  noteEl = el('span', { class: 'mr-bub-note', text: '♪' });
  discEl = el('div', { class: 'mr-bub-disc' }, thumbEl,
    el('div', { class: 'mr-bub-shade' }), noteEl);

  playBtn = el('button', { class: 'mr-bub-btn', 'aria-label': 'Pause' });
  titleEl = el('span', { class: 'mr-bub-title' });
  roomBtn = el('button', { class: 'mr-bub-room', 'aria-label': 'Open room' }, ic(P_ROOM));
  panelEl = el('div', { class: 'mr-bub-panel' }, playBtn, titleEl, roomBtn);

  const ring = makeRing();
  ringProgEl = ring.prog;

  bubbleEl = el('div', { class: 'mr-bubble' }, ring.svg, discEl, panelEl);

  playBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePause(); });
  roomBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (session) navigate(`/music/room/${session.roomId}`);
  });

  bindPointer();
  document.addEventListener('pointerdown', onOutside, true);

  if (!resizeBound) {
    resizeBound = true;
    window.addEventListener('resize', () => {
      refreshSafeBottom();
      if (session && bubbleEl) { pos = clampPos(pos); setTransform(pos); }
    });
  }

  document.body.append(bubbleEl);
  ensureProgTimer();
}

function removeBubbleDom() {
  stopProgTimer();
  ringProgEl = null;
  document.removeEventListener('pointerdown', onOutside, true);
  if (bubbleEl) {
    bubbleEl.remove();
    bubbleEl = null; discEl = null; thumbEl = null; noteEl = null;
    panelEl = null; playBtn = null; titleEl = null; roomBtn = null;
  }
}

function onOutside(e) {
  if (!expanded || !bubbleEl) return;
  if (bubbleEl.contains(e.target)) return;
  collapse();
}

let pStart = null, pBase = null, pMoved = 0, downT = 0;
let pressTimer = null, longPressed = false;

function clearPressTimer() {
  if (!pressTimer) return;
  clearTimeout(pressTimer);
  pressTimer = null;
}

function bindPointer() {
  bubbleEl.addEventListener('pointerdown', (e) => {
    if (panelEl.contains(e.target)) return;
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    try { bubbleEl.setPointerCapture(e.pointerId); } catch (_) {}
    pStart = { x: e.clientX, y: e.clientY };
    pBase = { ...pos };
    pMoved = 0;
    downT = performance.now();
    longPressed = false;
    clearPressTimer();
    bubbleEl.classList.add('grab');
    bubbleEl.classList.remove('idle');
    clearTimeout(idleTimer);
    /* Long-press keeps the pause/song panel; a normal tap opens the room. */
    pressTimer = setTimeout(() => {
      pressTimer = null;
      if (!pStart) return;
      longPressed = true;
      if (!expanded) toggleExpand();
    }, 500);
  });

  bubbleEl.addEventListener('pointermove', (e) => {
    if (!pStart || longPressed) return;
    const dx = e.clientX - pStart.x, dy = e.clientY - pStart.y;
    pMoved = Math.max(pMoved, Math.hypot(dx, dy));
    if (pMoved >= 10) clearPressTimer();
    pos = { x: pBase.x + dx, y: pBase.y + dy };
    setTransform(pos);
  });

  bubbleEl.addEventListener('pointerup', (e) => {
    if (!pStart) return;
    clearPressTimer();
    const dt = Math.max(1, performance.now() - downT);
    const dx = e.clientX - pStart.x, dy = e.clientY - pStart.y;
    const dist = Math.hypot(dx, dy);
    const speed = dist / dt;
    pStart = null; pBase = null;
    bubbleEl.classList.remove('grab');

    if (longPressed) {
      longPressed = false;
      scheduleIdle();
      return;
    }
    if (speed > FLING_SPEED && dist > 60) {
      flingOut(dx / (dist || 1), dy / (dist || 1));
      return;
    }
    if (pMoved < 10) {
      haptic('light');
      if (session) navigate(`/music/room/${session.roomId}`);
      return;
    }
    pos = clampPos(pos);
    setTransform(pos);
    savePos(pos);
    scheduleIdle();
  });

  bubbleEl.addEventListener('pointercancel', () => {
    if (!pStart) return;
    clearPressTimer();
    longPressed = false;
    pStart = null; pBase = null;
    bubbleEl.classList.remove('grab');
    pos = clampPos(pos); setTransform(pos); savePos(pos);
    scheduleIdle();
  });
}

function flingOut(dirX, dirY) {
  if (!bubbleEl) return;
  haptic('heavy');
  bubbleEl.style.transition = 'transform .25s ease-in, opacity .25s ease-in';
  const far = Math.max(window.innerWidth, window.innerHeight) * 1.5;
  bubbleEl.style.transform = `translate(${pos.x + dirX * far}px, ${pos.y + dirY * far}px)`;
  bubbleEl.style.opacity = '0';
  setTimeout(() => {
    if (!bubbleEl) return;
    bubbleEl.style.transition = '';
    bubbleEl.style.opacity = '';
    leaveRoom();
  }, 260);
}

function toggleExpand() {
  haptic('light');
  expanded = !expanded;
  bubbleEl.classList.toggle('open', expanded);
  bubbleEl.classList.toggle('flip', pos.x < window.innerWidth / 2);
  if (expanded) updatePlayIcon();
  scheduleIdle();
}

function collapse() {
  expanded = false;
  if (bubbleEl) bubbleEl.classList.remove('open');
}

function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (bubbleEl && !expanded) bubbleEl.classList.add('idle');
  }, IDLE_MS);
}

function updatePlayIcon() {
  if (!playBtn) return;
  playBtn.innerHTML = '';
  playBtn.append(ic(isPlaying() ? P_PAUSE : P_PLAY));
}

function togglePause() {
  if (!session || !session.cur) return;
  haptic('light');
  if (session.cur.paused) { scheduleIdle(); return; }
  if (isPlaying()) { pauseLocal(); session.localPaused = true; }
  else { resumeLocal(session.cur); session.localPaused = false; }
  setTimeout(updatePlayIcon, 80);
  scheduleIdle();
}

function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let url = proto + '//' + location.host + '/api/v1/music/ws?room=' + session.roomId;
  if (!isTelegram()) {
    const dev = devAuth();
    url += '&dev_id=' + encodeURIComponent(dev?.id || '')
      + '&dev_key=' + encodeURIComponent(dev?.key || '');
  }
  return url;
}

function wsInstance() {
  const protocols = wsAuthProtocols();
  return protocols
    ? new WebSocket(wsUrl(), protocols)
    : new WebSocket(wsUrl());
}

function closeWs() {
  if (ws) {
    try { ws.onclose = null; ws.onmessage = null; ws.onerror = null; } catch (_) {}
    try { ws.close(); } catch (_) {}
    ws = null;
  }
  if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
}

function connect() {
  if (!session) return;
  closeWs();
  try { ws = wsInstance(); }
  catch (_) { startPolling(); scheduleReconnect(); return; }
  lastWsMsg = Date.now();
  ws.onopen = () => {
    stopPolling();
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (!ws || ws.readyState !== 1) return;
      if (Date.now() - lastWsMsg > PONG_TIMEOUT) {
        try { ws.close(); } catch (_) {}
        return;
      }
      try { ws.send('ping'); } catch (_) {}
    }, 25000);
  };
  ws.onmessage = (ev) => {
    if (!session) return;
    lastWsMsg = Date.now();
    let d; try { d = JSON.parse(ev.data); } catch (_) { return; }
    if (d.t === 'error' && d.code === 'ROOM_CLOSED') { endSession(true); return; }
    if (d.t === 'error' && d.code === 'STALE') {
      /* Queue overflow: this socket can no longer be trusted. */
      try { ws.close(); } catch (_) {}
      return;
    }
    if (d.t === 'state') applyState(d);
  };
  ws.onclose = () => {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (!session || hidden) return;
    startPolling();
    scheduleReconnect();
  };
  ws.onerror = () => {};
}

function scheduleReconnect() {
  if (reconnectTimer || !session) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (session && !hidden) connect();
  }, 5000);
}

function startPolling() {
  if (pollTimer || !session || hidden) return;
  pollTimer = setInterval(async () => {
    if (!session) return;
    try {
      const r = await api.get(`/music/rooms/${session.roomId}`);
      if (session) applyState(r.room);
    } catch (_) {}
  }, 3000);
}

function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

function applyState(room) {
  if (!session) return;

  /* Ignore a fallback HTTP/poll snapshot that is older than the last
     state we applied (it would revive the previous song). */
  if (room && room.server_time && session.serverTime) {
    const incoming = Date.parse(room.server_time);
    const current = Date.parse(session.serverTime);
    if (isFinite(incoming) && isFinite(current) && incoming < current) return;
  }
  if (room && room.server_time) {
    session.serverTime = room.server_time;
    syncServerTime(room.server_time);
  }

  const cur = room && room.current;

  if (!cur || (cur.mode || 'audio') !== 'audio') {
    nullStreak++;
    if (nullStreak >= 2) { nullStreak = 0; endSession(true); }
    return;
  }
  nullStreak = 0;

  const prevPaused = !!(session.cur && session.cur.paused);
  session.cur = cur;
  const songId = cur.video_id + '|' + (cur.mode || 'audio');
  const key = cur.video_id + '|' + cur.started_at;
  const expected = Math.max(0, (nowMs() - new Date(cur.started_at).getTime()) / 1000);
  const sameTrack = session.songId === songId && hasCurrentSource(cur.video_id, 'audio');
  const repeatedSameTrack = sameTrack && session.key !== key
    && !prevPaused && !cur.paused && expected < 6 && getCurrentPosition() > 10;

  if (!sameTrack || repeatedSameTrack) {
    session.songId = songId;
    session.key = key;
    session.localPaused = false;
    if (cur.paused) {
      pauseLocal();
    } else if (isNextPreloaded(cur.video_id, 'audio')) {
      switchToNext(cur);
    } else {
      playSong(cur);
    }
  } else {
    session.key = key;
    if (cur.paused) {
      pauseLocal();
    } else if (!session.localPaused) {
      resumeLocal(cur);
    }
  }
  syncThumb(cur);
  if (titleEl) titleEl.textContent = cur.title || '';
  updatePlayIcon();

  const next = (room.queue || [])[0];
  if (next && next.ready && (next.mode || 'audio') === 'audio') {
    preloadNext(next.video_id, 'audio');
  }
}

function syncThumb(song) {
  if (!thumbEl) return;
  const url = (song && song.thumbnail) ? song.thumbnail : '';
  if (url) {
    if (mediaSource(thumbEl) !== url) thumbEl.src = url;
  } else {
    thumbEl.removeAttribute('src');
  }
}

function endSession(stopMusic) {
  closeWs();
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  stopPolling();
  clearTimeout(idleTimer);
  session = null;
  hidden = false;
  nullStreak = 0;
  removeBubbleDom();
  if (stopMusic) {
    stopAudio();
    clearBeacon();
  }
}

async function leaveRoom() {
  const rid = session ? session.roomId : null;
  endSession(true);
  clearBeacon();
  if (rid) {
    try { await api.post(`/music/rooms/${rid}/leave`); } catch (_) {}
  }
}

function start(roomId, song) {
  if (!song || (song.mode || 'audio') !== 'audio') return false;
  endSession(false);
  session = {
    roomId,
    cur: song,
    songId: song.video_id + '|' + (song.mode || 'audio'),
    key: song.video_id + '|' + song.started_at,
    localPaused: false,
  };
  hidden = false;
  nullStreak = 0;
  beaconRoomId = roomId;
  ensureBeacon();
  ensureRouteWatch();
  buildBubble();
  pos = loadPos() || defaultPos();
  setTransform(pos); savePos(pos);
  bubbleEl.classList.remove('idle', 'open');
  syncThumb(song);
  titleEl.textContent = song.title || '';
  updatePlayIcon();
  scheduleIdle();
  connect();
  return true;
}

function updateSong(roomId, song) {
  if (!session || session.roomId !== roomId) return false;
  if (!song || (song.mode || 'audio') !== 'audio') {
    session.cur = null;
    session.key = '';
    return false;
  }
  session.cur = song;
  session.songId = song.video_id + '|' + (song.mode || 'audio');
  session.key = song.video_id + '|' + song.started_at;
  session.localPaused = false;
  syncThumb(song);
  if (titleEl) titleEl.textContent = song.title || '';
  updatePlayIcon();
  return true;
}

function dismiss(roomId, song) {
  if (!session) return;
  if (roomId && session.roomId !== roomId) {
    endSession(true);
    return;
  }
  if (roomId) updateSong(roomId, song);
  closeWs();
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  stopPolling();
  clearTimeout(idleTimer);
  expanded = false;
  hidden = true;
  removeBubbleDom();
}

function revive(song) {
  if (!session || !hidden) return false;
  if (song) updateSong(session.roomId, song);
  if (!session.cur) return false;
  hidden = false;
  buildBubble();
  pos = loadPos() || defaultPos();
  setTransform(pos);
  bubbleEl.classList.remove('idle', 'open');
  syncThumb(session.cur);
  if (titleEl) titleEl.textContent = (session.cur && session.cur.title) || '';
  updatePlayIcon();
  scheduleIdle();
  connect();
  return true;
}

function isAlive() {
  return !!(session && (hidden || bubbleEl));
}

function end() {
  endSession(true);
  clearBeacon();
}

function currentRoom() {
  return session ? session.roomId : null;
}

function setBeacon(roomId) { beaconRoomId = roomId; ensureBeacon(); }
function clearBeacon() { beaconRoomId = null; }

function ensureBeacon() {
  if (beaconBound) return;
  beaconBound = true;
  window.addEventListener('pagehide', (e) => {
    if (!beaconRoomId || (e && e.persisted)) return;
    try {
      // sendBeacon cannot set Authorization headers. A keepalive fetch can,
      // so initData never has to be placed in the URL.
      fetch(`/api/v1/music/rooms/${beaconRoomId}/leave-beacon?soft=1`, {
        method: 'POST',
        headers: authHeaders(),
        keepalive: true,
      }).catch(() => {});
    } catch (_) {}
  });
}

function ensureRouteWatch() {
  if (routeBound) return;
  routeBound = true;
  window.addEventListener('hashchange', () => {
    if (!session || hidden) return;
    if ((location.hash || '').startsWith('#/music/room/')) dismiss();
  });
}

export const miniPlayer = {
  start, dismiss, revive, updateSong, end, isAlive, currentRoom, setBeacon, clearBeacon,
};
