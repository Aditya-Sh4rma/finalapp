import { api } from '../js/api.js';
import { el } from '../js/ui.js';
import { navigate } from '../js/router.js';
import { haptic, isTelegram, initData } from '../js/tg.js';
import { playSong, stopAudio, pauseLocal, resumeLocal, isPlaying,
         syncServerTime } from './audio.js';

const SIZE = 56;
const FLING_SPEED = 1.2;   /* px/ms — isse tej swipe = fling = leave */
const IDLE_MS = 2000;
const POS_KEY = 'mr_bubble_pos';
const PONG_TIMEOUT = 90000;   /* FIX: zombie WS — 90s tak koi message
                                 nahi aaya to connection dead maan kar
                                 band karo → onclose → reconnect/polling
                                 (pehle half-dead WS pe bubble hamesha
                                 stale song pe freeze ho jata tha) */

const P_PAUSE = '<path d="M7 5v14M17 5v14"/>';
const P_PLAY  = '<path d="M8 5v14l11-7z"/>';
const P_ROOM  = '<path d="M15 18l-6-6 6-6"/>';

function ic(paths) {
  const s = el('span', {});
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  return s;
}

let session = null;        /* { roomId, cur, key, localPaused } */
let hidden = false;        /* FIX: room page ne takeover kiya — session
                             zinda hai (audio chal raha) par bubble
                             chhupa hai. Pehle session hi maar dete the
                             → room se turant back = music MURDER */
let nullStreak = 0;        /* FIX: Race C blip protection — ek state
                             mein current=null (transition gap) aane
                             par session mat maaro, 2 consecutive
                             nulls par hi maaro */
let bubbleEl = null, discEl = null, thumbEl = null, noteEl = null,
    panelEl = null, playBtn = null, titleEl = null, roomBtn = null;
let pos = { x: 0, y: 0 };
let expanded = false;
let idleTimer = null;

let ws = null, pingTimer = null, reconnectTimer = null, pollTimer = null;
let lastWsMsg = 0;         /* FIX: zombie detection ke liye last message time */
let beaconRoomId = null;
let beaconBound = false, routeBound = false, resizeBound = false;

/* ---------- position ---------- */

function clampPos(p) {
  const maxX = Math.max(8, window.innerWidth - SIZE - 8);
  const maxY = Math.max(8, window.innerHeight - SIZE - 8);
  return { x: Math.min(Math.max(8, p.x), maxX), y: Math.min(Math.max(8, p.y), maxY) };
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

/* ---------- DOM ---------- */

function buildBubble() {
  if (bubbleEl) return;

  thumbEl = el('img', { class: 'mr-bub-thumb', alt: '', referrerpolicy: 'no-referrer' });
  noteEl = el('span', { class: 'mr-bub-note', text: '♪' });
  discEl = el('div', { class: 'mr-bub-disc' }, thumbEl, noteEl);

  playBtn = el('button', { class: 'mr-bub-btn', 'aria-label': 'Pause' });
  titleEl = el('span', { class: 'mr-bub-title' });
  roomBtn = el('button', { class: 'mr-bub-room', 'aria-label': 'Open room' }, ic(P_ROOM));
  panelEl = el('div', { class: 'mr-bub-panel' }, playBtn, titleEl, roomBtn);

  bubbleEl = el('div', { class: 'mr-bubble' }, discEl, panelEl);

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
      if (session && bubbleEl) { pos = clampPos(pos); setTransform(pos); }
    });
  }

  document.body.append(bubbleEl);
}

function removeBubbleDom() {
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

/* ---------- pointer: tap / drag / fling ---------- */

let pStart = null, pBase = null, pMoved = 0, downT = 0;

function bindPointer() {
  bubbleEl.addEventListener('pointerdown', (e) => {
    if (panelEl.contains(e.target)) return;   /* buttons — drag nahi */
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    try { bubbleEl.setPointerCapture(e.pointerId); } catch (_) {}
    pStart = { x: e.clientX, y: e.clientY };
    pBase = { ...pos };
    pMoved = 0;
    downT = performance.now();
    bubbleEl.classList.add('grab');
    bubbleEl.classList.remove('idle');
    clearTimeout(idleTimer);
  });

  bubbleEl.addEventListener('pointermove', (e) => {
    if (!pStart) return;
    const dx = e.clientX - pStart.x, dy = e.clientY - pStart.y;
    pMoved = Math.max(pMoved, Math.hypot(dx, dy));
    pos = { x: pBase.x + dx, y: pBase.y + dy };
    setTransform(pos);
  });

  bubbleEl.addEventListener('pointerup', (e) => {
    if (!pStart) return;
    const dt = Math.max(1, performance.now() - downT);
    const dx = e.clientX - pStart.x, dy = e.clientY - pStart.y;
    const dist = Math.hypot(dx, dy);
    const speed = dist / dt;
    pStart = null; pBase = null;
    bubbleEl.classList.remove('grab');

    /* FLING — tej swipe = room leave */
    if (speed > FLING_SPEED && dist > 60) {
      flingOut(dx / (dist || 1), dy / (dist || 1));
      return;
    }
    /* TAP — expand/collapse */
    if (pMoved < 10) { toggleExpand(); return; }
    /* DRAG — clamp + save */
    pos = clampPos(pos);
    setTransform(pos);
    savePos(pos);
    scheduleIdle();
  });

  bubbleEl.addEventListener('pointercancel', () => {
    if (!pStart) return;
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

/* ---------- expand / pause ---------- */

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
  /* FIX: agar ROOM hi paused hai to local play mat karo — pehle
     3s baad poll wapas pauseLocal kar deta tha (on/off fight) */
  if (session.cur.paused) { scheduleIdle(); return; }
  if (isPlaying()) { pauseLocal(); session.localPaused = true; }
  else { resumeLocal(session.cur); session.localPaused = false; }
  setTimeout(updatePlayIcon, 80);
  scheduleIdle();
}

/* ---------- WS (live state) ---------- */

function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let auth;
  if (isTelegram()) auth = 'token=' + encodeURIComponent(initData());
  else {
    const dev = new URLSearchParams(location.search).get('dev_id');
    auth = 'dev_id=' + encodeURIComponent(dev || '');
  }
  return proto + '//' + location.host + '/api/v1/music/ws?room=' + session.roomId + '&' + auth;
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
  try { ws = new WebSocket(wsUrl()); }
  catch (_) { startPolling(); scheduleReconnect(); return; }
  lastWsMsg = Date.now();
  ws.onopen = () => {
    stopPolling();
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (!ws || ws.readyState !== 1) return;
      /* FIX: ZOMBIE CHECK — agar 90s se koi message nahi aya
         (backgrounded WebView pe onclose fire nahi hota) to
         connection khud band karo → reconnect/polling fallback
         chalu. Pehle bubble stale song pe freeze ho jata tha. */
      if (Date.now() - lastWsMsg > PONG_TIMEOUT) {
        try { ws.close(); } catch (_) {}
        return;
      }
      try { ws.send('ping'); } catch (_) {}
    }, 25000);
  };
  ws.onmessage = (ev) => {
    if (!session) return;
    lastWsMsg = Date.now();          /* FIX: zombie timer reset */
    let d; try { d = JSON.parse(ev.data); } catch (_) { return; }
    if (d.t === 'error' && d.code === 'ROOM_CLOSED') { endSession(true); return; }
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

  /* FIX: server time sync — pehle bubble mode mein serverOffset
     hamesha 0/stale rehta tha → phone clock off = galat position */
  if (room && room.server_time) syncServerTime(room.server_time);

  const cur = room && room.current;

  /* FIX: Race C protection — transition gap mein (backend download
     ke dauran) ek ad-hoc state current:null bhej sakta hai (join/
     leave broadcast). Ek null par session mat maaro — do
     CONSECUTIVE nulls par hi. Pehle "music randomly band" hota tha. */
  if (!cur || (cur.mode || 'audio') !== 'audio') {
    nullStreak++;
    if (nullStreak >= 2) { nullStreak = 0; endSession(true); }
    return;
  }
  nullStreak = 0;

  session.cur = cur;
  const key = cur.video_id + '|' + cur.started_at;
  if (session.key !== key) {
    session.key = key;
    session.localPaused = false;
    playSong(cur);   /* audio.js FIX: same-URL par ab re-fetch nahi */
  } else if (cur.paused) {
    pauseLocal();
    /* FIX: localPaused RESET NAHI hota — user ka apna pause intent
       preserve hota hai. Pehle: host pause→resume karta to user ka
       locally-paused music khud bajne lagta tha. */
  } else if (!session.localPaused) {
    resumeLocal(cur);
  }
  if (cur.thumbnail && thumbEl && thumbEl.getAttribute('src') !== cur.thumbnail) {
    thumbEl.src = cur.thumbnail;
  }
  if (titleEl) titleEl.textContent = cur.title || '';
  updatePlayIcon();
}

/* ---------- lifecycle ---------- */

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
    clearBeacon();     /* FIX: ROOM_CLOSED ke baad stale beacon fire
                          nahi hoga app band hone par */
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
  endSession(false);   /* purana session — audio continue */
  session = {
    roomId,
    cur: song,
    key: song.video_id + '|' + song.started_at,
    localPaused: false,
  };
  hidden = false;
  nullStreak = 0;
  beaconRoomId = roomId;
  ensureBeacon();
  ensureRouteWatch();
  buildBubble();
  pos = loadPos() || clampPos({ x: window.innerWidth - SIZE - 20, y: window.innerHeight - 170 });
  setTransform(pos); savePos(pos);
  bubbleEl.classList.remove('idle', 'open');
  if (song.thumbnail) thumbEl.src = song.thumbnail;
  titleEl.textContent = song.title || '';
  updatePlayIcon();
  scheduleIdle();
  connect();
  return true;
}

/* ============ ROOM TAKEOVER — HIDE (pehle session MURDER tha) ============
 * room page khula → bubble chhupao, WS band karo, LEKIN session + AUDIO
 * zinda rakho. room.js teardown par revive() se turant wapas — music
 * kabhi nahi marega (quick-back fix: pehle loadInitial adhoora hone par
 * back = handoff null = stopAudio = music DEATH) */
function dismiss(roomId) {
  if (!session) return;
  /* FIX: agar user DOOSRE room mein ghusa hai (purane bubble se alag)
     to purana session poori tarah khatam + music stop — warna do
     rooms ka audio overlap karta */
  if (roomId && session.roomId !== roomId) {
    endSession(true);
    return;
  }
  closeWs();
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  stopPolling();
  clearTimeout(idleTimer);
  expanded = false;
  hidden = true;
  removeBubbleDom();
}

/* room page se wapas → hidden session zinda hai? turant bubble
 * rebuild + WS reconnect. Music whole time chalta raha — no restart. */
function revive() {
  if (!session || !hidden) return false;
  hidden = false;
  buildBubble();
  pos = loadPos() || clampPos({ x: window.innerWidth - SIZE - 20, y: window.innerHeight - 170 });
  setTransform(pos);
  bubbleEl.classList.remove('idle', 'open');
  if (session.cur && session.cur.thumbnail) thumbEl.src = session.cur.thumbnail;
  if (titleEl) titleEl.textContent = (session.cur && session.cur.title) || '';
  updatePlayIcon();
  scheduleIdle();
  connect();
  return true;
}

/* room.js teardown isse puchega — audio continue possible hai? */
function isAlive() {
  return !!(session && (hidden || bubbleEl));
}

function currentRoom() {
  return session ? session.roomId : null;
}

function setBeacon(roomId) { beaconRoomId = roomId; ensureBeacon(); }
function clearBeacon() { beaconRoomId = null; }

/* miniapp band/reload → soft-leave beacon
 * FIX (P3): URL mein soft=1 flag — backend ise GRACE-LEAVE ki tarah
 * treat karega (member turant remove nahi hota, ~45s reconnect window
 * milti hai). Pehle reload pe bhi instant leave hota tha → last
 * member host hua to pura room DESTROY → "room apne aap band ho jata
 * hai" (P3). Ab reload karke wapas aao → rejoin → sab kuch intact. */
function ensureBeacon() {
  if (beaconBound) return;
  beaconBound = true;
  window.addEventListener('pagehide', () => {
    if (!beaconRoomId) return;
    try {
      let url = `/api/v1/music/rooms/${beaconRoomId}/leave-beacon?soft=1&`;
      if (isTelegram()) url += 'token=' + encodeURIComponent(initData());
      else {
        const dev = new URLSearchParams(location.search).get('dev_id') || '';
        url += 'dev_id=' + encodeURIComponent(dev);
      }
      navigator.sendBeacon(url);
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

export const miniPlayer = { start, dismiss, revive, isAlive, currentRoom, setBeacon, clearBeacon };
