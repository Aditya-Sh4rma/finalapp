import { api } from '../js/api.js';
import { store } from '../js/store.js';
import { el, toast } from '../js/ui.js';
import { navigate, onCleanup } from '../js/router.js';
import { haptic, isTelegram, initData, tgFullscreen, bindBackButton } from '../js/tg.js';
import { initAudio, unlockAudio, playSong, stopAudio, preloadNext,
         switchToNext, isNextPreloaded, resumeLocal, onAudioError, getAudioDebug,
         syncServerTime, pauseLocal, nowMs, isPlaying, isUnlocked } from './audio.js';
import { miniPlayer } from './miniPlayer.js';

let viewGen = 0;

function svgIcon(paths, cls = '') {
  const s = el('span', { class: `mr-ic ${cls}`.trim() });
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  return s;
}

const P_SKIP = '<path d="M5 4l10 8-10 8V4z"/><path d="M19 5v14"/>';
const P_PAUSE = '<path d="M7 5v14M17 5v14"/>';
const P_PLAY = '<path d="M8 5v14l11-7z"/>';
const P_END = '<rect x="6" y="6" width="12" height="12" rx="2"/>';
const P_FS = '<path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"/>';
const P_CHAT = '<path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1L3 21l1.6-4.2A8.5 8.5 0 1 1 21 12z"/>';
const P_BACK = '<path d="M15 18l-6-6 6-6"/>';
const P_SEND = '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>';

const tsOf = (m) => (m && m.ts ? (new Date(m.ts).getTime() || 0) : 0);

export async function render(container, params) {
  viewGen++;
  const gen = viewGen;
  const roomId = params.id;
  const myId = store.me?.id ?? null;

  /* root document.body pe — TRUE viewport */
  const root = el('div', { class: 'mr-root mr-room-page' });
  document.body.append(root);
  onCleanup(() => { if (root.parentNode) root.remove(); });

  initAudio();

  /* P4 FIX: unlockOverlay POORA HATA DIYA — "Enable Sound" screen
     ab kabhi nahi aayegi. Unlock ka kaam:
     1) Lobby any-tap unlock (lobby.js) — gesture me guaranteed
     2) Neeche wala strong anyTapUnlock — room me pehla TAP kahin
        bhi = unlock + turant music start. Browser policy ke liye
        EK interaction chahiye hota hai — blocking screen nahi. */
  let audioUnlocked = false;

  let ws = null;
  let pollTimer = null;
  let reconnectTimer = null;
  let pingTimer = null;
  let lastState = null;
  let stateAt = Date.now();
  let chatOpen = false;

  /* P2 FIX: mediaKey = "vid|mode" — pehle sirf video_id check hota
     tha. /vplay pasoori → /play pasoori → skip: SAME video_id,
     DIFFERENT mode → video element kabhi band NAHI hota tha
     (frozen video screen + audio start ho jata tha). Reload se
     hi theek hota tha. Ab mode change bhi media change hai. */
  let currentMediaKey = null;
  let playKey = null;   /* playback identity: "vid|started_at|mode" */

  let lastChatTs = 0;
  let chatInitialized = false;
  let unreadChat = 0;

  let sendingChat = false;
  let actionBusy = false;

  let fsOverlay = null;
  let fsMedia = null;
  let fsTitle = null;

  /* FIX: exit dialog stacking + leak guards */
  let exitOverlay = null;
  let tornDown = false;
  let lastPausedState = null;

  /* ================= HEADER ================= */
  const roomNameEl = el('span', { class: 'mr-roomname', text: 'Music Room' });
  const codeVal = el('span', { class: 'mr-code-val', text: '—' });
  const listenersEl = el('span', { class: 'mr-online-num', text: '0' });

  const header = el('div', { class: 'mr-header' },
    el('button', {
      class: 'mr-hdr-btn', 'aria-label': 'Back',
      onclick: () => { haptic('light'); goBackFromRoom(); },
    }, svgIcon(P_BACK)),
    el('div', { class: 'mr-hdr-mid' },
      roomNameEl,
      el('div', {
        class: 'mr-code-chip', title: 'Copy room code',
        onclick: () => {
          haptic('success');
          try {
            navigator.clipboard.writeText(codeVal.textContent);
            toast('Room code copied');
          } catch (_) { toast('Code: ' + codeVal.textContent); }
        },
      }, codeVal, svgIcon('<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>'))),
    el('div', { class: 'mr-online-wrap' },
      el('div', { class: 'mr-online-dot' }),
      listenersEl));

  /* ================= MEDIA SCREEN ================= */
  const thumbEl = el('img', { class: 'mr-thumb', alt: '', loading: 'lazy',
    referrerpolicy: 'no-referrer' });
  const videoEl = el('video', { class: 'mr-video', playsinline: true, preload: 'auto' });

  const fsBtn = el('button', { class: 'mr-fs-btn', 'aria-label': 'Fullscreen',
    onclick: () => { haptic('light'); openFullscreenView(); },
  }, svgIcon(P_FS));

  const screen = el('div', { class: 'mr-screen2' }, thumbEl, videoEl, fsBtn);

  function startVideo(cur) {
    if (!cur) cur = lastState && lastState.current;
    if (!cur) return;
    const url = `/api/v1/music/stream/${cur.video_id}?mode=video`;
    /* FIX: same URL pe src reset nahi (re-buffer avoid — audio.js
       jaisa hi pattern) */
    if (videoEl.getAttribute('src') !== url) videoEl.src = url;
    const seek = () => {
      const expected = (nowMs() - new Date(cur.started_at).getTime()) / 1000;
      if (expected < (cur.duration || 1e9)) {
        try { videoEl.currentTime = Math.max(0, expected); } catch (_) {}
      }
    };
    if (videoEl.readyState >= 1) seek();
    else videoEl.addEventListener('loadedmetadata', seek, { once: true });
    videoEl.play().catch(() => {});
    screen.classList.add('video-mode');
    pauseLocal();   /* audio element paused — video ki apni awaaz hai */
  }

  function stopVideo() {
    try { videoEl.pause(); } catch (_) {}
    videoEl.removeAttribute('src');
    try { videoEl.load(); } catch (_) {}
    screen.classList.remove('video-mode');
  }

  function pauseVideoOnly() {
    try { if (!videoEl.paused) videoEl.pause(); } catch (_) {}
  }

  thumbEl.addEventListener('click', () => {
    haptic('light');
    if (lastState && lastState.current && lastState.current.mode === 'video') {
      startVideo();
    }
  });

  videoEl.addEventListener('click', () => {
    if (fsOverlay) return;
    if (videoEl.paused && videoEl.src) videoEl.play().catch(() => {});
  });

  function openFullscreenView() {
    if (fsOverlay) return;
    const cur = lastState && lastState.current;
    if (!cur) { toast('Nothing playing right now', 'error'); return; }

    haptic('medium');
    tgFullscreen(true);

    fsTitle = el('div', { class: 'mr-fs-title' });
    fsMedia = el('div', { class: 'mr-fs-media' });

    fsOverlay = el('div', { class: 'mr-fs-overlay' },
      el('button', {
        class: 'mr-fs-close', 'aria-label': 'Back to room',
        onclick: (e) => { e.stopPropagation(); closeFullscreenView(); },
      }, svgIcon(P_BACK)),
      fsTitle,
      fsMedia,
      el('div', { class: 'mr-fs-hint', text: 'TAP ANYWHERE TO GO BACK TO THE ROOM' }));

    refreshFsMedia();
    if (!fsOverlay) return;

    fsOverlay.addEventListener('click', closeFullscreenView);
    document.body.append(fsOverlay);
  }

  function closeFullscreenView() {
    if (!fsOverlay) return;
    haptic('light');
    if (videoEl.parentNode && videoEl.parentNode !== screen) {
      screen.insertBefore(videoEl, fsBtn);
      const cur = lastState && lastState.current;
      if (videoEl.src && cur && !cur.paused) videoEl.play().catch(() => {});
    }
    fsOverlay.remove();
    fsOverlay = null;
    fsMedia = null;
    fsTitle = null;
    tgFullscreen(false);
  }

  function refreshFsMedia() {
    if (!fsOverlay) return;
    const cur = lastState && lastState.current;
    if (!cur) { closeFullscreenView(); return; }
    fsTitle.textContent = cur.title || '';
    fsMedia.querySelectorAll('.mr-fs-thumb').forEach((n) => n.remove());
    if ((cur.mode || 'audio') === 'video') {
      if (videoEl.parentNode !== fsMedia) fsMedia.append(videoEl);
    } else {
      if (videoEl.parentNode === fsMedia) screen.insertBefore(videoEl, fsBtn);
      if (cur.thumbnail) {
        fsMedia.append(el('img', {
          class: 'mr-fs-thumb', src: cur.thumbnail, alt: '',
          referrerpolicy: 'no-referrer' }));
      }
    }
  }

  /* ================= SONG INFO + PROGRESS ================= */
  const songTitle = el('div', { class: 'mr-song-title', text: 'Nothing playing' });
  const pTime = el('span', { class: 'mr-p-time', text: '0:00' });
  const pDur = el('span', { class: 'mr-p-dur', text: '0:00' });
  const pBarFill = el('div', { class: 'mr-p-fill' });
  const pBar = el('div', { class: 'mr-p-bar' }, pBarFill);

  const songInfo = el('div', { class: 'mr-songinfo' },
    songTitle,
    el('div', { class: 'mr-p-progress' }, pTime, pBar, pDur));

  /* FIX: song change par progress bar "rewind animation" nahi —
     instant reset (transition 1s linear pehle purani position se
     0% tak slide karta dikhta tha) */
  function resetProgressInstant() {
    pBarFill.style.transition = 'none';
    pBarFill.style.width = '0%';
    requestAnimationFrame(() => { pBarFill.style.transition = ''; });
  }

  /* ================= CONTROLS ================= */
  const skipB = el('button', {
    class: 'mr-ctrl', 'aria-label': 'Skip',
    onclick: () => sendAction('skip'),
  }, svgIcon(P_SKIP));

  const pauseB = el('button', {
    class: 'mr-ctrl mr-ctrl-pause', 'aria-label': 'Pause',
    onclick: () => {
      if (actionBusy) return;
      const cur = lastState && lastState.current;
      const willPause = cur ? !cur.paused : false;
      setPauseIcon(!willPause);
      sendAction('pause');
    },
  }, svgIcon(P_PAUSE));

  const endB = el('button', {
    class: 'mr-ctrl mr-ctrl-end', 'aria-label': 'End',
    onclick: () => sendAction('end'),
  }, svgIcon(P_END));

  function setPauseIcon(paused) {
    pauseB.innerHTML = '';
    pauseB.append(svgIcon(paused ? P_PLAY : P_PAUSE));
  }

  const controls = el('div', { class: 'mr-controls' }, skipB, pauseB, endB);

  /* ================= QUEUE ================= */
  const queueCount = el('span', { class: 'mr-queue-count', text: 'Empty' });
  const queueEl = el('div', { class: 'mr-queue' });
  const queueWrap = el('div', { class: 'mr-queue-wrap' },
    el('div', { class: 'mr-queue-head' },
      el('span', { class: 'mr-queue-label', text: 'QUEUE' }),
      queueCount),
    queueEl);

  /* ================= CHAT ================= */
  const chatList = el('div', { class: 'mr-chat-list' });
  const chatInput = el('input', {
    class: 'mr-chat-input', type: 'text',
    placeholder: 'Message or /play song...', maxlength: '500',
    autocomplete: 'off',
  });
  const chatSend = el('button', { class: 'mr-chat-send', 'aria-label': 'Send' },
    svgIcon(P_SEND));

  const chatEndBar = el('button', {
    class: 'mr-chat-endbar', 'aria-label': 'Close chat',
    onclick: () => { haptic('light'); setChatOpen(false); },
  }, svgIcon(P_BACK));

  const chatPanel = el('div', { class: 'mr-chat-panel' },
    el('div', { class: 'mr-chat-head' },
      el('span', { class: 'mr-chat-title', text: 'ROOM CHAT' }),
      el('button', {
        class: 'mr-chat-close', 'aria-label': 'Close chat',
        onclick: () => setChatOpen(false),
      }, svgIcon(P_BACK))),
    chatList,
    el('div', { class: 'mr-composer' }, chatInput, chatSend),
    chatEndBar);

  const chatFAB = el('button', {
    class: 'mr-chat-fab', 'aria-label': 'Open chat',
    onclick: () => { haptic('light'); setChatOpen(!chatOpen); },
  }, svgIcon(P_CHAT));

  const chatBadge = el('span', { class: 'mr-chat-badge', text: '0', style: 'display:none' });
  chatFAB.append(chatBadge);

  function setChatOpen(v) {
    chatOpen = v;
    chatPanel.classList.toggle('open', v);
    if (v) {
      unreadChat = 0;
      chatBadge.style.display = 'none';
      chatList.scrollTop = chatList.scrollHeight;
      setTimeout(() => { try { chatInput.focus(); } catch (_) {} }, 250);
    }
  }

  /* ================= ASSEMBLE ================= */
  const stage = el('div', { class: 'mr-stage' },
    screen, songInfo, controls, queueWrap);

  root.append(header, stage, chatFAB, chatPanel);

  /* ================= DATA ================= */

  /* P3 FIX: reload ke baad membership grace expire ho gayi ho to
     saved room code se auto-rejoin. (Soft-beacon grace ke saath
     normally reload par member room me hi hota hai — ye fallback
     slow network / late wapsi ke liye hai.) */
  async function tryRejoin(e) {
    const msg = String((e && e.message) || '').toLowerCase();
    const ecode = String((e && (e.code || e.status)) || '');
    const membershipIssue = msg.includes('not in')
      || ecode === 'NOT_IN_ROOM' || ecode === '403' || ecode === '401';
    if (!membershipIssue) return null;
    let saved = '';
    try { saved = localStorage.getItem('mr_room_code_' + roomId) || ''; } catch (_) {}
    if (!saved) return null;
    try {
      await api.post('/music/rooms/join', { code: saved }, { timeout: 10000 });
      const r = await api.get(`/music/rooms/${roomId}`);
      return r.room || null;
    } catch (_) { return null; }
  }

  async function loadInitial() {
    let roomState = null;
    let lastErr = null;
    try {
      const r = await api.get(`/music/rooms/${roomId}`);
      if (viewGen !== gen) return;
      roomState = r.room;
    } catch (e) {
      if (viewGen !== gen) return;
      lastErr = e;
      roomState = await tryRejoin(e);   /* P3 rejoin fallback */
      if (viewGen !== gen) return;
    }

    if (!roomState) {
      showClosedUI(lastErr);
      return;
    }

    /* P3: code save — future reload/rejoin ke liye */
    try {
      if (roomState.code) localStorage.setItem('mr_room_code_' + roomId, roomState.code);
    } catch (_) {}

    applyState(roomState);

    /* miniPlayer takeover: hidden-session fix ke saath audio
       continue. roomId pass — agar bubble DOOSRE room ka hai to
       wo session end hoga (overlap prevent). */
    miniPlayer.dismiss(roomId);
    miniPlayer.setBeacon(roomId);
    connectWs();

    /* lobby any-tap se unlock ho chuka hoga — seedha bajega */
    if (isUnlocked() || isPlaying()) audioUnlocked = true;
  }

  function showClosedUI(e) {
    root.innerHTML = '';
    root.append(
      el('div', { class: 'mr-header' },
        el('button', { class: 'mr-hdr-btn', onclick: () => navigate('/lounge') }, svgIcon(P_BACK)),
        el('div', { class: 'mr-hdr-mid' },
          el('span', { class: 'mr-roomname', text: 'ROOM CLOSED' }))),
      el('div', { class: 'mr-centered' },
        el('p', { class: 'muted', text: (e && e.message) || 'Room closed' }),
        el('button', { class: 'btn btn-primary mt-16',
          onclick: () => navigate('/music') }, 'BACK TO LOBBY')));
  }

  /* ============ P4: STRONG ANY-TAP UNLOCK (overlay ki jagah) ============
   * Room me user ka PEHLA TAP kahin bhi:
   *   → unlockAudio() → ok? → audioUnlocked = true
   *   → agar song baj rahi hai → applyMedia → music START
   *   → agar video-mode hai aur paused → video bhi START
   * Fail hua to listener laga rehta hai — agli tap phir try.
   * Dead-end / blocking screen KABHI nahi. */
  const anyTapUnlock = () => {
    if (audioUnlocked || viewGen !== gen) return;
    unlockAudio().then((ok) => {
      if (viewGen !== gen || audioUnlocked) return;
      if (!ok) return;   /* agli tap phir try karega */
      audioUnlocked = true;
      if (lastState && lastState.current) applyMedia(lastState.current);
      if (screen.classList.contains('video-mode')
          && videoEl.paused && videoEl.src) {
        videoEl.play().catch(() => {});
      }
    });
  };
  document.addEventListener('pointerdown', anyTapUnlock, true);
  onCleanup(() => document.removeEventListener('pointerdown', anyTapUnlock, true));

  /* ================= STATE ================= */
  function applyState(room) {
    lastState = room;
    stateAt = Date.now();
    syncServerTime(room.server_time);
    if (room.room_name) roomNameEl.textContent = room.room_name;
    codeVal.textContent = room.code || '—';
    listenersEl.textContent = String((room.members || []).length);

    /* FIX: END button sirf host ko (backend bhi host-check karta
       hai — pehle non-host dabata to kuch nahi hota tha, koi
       feedback bhi nahi — silent dead button) */
    endB.style.display = (myId == null || room.host_id === myId) ? '' : 'none';

    renderQueue(room.queue || []);
    syncChat(room.chat || []);

    const cur = room.current;

    if (cur) {
      applyMedia(cur);
      pDur.textContent = formatTime(cur.duration || 0);
      setPauseIcon(!!cur.paused);
    } else {
      currentMediaKey = null;
      playKey = null;
      stopAudio();
      stopVideo();
      if (fsOverlay) closeFullscreenView();
      songTitle.textContent = 'Nothing playing';
      pTime.textContent = '0:00';
      pDur.textContent = '0:00';
      resetProgressInstant();
      thumbEl.removeAttribute('src');
      screen.classList.remove('has-thumb');
    }

    /* sirf AUDIO-mode queue items preload karo — video-mode preload
       Audio element me bekar bandwidth hai (video videoEl se chalta) */
    const next = (room.queue || [])[0];
    if (next && (next.mode || 'audio') === 'audio') {
      preloadNext(next.video_id, 'audio');
    }
  }

  function applyMedia(cur) {
    songTitle.textContent = cur.title || 'Unknown';

    /* P2 FIX: video_id + MODE dono — "pasoori video" se "pasoori
       audio" switch par ye alag media hai: video BAND + thumbnail
       wapas. Pehle same video_id dikha to video kabhi band nahi
       hoti thi (frozen screen) aur reload hi fix tha. */
    const mediaKey = cur.video_id + '|' + (cur.mode || 'audio');
    if (mediaKey !== currentMediaKey) {
      currentMediaKey = mediaKey;
      stopVideo();
      resetProgressInstant();
      if (cur.thumbnail) {
        thumbEl.src = cur.thumbnail;
        screen.classList.add('has-thumb');
      } else {
        thumbEl.removeAttribute('src');
        screen.classList.remove('has-thumb');
      }
      playKey = null;
      lastPausedState = !!cur.paused;   /* stale resume trigger se bacho */
      refreshFsMedia();
    }

    if (audioUnlocked && !cur.paused) ensurePlayback(cur);
  }

  function ensurePlayback(cur) {
    if (cur.paused) return;
    const mode = cur.mode || 'audio';
    const key = cur.video_id + '|' + cur.started_at + '|' + mode;

    if (playKey === key) {
      if (mode === 'video') {
        /* same video — paused hai to resume kar do (iOS autoplay
           block hua tha to any-tap/tap se yahi chal jayega) */
        if (videoEl.getAttribute('src') && videoEl.paused) {
          videoEl.play().catch(() => {});
        }
      } else {
        /* P1 FIX 🔴: same audio song + resumed — pehle yahan
           kuch NAHI hota tha (resumeLocal call hi missing thi) —
           pause→resume par music chup-chaap paused hi rehta tha
           jab tak started_at shift na ho. Ab: */
        if (!isPlaying()) resumeLocal(cur);
      }
      return;
    }

    playKey = key;
    if (mode === 'video') {
      startVideo(cur);
    } else {
      pauseVideoOnly();
      /* P1 FIX 🔴: preloaded buffer ACTUALLY use karo — pehle
         switchToNext dead code tha, har song change par cold
         fetch + re-buffer + gap hota tha. Ab preload hit par
         buffer-swap = instant transition. */
      if (isNextPreloaded(cur.video_id, 'audio')) {
        switchToNext(cur);
      } else {
        playSong(cur);
      }
    }
  }

  function formatTime(s) {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return m + ':' + String(sec).padStart(2, '0');
  }

  /* progress loop — server-based, pause-aware */
  const progressIv = setInterval(() => {
    if (!lastState || !lastState.current) return;
    const cur = lastState.current;
    let elapsed = cur.elapsed || 0;
    if (!cur.paused) {
      elapsed = (cur.elapsed || 0) + (Date.now() - stateAt) / 1000;
    }
    const pct = Math.min(100, (elapsed / (cur.duration || 1)) * 100);
    pBarFill.style.width = pct + '%';
    pTime.textContent = formatTime(Math.max(0, elapsed));
  }, 1000);
  onCleanup(() => clearInterval(progressIv));

  /* pause effect on local audio+video */
  const pauseWatchIv = setInterval(() => {
    if (!lastState || !lastState.current) return;
    const cur = lastState.current;
    const paused = !!cur.paused;
    if (paused !== lastPausedState) {
      lastPausedState = paused;
      if (paused) {
        pauseLocal();
        pauseVideoOnly();
      } else {
        applyMedia(cur);   /* resume → ensurePlayback → resumeLocal (P1) */
      }
    }
  }, 1000);
  onCleanup(() => clearInterval(pauseWatchIv));

  /* video drift sync */
  const videoSyncIv = setInterval(() => {
    if (!screen.classList.contains('video-mode')) return;
    if (!lastState || !lastState.current || lastState.current.paused) return;
    if (!videoEl.src || videoEl.paused) return;
    const cur = lastState.current;
    const expected = (nowMs() - new Date(cur.started_at).getTime()) / 1000;
    if (Math.abs(videoEl.currentTime - expected) > 2.5) {
      try { videoEl.currentTime = expected; } catch (_) {}
    }
  }, 5000);
  onCleanup(() => clearInterval(videoSyncIv));

  /* ================= QUEUE RENDER ================= */
  function renderQueue(q) {
    queueEl.innerHTML = '';
    queueCount.textContent = q.length
      ? `${q.length} song${q.length > 1 ? 's' : ''}`
      : 'Empty';

    if (!q.length) {
      queueEl.append(el('div', { class: 'mr-queue-empty' },
        el('span', { class: 'mr-queue-empty-title', text: 'Queue is empty' }),
        el('span', { class: 'mr-queue-empty-sub',
          text: 'Send /play <song> in room chat to add' })));
      return;
    }

    q.forEach((s, i) => {
      queueEl.append(el('div', { class: 'mr-queue-item' },
        el('span', { class: 'mr-qi-num', text: String(i + 1) }),
        el('span', { class: 'mr-qi-title', text: s.title || 'Unknown' }),
        s.mode === 'video' ? el('span', { class: 'mr-qi-v', text: 'VIDEO' }) : null,
        el('span', { class: 'mr-qi-dur', text: formatTime(s.duration || 0) })));
    });
  }

  /* ================= CHAT ================= */
  function renderMsg(m) {
    if (m.lumine) return renderLumine(m);
    const mine = m.uid === myId;
    return el('div', { class: 'mr-msg' + (mine ? ' mine' : '') },
      el('span', { class: 'mr-msg-name', text: m.name || '?' }),
      el('span', { class: 'mr-msg-text', text: m.text || '' }));
  }

  function renderLumine(m) {
    const cls = 'mr-lumine mr-l-' + (m.type || 'system');
    const lines = (m.text || '').split('\n').map(line =>
      el('div', { class: 'mr-lumine-line', text: line }));
    return el('div', { class: cls },
      el('span', { class: 'mr-lumine-badge', text: 'Lumine' }),
      ...lines);
  }

  function appendChatMsg(m, quiet) {
    if (!m) return;
    const t = tsOf(m);
    if (t && t <= lastChatTs) return;
    if (t) lastChatTs = t;
    chatList.append(renderMsg(m));
    while (chatList.children.length > 120) chatList.firstChild.remove();
    if (quiet) return;
    if (chatOpen) {
      chatList.scrollTop = chatList.scrollHeight;
    } else if (!m.lumine && m.uid !== myId) {
      unreadChat++;
      chatBadge.textContent = unreadChat > 9 ? '9+' : String(unreadChat);
      chatBadge.style.display = '';
    }
  }

  function syncChat(messages) {
    if (!messages || !messages.length) return;
    const quiet = !chatInitialized;
    for (const m of messages) appendChatMsg(m, quiet);
    chatInitialized = true;
  }

  /* ================= WS ================= */
  function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let auth;
    if (isTelegram()) auth = 'token=' + encodeURIComponent(initData());
    else {
      const dev = new URLSearchParams(location.search).get('dev_id');
      auth = 'dev_id=' + encodeURIComponent(dev || '');
    }
    return proto + '//' + location.host + '/api/v1/music/ws?room=' + roomId + '&' + auth;
  }

  function connectWs() {
    if (ws) { try { ws.close(); } catch (_) {} }
    try {
      ws = new WebSocket(wsUrl());
    } catch (e) {
      startPolling();
      scheduleReconnect();
      return;
    }
    ws.onopen = () => {
      stopPolling();
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === 1) ws.send('ping');
      }, 25000);
    };
    ws.onmessage = (ev) => {
      let data;
      try { data = JSON.parse(ev.data); } catch (_) { return; }
      if (data.t === 'error') {
        if (data.code === 'ROOM_CLOSED') {
          if (viewGen === gen) toast(data.detail || 'Room closed', 'error');
          doTeardown(true);
          navigate('/music');
        } else if (viewGen === gen) {
          toast(data.detail || 'Connection error', 'error');
        }
        return;
      }
      if (data.t === 'state') {
        applyState(data);
      } else if (data.t === 'chat' && data.msg) {
        appendChatMsg(data.msg, false);
      }
    };
    ws.onclose = () => {
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
      if (viewGen !== gen || !lastState) return;
      startPolling();
      scheduleReconnect();
    };
    ws.onerror = () => {};
  }

  function scheduleReconnect() {
    if (reconnectTimer || !roomId) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (lastState) connectWs();
    }, 5000);
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      try {
        const r = await api.get(`/music/rooms/${roomId}`);
        if (viewGen !== gen) return;
        applyState(r.room);
      } catch (_) {}
    }, 3000);
  }

  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  /* ================= ACTIONS ================= */
  async function sendChat() {
    const text = chatInput.value.trim();
    if (!text || sendingChat) return;
    sendingChat = true;
    chatInput.value = '';
    haptic('light');
    try {
      await api.post(`/music/rooms/${roomId}/chat`, { text },
        { timeout: 10000 });
    } catch (e) {
      if (viewGen === gen) toast(e.message, 'error');
    } finally {
      sendingChat = false;
    }
  }

  async function sendAction(action) {
    if (actionBusy) return;
    actionBusy = true;
    haptic('medium');
    try {
      await api.post(`/music/rooms/${roomId}/command`, { action },
        { timeout: 8000 });
    } catch (e) {
      if (viewGen === gen) {
        toast(e.message, 'error');
        if (lastState && lastState.current) setPauseIcon(!!lastState.current.paused);
      }
    } finally {
      actionBusy = false;
    }
  }

  /* ============ BACK — smart behavior ============ */
  function goBackFromRoom() {
    const playing = lastState && lastState.current
      && (lastState.current.mode || 'audio') === 'audio'
      && isPlaying();
    if (playing) {
      navigate('/music');
    } else {
      showExitDialog();
    }
  }

  /* Android hardware back — FIX: dialog/chat pehle band hongi,
     har back press par NAYA exit dialog STACK nahi banega */
  const unbindBack = bindBackButton(() => {
    haptic('light');
    if (exitOverlay) { closeExitDialog(); return; }
    if (chatOpen) { setChatOpen(false); return; }
    goBackFromRoom();
  });

  function closeExitDialog() {
    if (exitOverlay) { exitOverlay.remove(); exitOverlay = null; }
  }

  function showExitDialog() {
    if (exitOverlay) return;   /* FIX: stacking guard */
    const ov = el('div', { class: 'mr-exit-overlay' },
      el('div', { class: 'mr-exit-card' },
        el('div', { class: 'mr-exit-title', text: 'Leave Music Room?' }),
        el('div', { class: 'mr-exit-sub', text: 'Your listening party continues without you.' }),
        el('div', { class: 'mr-exit-btns' },
          el('button', {
            class: 'btn btn-primary',
            onclick: async () => {
              closeExitDialog();
              try { await api.post(`/music/rooms/${roomId}/leave`); } catch (_) {}
              doTeardown(true);
              navigate('/lounge');
            },
          }, 'LEAVE'),
          el('button', {
            class: 'btn btn-ghost',
            onclick: closeExitDialog,
          }, 'CANCEL'))));

    /* FIX: backdrop dismiss */
    ov.addEventListener('pointerdown', (e) => {
      if (e.target === ov) closeExitDialog();
    });

    document.body.append(ov);
    exitOverlay = ov;
    onCleanup(closeExitDialog);   /* FIX: navigation pe dialog leak nahi */
  }

  /* ============================================================
     TEARDOWN — handoff logic (quick-back music-kill FIX ke saath):
     • forceStop → sab band + leave
     • hidden bubble session (room se bubble aaye the) → revive():
       music whole time chala — NO restart
     • active bubble (error-UI edge) → chhedo mat
     • room ka audio chal raha → miniPlayer.start handoff
     • warna → sab band
     ============================================================ */
  function doTeardown(forceStop) {
    if (tornDown) return;   /* LEAVE → onCleanup double-call guard */
    tornDown = true;
    viewGen++;              /* pending loadInitial abort */
    unbindBack();
    closeExitDialog();

    const cur = lastState && lastState.current;
    const canContinue = !forceStop && cur && (cur.mode || 'audio') === 'audio';

    lastState = null;
    tgFullscreen(false);
    if (fsOverlay) {
      if (videoEl.parentNode && videoEl.parentNode !== screen) {
        screen.insertBefore(videoEl, fsBtn);
      }
      fsOverlay.remove();
      fsOverlay = null;
      fsMedia = null;
      fsTitle = null;
    }
    if (ws) { try { ws.close(); } catch (_) {} ws = null; }
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    stopPolling();
    stopVideo();

    if (forceStop) {
      stopAudio();
      miniPlayer.dismiss();
      miniPlayer.clearBeacon();
    } else if (miniPlayer.revive()) {
      /* 🔴 QUICK-BACK FIX: bubble se room khola tha, loadInitial
         adhoora tha, user turant back kiya — pehle lastState null
         hone par stopAudio() ho jata tha (music MURDER). Ab hidden
         session revive — music whole time chala, bubble wapas. */
    } else if (miniPlayer.isAlive()) {
      /* kisi aur room ka active bubble — uska music continue */
    } else if (canContinue && isPlaying()) {
      miniPlayer.start(roomId, cur);
    } else {
      stopAudio();
      miniPlayer.dismiss();
      miniPlayer.clearBeacon();   /* stale beacon fix */
    }

    if (chatPanel && chatPanel.parentNode) chatPanel.classList.remove('open');
    if (root.parentNode) root.remove();
  }

  onCleanup(() => doTeardown());

  /* ================= EVENTS ================= */
  chatSend.addEventListener('click', sendChat);
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); sendChat(); }
  });

  /* ================= INIT ================= */
  await loadInitial();

  /* TEMP DEBUG — 6s baad toast. Result mujhe bhejo. Test ke baad hata dena. */
  setTimeout(() => {
    if (viewGen !== gen) return;
    try {
      const d = getAudioDebug();
      const c = d.current || {};
      toast(`u=${d.unlocked ? 1 : 0} paused=${c.paused ? 1 : 0} ready=${c.readyState} net=${c.networkState} err=${c.error ? c.error.code : 0} vol=${c.volume} mute=${c.muted ? 1 : 0}`);
    } catch (_) {}
  }, 6000);
}
