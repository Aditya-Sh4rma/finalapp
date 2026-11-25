import { api, devAuth } from '../js/api.js?v=20261125b';
import { store } from '../js/store.js?v=20261125b';
import { el, toast } from '../js/ui.js?v=20261125b';
import { navigate, onCleanup } from '../js/router.js?v=20261125b';
import { haptic, isTelegram, wsAuthProtocols, tgFullscreen, bindBackButton } from '../js/tg.js?v=20261125b';
import { initAudio, unlockAudio, playSong, stopAudio, preloadNext,
         switchToNext, isNextPreloaded, resumeLocal, onAudioError,
         onAudioEnded, syncServerTime, pauseLocal, nowMs, isPlaying,
         isUnlocked } from './audio.js?v=20261125b';
import { miniPlayer } from './miniPlayer.js?v=20261125b';
import { openInviteSheet } from '../js/musicRooms.js?v=20261125b';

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
const P_INVITE = '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>';
const P_NOTE = '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>';
const P_QUEUE = '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>';
const P_HELP = '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2-3 4"/><path d="M12 17h.01"/>';
const P_SEARCH = '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>';
const P_INFO = '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>';
const P_SPARK = '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>';

const LUMINE_AVATAR = '/music/lumine-bot.svg?v=20261125b';

function botAvatar(cls = '') {
  return el('img', {
    class: ('mr-bot-img ' + cls).trim(),
    src: LUMINE_AVATAR,
    alt: 'Lumine bot',
    draggable: 'false',
  });
}

const LUMINE_ICONS = {
  searching: P_SEARCH,
  song: P_NOTE,
  queue: P_QUEUE,
  skip: P_SKIP,
  pause: P_PAUSE,
  end: P_END,
  help: P_HELP,
  welcome: P_SPARK,
  room: P_INVITE,
  error: P_INFO,
  system: P_INFO,
};

const tsOf = (m) => (m && m.ts ? (new Date(m.ts).getTime() || 0) : 0);

function hashHue(s) {
  let h = 0;
  const str = String(s ?? '');
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h) % 360;
}

export async function render(container, params) {
  viewGen++;
  const gen = viewGen;
  const roomId = params.id;
  const myId = store.me?.id ?? null;

  const root = el('div', { class: 'mr-root mr-room-page' });
  document.body.append(root);
  onCleanup(() => { if (root.parentNode) root.remove(); });

  initAudio();

  onAudioError(() => {
    if (viewGen === gen) toast('Song failed to load — try /skip', 'error');
  });

  /* Natural song end: nudge the server and refresh state. This recovers
     auto-next even if the server watcher or the WS state push was missed. */
  let endedNudge = null;
  const offEnded = onAudioEnded((src) => {
    /* Capture the song that actually ended. By the time the timer fires
       the room may already show the next song — reading lastState then
       would make us nudge/skip that freshly started song. */
    const endedId = (String(src || '').match(/\/(?:music\/)?stream\/([^?/]+)/) || [])[1];
    const ended = lastState && lastState.current;
    if (!ended || !endedId || ended.video_id !== endedId || ended.paused) return;
    clearTimeout(endedNudge);
    endedNudge = setTimeout(async () => {
      if (viewGen !== gen) return;
      const shown = lastState && lastState.current;
      if (!shown || shown.video_id !== ended.video_id
          || shown.started_at !== ended.started_at) return;
      try {
        const r = await api.get(`/music/rooms/${roomId}`);
        if (viewGen !== gen) return;
        const cur = r.room.current;
        const sameSong = cur && cur.video_id === ended.video_id
          && cur.started_at === ended.started_at;
        /* Never re-apply the song that just ended: that restarts it from
           zero while the server is still preparing the next track. */
        if (!sameSong) {
          applyState(r.room);
          return;
        }
        if (!(r.room.queue || []).length) return;
        await api.post(`/music/rooms/${roomId}/advance`,
          { video_id: ended.video_id, started_at: ended.started_at },
          { timeout: 12000 });
        const r2 = await api.get(`/music/rooms/${roomId}`);
        if (viewGen !== gen) return;
        const cur2 = r2.room.current;
        if (cur2 && cur2.video_id === ended.video_id
            && cur2.started_at === ended.started_at) return;
        applyState(r2.room);
      } catch (_) {}
    }, 1600);
  });
  onCleanup(() => { clearTimeout(endedNudge); offEnded(); });

  let audioUnlocked = false;

  let ws = null;
  let pollTimer = null;
  let reconnectTimer = null;
  let pingTimer = null;
  let lastWsMsg = 0;
  let lastState = null;
  let stateAt = Date.now();
  let chatOpen = false;

  let currentMediaKey = null;
  let playKey = null;
  let lastSongKey = null;

  let chatInitialized = false;
  let unreadChat = 0;
  let lastChatId = 0;
  let seenChatKeys = new Set();

  let sendingChat = false;
  let actionBusy = false;
  let pauseChain = Promise.resolve();
  let pauseIntent = null;

  let fsOverlay = null;
  let fsMedia = null;
  let fsTitle = null;

  let exitOverlay = null;
  let tornDown = false;
  let lastPausedState = null;

  let pendingMedia = false;
  let pendingTimer = null;
  let videoBuffering = false;
  let vbufVisible = false;
  let vbufTimer = null;

  const roomNameEl = el('span', { class: 'mr-roomname', text: 'Music Room' });
  const codeVal = el('span', { class: 'mr-code-val', text: '—' });
  const listenersEl = el('span', { class: 'mr-online-num', text: '0' });

  const inviteBtn = el('button', {
    class: 'mr-hdr-btn mr-invite-btn',
    type: 'button',
    'aria-label': 'Invite friends',
    title: 'Invite friends',
    onclick: () => {
      haptic('light');
      openInviteSheet({
        roomId,
        roomName: (lastState && lastState.room_name) || 'Music Room',
      });
    },
  }, svgIcon(P_INVITE));
  inviteBtn.style.display = 'none';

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
    inviteBtn,
    el('div', { class: 'mr-online-wrap' },
      el('div', { class: 'mr-online-dot' }),
      listenersEl));

  const thumbEl = el('img', { class: 'mr-thumb', alt: '', loading: 'lazy',
    referrerpolicy: 'no-referrer' });
  const videoEl = el('video', { class: 'mr-video', playsinline: true, preload: 'auto' });
  const spinEl = el('div', { class: 'mr-spinner' }, el('i'));

  const fsBtn = el('button', { class: 'mr-fs-btn', 'aria-label': 'Fullscreen',
    onclick: () => { haptic('light'); openFullscreenView(); },
  }, svgIcon(P_FS));

  const screen = el('div', { class: 'mr-screen2' }, thumbEl, videoEl, spinEl, fsBtn);

  function updateSpin() {
    /* A pause is never a loading state: keep the centre spinner reserved for
       real media work (search/download/skip) and actual video buffering. */
    const pausedNow = !!(lastState && lastState.current && lastState.current.paused);
    spinEl.classList.toggle(
      'show', pendingMedia || (vbufVisible && !pausedNow));
  }

  function setPending(v) {
    if (v) {
      clearTimeout(pendingTimer);
      /* Safety valve: a lost chat update must not leave the spinner on
         forever (it used to survive pause/resume). */
      pendingTimer = setTimeout(() => {
        pendingTimer = null;
        if (pendingMedia) {
          pendingMedia = false;
          updateSpin();
        }
      }, 15000);
    } else {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    if (pendingMedia === v) return;
    pendingMedia = v;
    updateSpin();
  }

  function setVBuf(v) {
    if (v && lastState && lastState.current && lastState.current.paused) v = false;
    if (videoBuffering === v) return;
    videoBuffering = v;
    clearTimeout(vbufTimer);
    vbufTimer = null;
    if (v) {
      /* Never flash the centre spinner for a sub-second resume buffer.
         It only appears when the video is genuinely stuck loading. */
      vbufTimer = setTimeout(() => {
        vbufTimer = null;
        if (!videoBuffering) return;
        vbufVisible = true;
        updateSpin();
      }, 450);
    } else {
      vbufVisible = false;
      updateSpin();
    }
  }

  videoEl.addEventListener('waiting', () => setVBuf(true));
  videoEl.addEventListener('playing', () => setVBuf(false));
  videoEl.addEventListener('canplay', () => setVBuf(false));
  onCleanup(() => {
    clearTimeout(vbufTimer);
    clearTimeout(pendingTimer);
  });

  function startVideo(cur) {
    if (!cur) cur = lastState && lastState.current;
    if (!cur) return;
    const url = `/api/v1/music/stream/${cur.video_id}?mode=video`;
    const srcChanged = videoEl.getAttribute('src') !== url;
    if (srcChanged) videoEl.src = url;
    const seek = () => {
      const expected = (nowMs() - new Date(cur.started_at).getTime()) / 1000;
      if (expected < (cur.duration || 1e9)) {
        try { videoEl.currentTime = Math.max(0, expected); } catch (_) {}
      }
    };
    if (videoEl.readyState >= 1) seek();
    else videoEl.addEventListener('loadedmetadata', seek, { once: true });
    /* Only show the centre spinner when the video genuinely has to load.
       The old unconditional setVBuf(true) made every pause->resume flash a
       spinner even though the stream was already buffered. */
    if (srcChanged || videoEl.readyState < 3) setVBuf(true);
    const pr = videoEl.play();
    if (pr && pr.then) {
      pr.then(() => {
        if (videoEl.readyState >= 3) setVBuf(false);
      }).catch(() => {});
    }
    screen.classList.add('video-mode');
    pauseLocal();
  }

  function stopVideo() {
    try { videoEl.pause(); } catch (_) {}
    videoEl.removeAttribute('src');
    try { videoEl.load(); } catch (_) {}
    screen.classList.remove('video-mode');
    setVBuf(false);
  }

  function pauseVideoOnly() {
    try { if (!videoEl.paused) videoEl.pause(); } catch (_) {}
  }

  // Artwork is pointer-events:none, so the screen itself receives the tap.
  screen.addEventListener('click', (e) => {
    if (e.target !== screen) return;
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

  const songTitle = el('div', { class: 'mr-song-title', text: 'Nothing playing' });
  const pTime = el('span', { class: 'mr-p-time', text: '0:00' });
  const pDur = el('span', { class: 'mr-p-dur', text: '0:00' });
  const pBarFill = el('div', { class: 'mr-p-fill' });
  const pBar = el('div', { class: 'mr-p-bar' }, pBarFill);

  const songInfo = el('div', { class: 'mr-songinfo' },
    el('div', { class: 'mr-song-head' }, songTitle, pDur),
    el('div', { class: 'mr-p-progress' }, pTime, pBar));

  function resetProgressInstant() {
    pBarFill.style.transition = 'none';
    pBarFill.style.width = '0%';
    requestAnimationFrame(() => { pBarFill.style.transition = ''; });
  }

  const skipB = el('button', {
    class: 'mr-ctrl', 'aria-label': 'Skip',
    onclick: () => sendAction('skip'),
  }, svgIcon(P_SKIP));

  const pauseB = el('button', {
    class: 'mr-ctrl mr-ctrl-pause', 'aria-label': 'Play',
    onclick: () => {
      const cur = lastState && lastState.current;
      if (!cur) {
        haptic('light');
        toast('Nothing playing — send /play in chat', 'error');
        return;
      }
      haptic('medium');
      const willPause = !cur.paused;

      /* Optimistic + instant: flip the icon and stop/start the local audio
         in the same frame as the tap. The POST only syncs the room; it no
         longer drives the pause latency or blocks the button. */
      const dur = Number(cur.duration) || 0;
      let elapsed = Number(cur.elapsed) || 0;
      if (!cur.paused) elapsed += (Date.now() - stateAt) / 1000;
      if (dur > 0) elapsed = Math.min(elapsed, dur);
      cur.elapsed = Math.max(0, elapsed);
      stateAt = Date.now();
      cur.paused = willPause;
      lastPausedState = willPause;
      pauseIntent = {
        paused: willPause,
        until: Date.now() + 1800,
        videoId: cur.video_id,
      };

      if (willPause) {
        pauseLocal();
        pauseVideoOnly();
        setVBuf(false);
      } else {
        /* Optimistic resume: the local element is still at the correct
           position; the server has not shifted started_at yet, so do not
           seek using stale timing. */
        resumeMedia(cur, false);
      }
      setPauseIcon(willPause);
      queuePauseSync();
    },
  }, svgIcon(P_PLAY));

  /* Serialize toggle requests so fast pause->resume->pause taps reach the
     server in the same order the user tapped them. */
  function queuePauseSync() {
    pauseChain = pauseChain.then(async () => {
      try {
        await api.post(`/music/rooms/${roomId}/command`, { action: 'pause' },
          { timeout: 8000 });
      } catch (e) {
        if (viewGen !== gen) return;
        pauseIntent = null;
        toast(e.message, 'error');
        try {
          const r = await api.get(`/music/rooms/${roomId}`);
          if (viewGen === gen && r && r.room) applyState(r.room);
        } catch (_) {}
      }
    });
  }

  const endB = el('button', {
    class: 'mr-ctrl mr-ctrl-end', 'aria-label': 'End',
    onclick: () => sendAction('end'),
  }, svgIcon(P_END));

  function setPauseIcon(paused) {
    pauseB.innerHTML = '';
    pauseB.append(svgIcon(paused ? P_PLAY : P_PAUSE));
    pauseB.setAttribute('aria-label', paused ? 'Play' : 'Pause');
  }

  function setActionBusyVisual(v) {
    skipB.classList.toggle('busy', v);
    pauseB.classList.toggle('busy', v);
    endB.classList.toggle('busy', v);
  }

  const controls = el('div', { class: 'mr-controls' }, skipB, pauseB, endB);

  const queueCount = el('span', { class: 'mr-queue-count', text: 'Empty' });
  const queueEl = el('div', { class: 'mr-queue' });
  const queueWrap = el('div', { class: 'mr-queue-wrap' },
    el('div', { class: 'mr-queue-head' },
      el('span', { class: 'mr-queue-label', text: 'QUEUE' }),
      queueCount),
    queueEl);

  const chatList = el('div', { class: 'mr-chat-list' });

  const chatEmpty = el('div', { class: 'mr-chat-empty' },
    el('div', { class: 'mr-chat-empty-orb' }, botAvatar('mr-chat-empty-bot')),
    el('span', { class: 'mr-chat-empty-title', text: 'Lumine' }),
    el('span', {
      class: 'mr-chat-empty-text',
      text: 'Your room DJ. Ask me to play a song, check the queue, or explain how the room works.',
    }));
  chatList.append(chatEmpty);

  const chatInput = el('input', {
    class: 'mr-chat-input', type: 'text',
    placeholder: 'Message or /play a song…', maxlength: '500',
    autocomplete: 'off',
    enterkeyhint: 'send',
  });
  const chatSend = el('button', { class: 'mr-chat-send', 'aria-label': 'Send' },
    svgIcon(P_SEND));

  const chatEndBar = el('button', {
    class: 'mr-chat-endbar', 'aria-label': 'Close chat',
    onclick: () => { haptic('light'); setChatOpen(false); },
  }, svgIcon(P_BACK), el('span', { text: 'CLOSE CHAT' }));

  function quickChip(label, iconPath, action) {
    return el('button', {
      class: 'mr-quick', type: 'button',
      onclick: () => { haptic('light'); action(); },
    }, svgIcon(iconPath, 'mr-quick-ic'), el('span', { text: label }));
  }

  const chatPanel = el('div', { class: 'mr-chat-panel' },
    chatList,
    el('div', { class: 'mr-chat-tools' },
      quickChip('Play a song', P_NOTE, () => {
        chatInput.value = '/play ';
        try { chatInput.focus(); } catch (_) {}
      }),
      quickChip('View queue', P_QUEUE, () => runQuick('queue')),
      quickChip('Help', P_HELP, () => runQuick('help')),
      quickChip('Invite', P_INVITE, () => {
        if (lastState && lastState.host_id === myId) {
          openInviteSheet({
            roomId,
            roomName: (lastState && lastState.room_name) || 'Music Room',
          });
        } else {
          runQuick('room');
        }
      })),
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

  const stage = el('div', { class: 'mr-stage' },
    screen, songInfo, controls, queueWrap);

  root.append(header, stage, chatFAB, chatPanel);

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
      roomState = await tryRejoin(e);
      if (viewGen !== gen) return;
    }

    if (!roomState) {
      showClosedUI(lastErr);
      return;
    }

    try {
      if (roomState.code) localStorage.setItem('mr_room_code_' + roomId, roomState.code);
    } catch (_) {}

    if (isUnlocked() || isPlaying()) audioUnlocked = true;

    applyState(roomState);

    miniPlayer.dismiss(roomId, roomState.current);
    miniPlayer.setBeacon(roomId);
    connectWs();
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
        el('button', { class: 'mr-dialog-btn mr-dialog-btn-primary',
          onclick: () => navigate('/music') }, 'BACK TO LOBBY')));
  }

  const anyTapUnlock = () => {
    if (viewGen !== gen) return;
    if (lastState && lastState.current && !lastState.current.paused) {
      ensurePlayback(lastState.current);
    }
    if (screen.classList.contains('video-mode')
        && videoEl.paused && videoEl.src) {
      videoEl.play().catch(() => {});
    }
    if (!audioUnlocked) {
      audioUnlocked = true;
      unlockAudio();
    }
  };
  document.addEventListener('pointerdown', anyTapUnlock, true);
  onCleanup(() => document.removeEventListener('pointerdown', anyTapUnlock, true));

  function applyState(room) {
    /* A poll/fallback HTTP snapshot can arrive after a newer WS push.
       Never let an older snapshot roll the room back to a previous song. */
    if (room && room.server_time && lastState && lastState.server_time) {
      const incoming = Date.parse(room.server_time);
      const current = Date.parse(lastState.server_time);
      if (isFinite(incoming) && isFinite(current) && incoming < current) return;
    }
    lastState = room;
    stateAt = Date.now();
    /* A very fast pause->resume tap can be overtaken by the older server
       broadcast. Let the user's optimistic intent win for a moment so the
       icon/audio never flicker back. */
    if (pauseIntent && room && room.current) {
      if (Date.now() > pauseIntent.until
          || room.current.video_id !== pauseIntent.videoId) {
        pauseIntent = null;
      } else if (!!room.current.paused !== pauseIntent.paused) {
        room.current.paused = pauseIntent.paused;
      }
    }
    syncServerTime(room.server_time);
    if (room.room_name) roomNameEl.textContent = room.room_name;
    codeVal.textContent = room.code || '—';
    listenersEl.textContent = String((room.members || []).length);

    endB.style.display = (myId == null || room.host_id === myId) ? '' : 'none';
    inviteBtn.style.display = (myId != null && room.host_id === myId) ? '' : 'none';

    renderQueue(room.queue || []);
    syncChat(room.chat || []);

    const cur = room.current;
    if (cur) miniPlayer.updateSong(roomId, cur);

    if (cur) {
      applyMedia(cur);
      pDur.textContent = formatTime(cur.duration || 0);
      setPauseIcon(!!cur.paused);
      const newKey = cur.video_id + '|' + cur.started_at;
      if (newKey !== lastSongKey) {
        lastSongKey = newKey;
        setPending(false);
      }
    } else {
      currentMediaKey = null;
      playKey = null;
      lastSongKey = null;
      stopAudio();
      stopVideo();
      setPauseIcon(true);
      if (fsOverlay) closeFullscreenView();
      songTitle.textContent = 'Nothing playing';
      pTime.textContent = '0:00';
      pDur.textContent = '0:00';
      resetProgressInstant();
      thumbEl.removeAttribute('src');
      screen.classList.remove('has-thumb');
    }

    const next = (room.queue || [])[0];
    if (next && (next.mode || 'audio') === 'audio') {
      preloadNext(next.video_id, 'audio');
    }
  }

  function applyMedia(cur) {
    songTitle.textContent = cur.title || 'Unknown';

    const mediaKey = cur.video_id + '|' + (cur.mode || 'audio');
    const keyChanged = mediaKey !== currentMediaKey;
    const wasPaused = !keyChanged && lastPausedState === true;

    if (keyChanged) {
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
      refreshFsMedia();
    }

    const paused = !!cur.paused;
    lastPausedState = paused;

    if (paused) {
      /* Pause the local element the moment the state says paused. The old
         1s watcher made the audio keep playing long after the button/state
         changed, which is what felt laggy. */
      pauseLocal();
      pauseVideoOnly();
      setVBuf(false);
      return;
    }

    if (wasPaused) resumeMedia(cur);
    else ensurePlayback(cur);
  }

  /* Same song, paused -> playing. Seek to the server position and resume the
     existing element; never reload/replace the stream just because the
     server shifted started_at while it was paused. */
  function resumeMedia(cur, seek = true) {
    const mode = cur.mode || 'audio';
    playKey = cur.video_id + '|' + cur.started_at + '|' + mode;

    if (mode === 'video') {
      const expected = (nowMs() - new Date(cur.started_at).getTime()) / 1000;
      if (videoEl.getAttribute('src')) {
        if (seek && isFinite(expected)
            && Math.abs(videoEl.currentTime - expected) > 1.5) {
          try { videoEl.currentTime = Math.max(0, expected); } catch (_) {}
        }
        videoEl.play().catch(() => {});
      } else {
        startVideo(cur);
      }
    } else {
      pauseVideoOnly();
      resumeLocal(cur, seek);
    }
  }

  function ensurePlayback(cur) {
    if (cur.paused) return;
    const mode = cur.mode || 'audio';
    const key = cur.video_id + '|' + cur.started_at + '|' + mode;
    const songKey = cur.video_id + '|' + mode;

    /* Same song already loaded: started_at may have shifted after a resume,
       but that must not trigger a fresh playSong()/reload. */
    if (playKey && playKey.indexOf(songKey + '|') === 0) {
      playKey = key;
      if (mode === 'video') {
        const expected = (nowMs() - new Date(cur.started_at).getTime()) / 1000;
        if (videoEl.getAttribute('src') && isFinite(expected)
            && Math.abs(videoEl.currentTime - expected) > 2) {
          try { videoEl.currentTime = Math.max(0, expected); } catch (_) {}
        }
        if (videoEl.getAttribute('src') && videoEl.paused) {
          videoEl.play().catch(() => {});
        }
      } else {
        if (!isPlaying()) resumeLocal(cur);
      }
      return;
    }

    playKey = key;
    if (mode === 'video') {
      startVideo(cur);
    } else {
      pauseVideoOnly();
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

  const progressIv = setInterval(() => {
    if (!lastState || !lastState.current) return;
    const cur = lastState.current;
    const dur = Number(cur.duration) || 0;
    let elapsed = Number(cur.elapsed) || 0;
    if (!cur.paused) {
      elapsed += (Date.now() - stateAt) / 1000;
    }
    if (dur > 0) elapsed = Math.min(elapsed, dur);
    const pct = dur > 0 ? Math.min(100, (elapsed / dur) * 100) : 0;
    pBarFill.style.width = pct + '%';
    pTime.textContent = formatTime(Math.max(0, elapsed));
    if (dur > 0) pDur.textContent = formatTime(dur);
  }, 1000);
  onCleanup(() => clearInterval(progressIv));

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

  function chatTime(iso) {
    try {
      const d = new Date(iso);
      if (!isFinite(d.getTime())) return '';
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (_) { return ''; }
  }

  function renderMsg(m) {
    if (m.lumine) return renderLumine(m);
    const mine = m.uid === myId;
    const initial = ((m.name || '?').trim().charAt(0) || '?').toUpperCase();
    const ava = el('div', {
      class: 'mr-ava',
      style: `--ava-h:${hashHue(m.uid)}`,
    }, initial);
    const body = el('div', { class: 'mr-msg-body' },
      el('span', { class: 'mr-msg-meta' },
        el('span', { class: 'mr-msg-name', text: m.name || '?' }),
        el('span', { class: 'mr-msg-time', text: chatTime(m.ts) })),
      el('span', { class: 'mr-msg-text', text: m.text || '' }));
    return el('div', { class: 'mr-msg' + (mine ? ' mine' : '') }, ava, body);
  }

  function renderLumine(m) {
    const type = m.type || 'system';
    const cls = 'mr-lumine mr-l-' + type;
    const icon = LUMINE_ICONS[type] || LUMINE_ICONS.system;
    const ava = el('div', { class: 'mr-lumine-ava' },
      botAvatar('mr-lumine-bot-img'), svgIcon(icon, 'mr-lumine-badge-ic'));
    const lines = el('div', { class: 'mr-lumine-lines' });
    (m.text || '').split('\n').forEach((line) => {
      if (!line.trim()) {
        lines.append(el('div', { class: 'mr-lumine-gap' }));
      } else {
        lines.append(el('div', { class: 'mr-lumine-line', text: line }));
      }
    });
    if (type === 'searching') {
      lines.append(el('div', { class: 'mr-lumine-typing' },
        el('i'), el('i'), el('i')));
    }
    const body = el('div', { class: 'mr-lumine-body' },
      el('div', { class: 'mr-lumine-meta' },
        el('span', { class: 'mr-lumine-name', text: m.name || 'Lumine' }),
        el('span', { class: 'mr-lumine-tag', text: 'BOT' }),
        el('span', { class: 'mr-lumine-time', text: chatTime(m.ts) })),
      lines);
    return el('div', { class: cls }, ava, body);
  }

  function chatTypeEffect(m) {
    if (!m || !m.lumine) return;
    const t = m.type;
    if (t === 'searching' || t === 'skip') {
      setPending(true);
    } else if (t === 'song' || t === 'end' || t === 'system'
               || t === 'queue' || t === 'error' || t === 'help'
               || t === 'welcome' || t === 'room') {
      setPending(false);
    }
  }

  function chatKey(m) {
    if (m.id != null) return 'id:' + m.id;
    return 'legacy:' + tsOf(m) + ':' + (m.uid ?? '') + ':'
      + String(m.text || '').slice(0, 40);
  }

  function chatSig(m) {
    return (m.type || '') + '|' + (m.text || '');
  }

  function appendChatMsg(m, quiet) {
    if (!m) return;
    if (m.id != null) {
      if (m.id <= lastChatId) return;
      lastChatId = m.id;
    } else {
      const key = chatKey(m);
      if (seenChatKeys.has(key)) return;
      seenChatKeys.add(key);
      if (seenChatKeys.size > 400) {
        seenChatKeys = new Set([...seenChatKeys].slice(-250));
      }
    }
    const empty = chatList.querySelector('.mr-chat-empty');
    if (empty) empty.remove();
    chatTypeEffect(m);
    const node = renderMsg(m);
    if (m.id != null) {
      node.dataset.mid = String(m.id);
      node.dataset.sig = chatSig(m);
    }
    chatList.append(node);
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

  /* Replace a message that changed in place (searching -> downloading ->
     playing) instead of appending another status bubble. */
  function updateChatMsg(m, quiet) {
    if (!m || m.id == null) return false;
    const node = chatList.querySelector(`[data-mid="${m.id}"]`);
    if (!node) return false;
    const sig = chatSig(m);
    if (node.dataset.sig === sig) return true;
    chatTypeEffect(m);
    const next = renderMsg(m);
    next.dataset.mid = String(m.id);
    next.dataset.sig = sig;
    node.replaceWith(next);
    if (!quiet && chatOpen) chatList.scrollTop = chatList.scrollHeight;
    return true;
  }

  function syncChat(messages) {
    if (!messages || !messages.length) {
      if (!chatList.querySelector('.mr-chat-empty')) chatList.append(chatEmpty);
      return;
    }
    const quiet = !chatInitialized;
    for (const m of messages) {
      if (!updateChatMsg(m, quiet)) appendChatMsg(m, quiet);
    }
    chatInitialized = true;
  }

  function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let url = proto + '//' + location.host + '/api/v1/music/ws?room=' + roomId;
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

  function connectWs() {
    if (ws) { try { ws.close(); } catch (_) {} }
    try {
      ws = wsInstance();
    } catch (e) {
      startPolling();
      scheduleReconnect();
      return;
    }
    ws.onopen = () => {
      stopPolling();
      lastWsMsg = Date.now();
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (!ws || ws.readyState !== 1) return;
        /* A zombie socket never fires onclose. If pongs stop, close it
           ourselves so polling + reconnect take over and auto-next state
           is not lost. */
        if (Date.now() - lastWsMsg > 70000) {
          try { ws.close(); } catch (_) {}
          return;
        }
        try { ws.send('ping'); } catch (_) {}
      }, 25000);
    };
    ws.onmessage = (ev) => {
      lastWsMsg = Date.now();
      let data;
      try { data = JSON.parse(ev.data); } catch (_) { return; }
      if (data.t === 'error') {
        if (data.code === 'ROOM_CLOSED') {
          if (viewGen === gen) toast(data.detail || 'Room closed', 'error');
          doTeardown(true);
          navigate('/music');
        } else if (data.code === 'STALE') {
          /* The server dropped this socket's queue. Reconnect instead of
             sitting on a socket that can no longer receive state. */
          try { ws.close(); } catch (_) {}
        } else if (viewGen === gen) {
          toast(data.detail || 'Connection error', 'error');
        }
        return;
      }
      if (data.t === 'state') {
        applyState(data);
      } else if (data.t === 'chat' && data.msg) {
        appendChatMsg(data.msg, false);
      } else if (data.t === 'chat_edit' && data.msg) {
        if (!updateChatMsg(data.msg, false)) appendChatMsg(data.msg, false);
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

  async function sendChat() {
    const text = chatInput.value.trim();
    if (!text || sendingChat) return;
    sendingChat = true;
    chatInput.value = '';
    haptic('light');
    const kickoff = text.split(' ')[0].toLowerCase();
    if (kickoff === '/play' || kickoff === '/vplay'
        || /^(play|bajao|chalao|sunao)\b/i.test(text)) {
      setPending(true);
    }
    try {
      await api.post(`/music/rooms/${roomId}/chat`, { text },
        { timeout: 10000 });
    } catch (e) {
      setPending(false);
      if (viewGen === gen) toast(e.message, 'error');
    } finally {
      sendingChat = false;
    }
  }

  async function runQuick(action) {
    haptic('light');
    try {
      await api.post(`/music/rooms/${roomId}/command`, { action },
        { timeout: 8000 });
    } catch (e) {
      if (viewGen === gen) toast(e.message, 'error');
    }
  }

  async function sendAction(action) {
    if (actionBusy) return;
    actionBusy = true;
    haptic('medium');
    setActionBusyVisual(true);
    if (action === 'skip') setPending(true);
    try {
      await api.post(`/music/rooms/${roomId}/command`, { action },
        { timeout: 8000 });
    } catch (e) {
      setPending(false);
      if (viewGen === gen) {
        toast(e.message, 'error');
        if (lastState && lastState.current) setPauseIcon(!!lastState.current.paused);
      }
    } finally {
      actionBusy = false;
      setActionBusyVisual(false);
    }
  }

  function goBackFromRoom() {
    const cur = lastState && lastState.current;
    // Keep the room live whenever an audio song exists. Local playback can
    // still be buffering or paused because of autoplay rules, and checking
    // isPlaying() here used to send people into the leave dialog and stop
    // the session instead of returning to the live room card.
    if (cur && (cur.mode || 'audio') === 'audio') {
      navigate('/music');
    } else {
      showExitDialog();
    }
  }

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
    if (exitOverlay) return;
    const ov = el('div', { class: 'mr-exit-overlay' },
      el('div', { class: 'mr-exit-card' },
        el('div', { class: 'mr-exit-title', text: 'Leave Music Room?' }),
        el('div', { class: 'mr-exit-sub', text: 'Your listening party continues without you.' }),
        el('div', { class: 'mr-dialog-btns' },
          el('button', {
            class: 'mr-dialog-btn mr-dialog-btn-danger',
            onclick: async () => {
              closeExitDialog();
              try { await api.post(`/music/rooms/${roomId}/leave`); } catch (_) {}
              doTeardown(true);
              navigate('/lounge');
            },
          }, 'LEAVE'),
          el('button', {
            class: 'mr-dialog-btn mr-dialog-btn-cancel',
            onclick: closeExitDialog,
          }, 'CANCEL'))));

    ov.addEventListener('pointerdown', (e) => {
      if (e.target === ov) closeExitDialog();
    });

    document.body.append(ov);
    exitOverlay = ov;
    onCleanup(closeExitDialog);
  }

  function doTeardown(forceStop) {
    if (tornDown) return;
    tornDown = true;
    viewGen++;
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
    setPending(false);

    if (forceStop) {
      miniPlayer.end();
    } else if (canContinue) {
      /* Hand the still-live audio session to the global mini player.
         This must not depend on isPlaying(): a buffering or paused
         audio element is still an active room, and killing it here is
         what made the floating player vanish after navigation. */
      if (!miniPlayer.revive(cur)) miniPlayer.start(roomId, cur);
    } else {
      miniPlayer.end();
    }

    if (chatPanel && chatPanel.parentNode) chatPanel.classList.remove('open');
    if (root.parentNode) root.remove();
  }

  onCleanup(() => doTeardown());

  chatSend.addEventListener('click', sendChat);
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); sendChat(); }
  });

  await loadInitial();
}
