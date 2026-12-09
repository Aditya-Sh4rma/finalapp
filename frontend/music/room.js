import { api, devAuth } from '../js/api.js?v=20261208a';
import { store } from '../js/store.js?v=20261208a';
import { el, toast } from '../js/ui.js?v=20261208a';
import { navigate, onCleanup } from '../js/router.js?v=20261208a';
import { haptic, isTelegram, wsAuthProtocols, tgFullscreen, bindBackButton } from '../js/tg.js?v=20261208a';
import { initAudio, unlockAudio, playSong, stopAudio, preloadNext,
         switchToNext, isNextPreloaded, resumeLocal, onAudioError,
         onAudioEnded, onAudioBuffering, getCurrentPosition, syncServerTime,
         pauseLocal, nowMs, isPlaying, isUnlocked,
         hasCurrentSource } from './audio.js?v=20261208a';
import { mediaSource } from '../js/mediaShield.js?v=20261208a';
import { miniPlayer } from './miniPlayer.js?v=20261208a';
import { openInviteSheet } from '../js/musicRooms.js?v=20261208a';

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

  const loader = el('div', {
    class: 'mr-room-loading', role: 'status', 'aria-label': 'Loading music room',
  }, el('span', { class: 'mr-room-loader', 'aria-hidden': 'true' }));
  document.body.append(loader);
  onCleanup(() => loader.remove());

  /* Build the whole room off-DOM. Nothing pops in piece by piece; the
     loader is replaced only after the first state and artwork are ready. */
  const root = el('div', { class: 'mr-root mr-room-page' });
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
  let autoplayTimer = null;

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
  let lastAppliedMediaKey = null;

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
  const listenersEl = el('span', { class: 'mr-listener-count', text: '0' });
  let reconnecting = false;

  const codeBtn = el('button', {
    class: 'mr-code-inline',
    type: 'button',
    'aria-label': 'Copy room code',
    onclick: () => {
      haptic('success');
      try {
        navigator.clipboard.writeText(codeVal.textContent);
        toast('Code copied');
      } catch (_) { toast('Code: ' + codeVal.textContent); }
    },
  }, el('span', { class: 'mr-code-prefix', text: 'Code ' }), codeVal);

  const headerSub = el('span', { class: 'mr-hdr-sub' });

  function paintHeaderSub() {
    if (reconnecting) {
      headerSub.textContent = 'Reconnecting...';
      return;
    }
    headerSub.replaceChildren(
      codeBtn,
      el('span', { class: 'mr-hdr-sep', text: ' · ' }),
      listenersEl,
      el('span', { text: ' listening' }),
    );
  }
  paintHeaderSub();

  const inviteBtn = el('button', {
    class: 'mr-hdr-btn mr-invite-btn',
    type: 'button',
    'aria-label': 'Invite',
    title: 'Invite',
    onclick: () => {
      haptic('light');
      openInviteSheet({
        roomId,
        roomName: (lastState && lastState.room_name) || 'Music Room',
      });
    },
  }, svgIcon(P_INVITE));

  const header = el('div', { class: 'mr-header' },
    el('button', {
      class: 'mr-hdr-btn mr-hdr-circle', type: 'button', 'aria-label': 'Back',
      onclick: () => { haptic('light'); goBackFromRoom(); },
    }, svgIcon(P_BACK)),
    el('div', { class: 'mr-hdr-mid' },
      roomNameEl,
      headerSub,
    ),
    inviteBtn);

  const thumbEl = el('img', { class: 'mr-thumb', alt: '',
    referrerpolicy: 'no-referrer' });
  const videoEl = el('video', { class: 'mr-video', playsinline: true, preload: 'auto' });
  const spinEl = el('div', { class: 'mr-spinner' }, el('i'));

  const fsBtn = el('button', { class: 'mr-fs-btn', 'aria-label': 'Fullscreen',
    onclick: () => { haptic('light'); openFullscreenView(); },
  }, svgIcon(P_FS));

  const fallbackArt = el('div', { class: 'mr-fallback-art', 'aria-hidden': 'true' },
    el('span', { class: 'mr-fa-orb a' }),
    el('span', { class: 'mr-fa-orb b' }),
    el('span', { class: 'mr-fa-wave w1' }),
    el('span', { class: 'mr-fa-wave w2' }));

  const joinOverlay = el('button', {
    class: 'mr-join-overlay',
    type: 'button',
    'aria-label': 'Tap to start playback',
    text: 'Tap to play',
  });

  const screen = el('div', { class: 'mr-screen2' },
    fallbackArt, thumbEl, videoEl, spinEl, joinOverlay, fsBtn);

  let activeThumbUrl = '';
  let thumbFallbackTried = false;

  function setThumb(cur) {
    const url = (cur && cur.thumbnail) ? String(cur.thumbnail) : '';
    if (!url) {
      activeThumbUrl = '';
      thumbFallbackTried = false;
      thumbEl.removeAttribute('src');
      screen.classList.remove('has-thumb');
      return;
    }
    const currentSrc = mediaSource(thumbEl) || thumbEl.getAttribute('src') || '';
    if (url === activeThumbUrl && currentSrc === url
        && screen.classList.contains('has-thumb')) {
      return;
    }
    activeThumbUrl = url;
    thumbFallbackTried = false;
    screen.classList.remove('has-thumb');
    thumbEl.src = url;
  }

  const onThumbReady = () => {
    if (!activeThumbUrl) return;
    const raw = thumbEl.getAttribute('src') || '';
    if (raw.startsWith('data:image/svg+xml') && thumbEl.dataset.mediaLoaded !== '1') return;
    screen.classList.add('has-thumb');
  };
  thumbEl.addEventListener('media:loaded', onThumbReady);
  thumbEl.addEventListener('load', onThumbReady);
  thumbEl.addEventListener('error', () => {
    const cur = lastState && lastState.current;
    if (!thumbFallbackTried && cur && cur.video_id) {
      const fb = `https://i.ytimg.com/vi/${cur.video_id}/hqdefault.jpg`;
      if (fb !== activeThumbUrl) {
        thumbFallbackTried = true;
        activeThumbUrl = fb;
        thumbEl.src = fb;
        return;
      }
    }
    screen.classList.remove('has-thumb');
  });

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
  const offAudioBuf = onAudioBuffering((v) => {
    if (!screen.classList.contains('video-mode')) setVBuf(v);
  });
  onCleanup(() => {
    offAudioBuf();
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
        if (!audioUnlocked) {
          audioUnlocked = true;
          clearInterval(autoplayTimer);
          autoplayTimer = null;
          joinOverlay.classList.add('is-hidden');
        }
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

  /* Empty artwork taps must never restart or re-seek the current song.
     Video can be resumed by tapping the video itself. */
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
  const addedByEl = el('div', { class: 'mr-added-by', text: 'Type /play and a song name in chat' });
  const pTime = el('span', { class: 'mr-p-time', text: '0:00' });
  const pDur = el('span', { class: 'mr-p-dur', text: '0:00' });
  const pBarFill = el('div', { class: 'mr-p-fill' });
  const pKnob = el('span', { class: 'mr-p-knob' });
  const pBar = el('div', { class: 'mr-p-bar' }, pBarFill, pKnob);

  const songInfo = el('div', { class: 'mr-songinfo' },
    songTitle,
    addedByEl,
    el('div', { class: 'mr-p-progress' }, pTime, pBar, pDur));

  function resetProgressInstant() {
    pBarFill.style.transition = 'none';
    pBarFill.style.width = '0%';
    if (pKnob) pKnob.style.left = '0%';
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

      /* Autoplay was blocked when the room opened and the song was still
         silent when this tap started: use the tap to start playback instead
         of pausing for everyone. Without this the first tap primed audio and
         paused it in the same gesture, so users needed pause -> play. */
      if (!cur.paused && !wasPlayingAtTapStart) {
        startPlaybackNow();
        return;
      }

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
    class: 'mr-ctrl mr-ctrl-end', 'aria-label': 'End the music and clear the queue',
    onclick: () => confirmEnd(),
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

  const queueCount = el('span', { class: 'mr-queue-count', text: '0 songs' });
  const queueEl = el('div', { class: 'mr-queue' });
  const queueWrap = el('div', { class: 'mr-queue-wrap' },
    el('div', { class: 'mr-queue-head' },
      el('span', { class: 'mr-queue-label', text: 'Up next' }),
      queueCount),
    queueEl);

  const chatList = el('div', { class: 'mr-chat-list', role: 'log', 'aria-live': 'polite' });
  const chatScroller = el('div', { class: 'mr-chat-scroller' }, chatList);

  const chatEmpty = el('div', { class: 'mr-chat-empty' },
    el('span', { class: 'mr-chat-empty-title', text: 'Room chat' }),
    el('span', {
      class: 'mr-chat-empty-text',
      text: 'Type /play and a song name, or just say hello.',
    }));
  chatList.append(chatEmpty);

  const chatDownCount = el('span', { class: 'mr-chat-down-count' });
  const chatDown = el('button', {
    class: 'mr-chat-down', type: 'button', 'aria-label': 'Jump to newest message',
    hidden: true,
  }, svgIcon('<path d="m6 9 6 6 6-6"/>'), chatDownCount);

  const chatOnline = el('span', { class: 'mr-chat-online', text: '0 online' });
  const chatClose = el('button', {
    class: 'mr-chat-close', type: 'button', 'aria-label': 'Close chat',
    onclick: () => { haptic('light'); setChatOpen(false); },
  }, svgIcon('<path d="M18 6 6 18M6 6l12 12"/>'));

  const chatHead = el('div', { class: 'mr-chat-head' },
    el('div', { class: 'mr-chat-headcopy' },
      el('span', { class: 'mr-chat-title', text: 'Room chat' }),
      chatOnline),
    chatClose);

  const chatInput = el('input', {
    class: 'mr-chat-input', type: 'text',
    placeholder: 'Message or /play a song', maxlength: '200',
    autocomplete: 'off',
    enterkeyhint: 'send',
  });
  const chatSend = el('button', {
    class: 'mr-chat-send', type: 'button', 'aria-label': 'Send', hidden: true,
  }, svgIcon(P_SEND));

  const SLASH_COMMANDS = [
    { cmd: '/play', desc: 'Play or queue audio' },
    { cmd: '/vplay', desc: 'Play or queue video' },
    { cmd: '/skip', desc: 'Skip current song' },
    { cmd: '/pause', desc: 'Pause or resume playback' },
    { cmd: '/end', desc: 'Stop playback and clear the queue' },
  ];
  const slashList = el('div', { class: 'mr-slash-list', hidden: true });

  function paintSlashList() {
    const raw = chatInput.value;
    const show = raw.startsWith('/') && !raw.includes(' ');
    slashList.hidden = !show;
    if (!show) { slashList.replaceChildren(); return; }
    const token = raw.trim().toLowerCase();
    const rows = SLASH_COMMANDS.filter((c) => c.cmd.startsWith(token));
    slashList.replaceChildren(...rows.map((c) => {
      const row = el('button', {
        class: 'mr-slash-row', type: 'button',
        onclick: () => {
          chatInput.value = c.cmd + ' ';
          haptic('light');
          paintSlashList();
          updateSendVisibility();
          try { chatInput.focus(); } catch (_) {}
        },
      },
        el('span', { class: 'mr-slash-cmd', text: c.cmd }),
        el('span', { class: 'mr-slash-desc', text: c.desc }),
      );
      return row;
    }));
  }

  function updateSendVisibility() {
    const has = !!chatInput.value.trim();
    chatSend.hidden = !has;
    paintSlashList();
  }
  chatInput.addEventListener('input', updateSendVisibility);
  updateSendVisibility();

  const composer = el('div', { class: 'mr-composer' }, chatInput, chatSend);
  const chatPanel = el('div', {
    class: 'mr-chat-panel', role: 'dialog', 'aria-label': 'Room chat', 'aria-hidden': 'true',
  }, chatHead, chatScroller, chatDown, slashList, composer);

  const chatScrim = el('div', { class: 'mr-chat-scrim', hidden: true });

  const chatFAB = el('button', {
    class: 'mr-chat-fab', type: 'button', 'aria-label': 'Open chat, 0 new',
    onclick: () => { haptic('light'); setChatOpen(!chatOpen); },
  }, svgIcon(P_CHAT));

  const chatBadge = el('span', { class: 'mr-chat-badge', text: '0', style: 'display:none' });
  chatFAB.append(chatBadge);

  function setChatBadge(n) {
    chatBadge.textContent = n > 99 ? '99+' : String(n);
    chatBadge.style.display = n > 0 ? '' : 'none';
    chatFAB.setAttribute('aria-label', `Open chat, ${n} new`);
  }

  function setChatOpen(v) {
    chatOpen = v;
    chatPanel.classList.toggle('open', v);
    chatPanel.setAttribute('aria-hidden', String(!v));
    chatScrim.hidden = !v;
    if (v) {
      unreadChat = 0;
      setChatBadge(0);
      requestAnimationFrame(() => {
        chatList.scrollTop = chatList.scrollHeight;
        chatDown.hidden = true;
        chatDownCount.dataset.n = '0';
        chatDownCount.textContent = '';
        try { chatInput.focus(); } catch (_) {}
      });
    }
  }

  chatScrim.addEventListener('click', () => setChatOpen(false));

  let chatDrag = null;
  chatPanel.addEventListener('pointerdown', (e) => {
    if (!chatOpen || e.target.closest('button, input, .mr-slash-list')) return;
    chatDrag = { x: e.clientX, y: e.clientY };
    chatPanel.style.transition = 'none';
  });
  chatPanel.addEventListener('pointermove', (e) => {
    if (!chatDrag) return;
    const dx = e.clientX - chatDrag.x;
    const dy = e.clientY - chatDrag.y;
    if (dx <= 0 || Math.abs(dy) > Math.abs(dx) + 12) return;
    chatPanel.style.transform = `translateX(${Math.min(dx, 260)}px)`;
  });
  const endChatDrag = (e) => {
    if (!chatDrag) return;
    const dx = e.clientX - chatDrag.x;
    chatDrag = null;
    chatPanel.style.transition = '';
    chatPanel.style.transform = '';
    if (dx > 60) setChatOpen(false);
  };
  chatPanel.addEventListener('pointerup', endChatDrag);
  chatPanel.addEventListener('pointercancel', () => {
    chatDrag = null;
    chatPanel.style.transition = '';
    chatPanel.style.transform = '';
  });

  chatDown.addEventListener('click', () => {
    chatList.scrollTop = chatList.scrollHeight;
    chatDown.hidden = true;
    chatDownCount.dataset.n = '0';
    chatDownCount.textContent = '';
  });
  chatList.addEventListener('scroll', () => {
    const near = chatList.scrollHeight - chatList.scrollTop
      - chatList.clientHeight < 60;
    if (near) {
      chatDown.hidden = true;
      chatDownCount.dataset.n = '0';
      chatDownCount.textContent = '';
    }
  });

  const stage = el('div', { class: 'mr-stage' },
    screen, songInfo, controls, queueWrap);

  root.append(header, stage, chatFAB, chatScrim, chatPanel);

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

    if (isUnlocked() || isPlaying()) {
      audioUnlocked = true;
      joinOverlay.classList.add('is-hidden');
    }

    applyState(roomState);

    miniPlayer.dismiss(roomId, roomState.current);
    miniPlayer.setBeacon(roomId);
    connectWs();
  }

  function showClosedUI(e) {
    const msg = String((e && e.message) || '').toLowerCase();
    const notFound = msg.includes('not found') || msg.includes('not in');
    /* No dead-end room page: a closed or expired invite goes straight back
       to the music lobby with a short message. */
    toast(notFound ? 'Room not found.' : 'This room has ended.');
    doTeardown(true);
    navigate('/music');
  }

  /* Actual local playback state. Server state can say "playing" while the
     WebView blocked autoplay, so overlay/pause logic must look at the
     element, not just room.current.paused. */
  function localPlaybackActive() {
    const cur = lastState && lastState.current;
    if (!cur) return false;
    if ((cur.mode || 'audio') === 'video') {
      return !!(videoEl.getAttribute('src') && !videoEl.paused);
    }
    return isPlaying();
  }

  let primeTimer = null;
  let primeUntil = 0;

  function clearPrimeRetry() {
    if (primeTimer) {
      clearInterval(primeTimer);
      primeTimer = null;
    }
    primeUntil = 0;
  }

  function syncJoinOverlay() {
    const cur = lastState && lastState.current;
    const blocked = !!(cur && !cur.paused && !localPlaybackActive());
    const priming = primeUntil > Date.now();
    joinOverlay.classList.toggle('is-hidden', !blocked || priming);
  }

  /* Start the current song on this device after a user gesture. Some
     WebViews reject the first play() because the stream has not buffered
     yet; retrying for a few seconds keeps the gesture's activation and
     avoids asking for a second tap. */
  function startPlaybackNow() {
    const cur = lastState && lastState.current;
    if (!cur || cur.paused) return;
    audioUnlocked = true;
    clearInterval(autoplayTimer);
    autoplayTimer = null;
    joinOverlay.classList.add('is-hidden');
    unlockAudio();
    ensurePlayback(cur);
    if (screen.classList.contains('video-mode')
        && videoEl.paused && videoEl.src) {
      videoEl.play().catch(() => {});
    }
    if (localPlaybackActive()) return;

    primeUntil = Date.now() + 8000;
    if (primeTimer) return;
    primeTimer = setInterval(() => {
      if (viewGen !== gen || !primeUntil) { clearPrimeRetry(); return; }
      if (localPlaybackActive()) {
        clearPrimeRetry();
        joinOverlay.classList.add('is-hidden');
        return;
      }
      const nowCur = lastState && lastState.current;
      if (!nowCur || nowCur.paused || Date.now() > primeUntil) {
        clearPrimeRetry();
        syncJoinOverlay();
        return;
      }
      unlockAudio();
      ensurePlayback(nowCur);
    }, 600);
  }
  onCleanup(clearPrimeRetry);

  let wasPlayingAtTapStart = false;
  const notePlaybackAtTapStart = () => {
    wasPlayingAtTapStart = localPlaybackActive();
  };
  window.addEventListener('pointerdown', notePlaybackAtTapStart, true);
  onCleanup(() => window.removeEventListener('pointerdown', notePlaybackAtTapStart, true));

  const anyTapUnlock = () => {
    if (viewGen !== gen) return;
    if (localPlaybackActive()) {
      audioUnlocked = true;
      joinOverlay.classList.add('is-hidden');
      return;
    }
    /* Some WebViews only grant media activation on click/touchend, not on
       pointerdown. Trying both keeps the first tap sufficient. */
    startPlaybackNow();
  };
  document.addEventListener('pointerdown', anyTapUnlock, true);
  document.addEventListener('click', anyTapUnlock, true);
  onCleanup(() => {
    document.removeEventListener('pointerdown', anyTapUnlock, true);
    document.removeEventListener('click', anyTapUnlock, true);
  });

  /* If the Telegram WebView allows autoplay (common when the Mini App was
     opened by tapping a Join Room button), drop the "Tap to join" overlay
     as soon as playback really starts. If autoplay is blocked the overlay
     stays and the normal tap-to-unlock path takes over. */
  function armAutoplayCheck() {
    if (audioUnlocked) return;
    clearInterval(autoplayTimer);
    let tries = 0;
    autoplayTimer = setInterval(() => {
      if (viewGen !== gen || audioUnlocked || ++tries > 8) {
        clearInterval(autoplayTimer);
        autoplayTimer = null;
        return;
      }
      const cur = lastState && lastState.current;
      const videoPlaying = !!(videoEl.getAttribute('src') && !videoEl.paused);
      if (isPlaying() || videoPlaying) {
        audioUnlocked = true;
        joinOverlay.classList.add('is-hidden');
        clearInterval(autoplayTimer);
        autoplayTimer = null;
      } else if (!cur || cur.paused) {
        clearInterval(autoplayTimer);
        autoplayTimer = null;
      }
    }, 400);
  }
  onCleanup(() => {
    clearInterval(autoplayTimer);
    autoplayTimer = null;
  });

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
    chatOnline.textContent = `${(room.members || []).length} online`;
    reconnecting = false;
    paintHeaderSub();

    controls.style.display = '';
    const hasCurrent = !!room.current;
    controls.classList.toggle('is-disabled', !hasCurrent);
    skipB.disabled = !hasCurrent;
    pauseB.disabled = !hasCurrent;
    endB.disabled = !hasCurrent;

    renderQueue(room.queue || []);
    if (Array.isArray(room.chat)) syncChat(room.chat);

    const cur = room.current;
    if (cur) miniPlayer.updateSong(roomId, cur);

    if (cur) {
      /* A queue change broadcasts the same current song. Re-applying it
         used to poke the audio element and caused a ~100ms hiccup. Only
         touch playback when the actual media state changed. */
      const mediaKey = [cur.video_id, cur.started_at, !!cur.paused,
        cur.mode || 'audio', cur.thumbnail || ''].join('|');
      if (mediaKey !== lastAppliedMediaKey) {
        lastAppliedMediaKey = mediaKey;
        applyMedia(cur);
      }
      songTitle.textContent = cur.title || 'Unknown';
      syncJoinOverlay();
      if (!cur.paused && !localPlaybackActive()) armAutoplayCheck();
      pDur.textContent = '-' + formatTime(cur.duration || 0);
      addedByEl.textContent = cur.played_by_name
        ? `Added by ${cur.played_by_name}`
        : 'Playing now';
      songInfo.classList.remove('is-empty');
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
      lastAppliedMediaKey = null;
      stopAudio();
      stopVideo();
      setPauseIcon(true);
      if (fsOverlay) closeFullscreenView();
      songTitle.textContent = 'Nothing playing';
      joinOverlay.classList.add('is-hidden');
      addedByEl.textContent = 'Type /play and a song name in chat';
      songInfo.classList.add('is-empty');
      pTime.textContent = '0:00';
      pDur.textContent = '-0:00';
      resetProgressInstant();
      setThumb(null);
    }

    const next = (room.queue || [])[0];
    if (next && next.ready && (next.mode || 'audio') === 'audio') {
      preloadNext(next.video_id, 'audio');
    }
  }

  function applyMedia(cur) {
    songTitle.textContent = cur.title || 'Unknown';

    const mode = cur.mode || 'audio';
    const mediaKey = cur.video_id + '|' + mode;
    const prevKey = currentMediaKey;
    const wasPaused = (mediaKey === prevKey) && lastPausedState === true;
    const expected = Math.max(0, (nowMs() - new Date(cur.started_at).getTime()) / 1000);
    const curPos = mode === 'video' ? (videoEl.currentTime || 0) : getCurrentPosition();
    const repeatedSame = (mediaKey === prevKey)
      && playKey && playKey !== (cur.video_id + '|' + cur.started_at + '|' + mode)
      && !wasPaused && !cur.paused && expected < 6 && curPos > 10;
    const keyChanged = mediaKey !== prevKey || repeatedSame;

    if (keyChanged) {
      currentMediaKey = mediaKey;
      stopVideo();
      resetProgressInstant();
      setThumb(cur);
      playKey = null;
      refreshFsMedia();
    } else if ((cur.thumbnail || '') !== activeThumbUrl) {
      setThumb(cur);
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
      if (isPlaying() && hasCurrentSource(cur.video_id, 'audio')) {
        resumeLocal(cur, true);
      } else if (isNextPreloaded(cur.video_id, 'audio')) {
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
    const mode = cur.mode || 'audio';
    let elapsed = Number(cur.elapsed) || 0;
    if (!cur.paused) {
      if (mode === 'video' && videoEl.src && !videoEl.paused
          && isFinite(videoEl.currentTime)) {
        elapsed = videoEl.currentTime;
      } else if (mode === 'audio' && hasCurrentSource(cur.video_id, 'audio')
          && isPlaying()) {
        elapsed = getCurrentPosition();
      } else {
        elapsed += (Date.now() - stateAt) / 1000;
      }
    }
    if (dur > 0) elapsed = Math.min(elapsed, dur);
    const pct = dur > 0 ? Math.min(100, (elapsed / dur) * 100) : 0;
    pBarFill.style.width = pct + '%';
    pKnob.style.left = pct + '%';
    pTime.textContent = formatTime(Math.max(0, elapsed));
    if (dur > 0) pDur.textContent = '-' + formatTime(Math.max(0, dur - elapsed));
    syncJoinOverlay();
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

  const queueRows = new Map();
  let lastQueueSig = null;

  function makeQueueRow(s, canRemove) {
    const makeThumbFallback = () => el('span', { class: 'mr-q-thumb mr-q-thumb-fallback' },
      el('span', { text: ((s.title || '?').trim().charAt(0) || '?').toUpperCase() }));
    let thumb;
    if (s.thumbnail) {
      thumb = el('img', { class: 'mr-q-thumb', src: s.thumbnail, alt: '',
        referrerpolicy: 'no-referrer' });
      thumb.addEventListener('error', () => {
        if (thumb.parentNode) thumb.replaceWith(makeThumbFallback());
      }, { once: true });
    } else {
      thumb = makeThumbFallback();
    }

    const title = el('span', { class: 'mr-q-title', text: s.title || 'Unknown' });
    const sub = el('span', {
      class: 'mr-q-sub',
      text: `Added by ${s.added_by_name || 'Listener'}`,
    });
    const body = el('span', { class: 'mr-q-body' }, title, sub);
    const dur = el('span', { class: 'mr-q-dur', text: formatTime(s.duration || 0) });
    const row = el('div', { class: 'mr-q-row' }, thumb, body, dur);
    const wrap = el('div', { class: 'mr-q-row-wrap' }, row);

    if (canRemove) {
      const remove = el('button', {
        class: 'mr-q-remove', type: 'button', text: 'Remove',
        'aria-label': `Remove ${s.title || 'song'} from queue`,
      });
      let startX = 0, startY = 0, dx = 0, tracking = false, opened = false;
      const setOffset = (v) => {
        row.style.transform = `translateX(${v}px)`;
        wrap.classList.toggle('is-open', v < -8);
      };
      row.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        startX = e.clientX; startY = e.clientY; dx = 0;
        tracking = true; opened = row.style.transform !== '';
      });
      row.addEventListener('pointermove', (e) => {
        if (!tracking) return;
        const mx = e.clientX - startX;
        const my = e.clientY - startY;
        if (Math.abs(my) > Math.abs(mx) && Math.abs(my) > 8) {
          tracking = false;
          setOffset(0);
          return;
        }
        dx = Math.max(-90, Math.min(0, mx + (opened ? -84 : 0)));
        if (Math.abs(dx) > 4) setOffset(dx);
      });
      const finish = () => {
        if (!tracking) return;
        tracking = false;
        setOffset(dx < -40 ? -84 : 0);
      };
      row.addEventListener('pointerup', finish);
      row.addEventListener('pointercancel', finish);
      row.addEventListener('click', () => {
        if (wrap.classList.contains('is-open')) setOffset(0);
      });
      remove.addEventListener('click', async (e) => {
        e.stopPropagation();
        haptic('light');
        remove.disabled = true;
        try {
          await api.post(`/music/rooms/${roomId}/queue/remove`,
            { video_id: s.video_id }, { timeout: 10000 });
          wrap.remove();
        } catch (err) {
          remove.disabled = false;
          toast(err.message || 'Could not remove that song', 'error');
          setOffset(0);
        }
      });
      wrap.append(remove);
    }

    return { wrap, sig: JSON.stringify([
      s.title, s.duration, s.thumbnail, s.added_by_name, canRemove,
    ]) };
  }

  function renderQueue(q) {
    const n = q.length;
    const sig = JSON.stringify([
      myId, lastState?.host_id,
      q.map((s) => [s.video_id, s.title, s.duration, s.thumbnail,
        s.added_by, s.added_by_name]),
    ]);
    if (sig === lastQueueSig) return;
    lastQueueSig = sig;
    queueCount.textContent = n === 1 ? '1 song' : `${n} songs`;

    if (!n) {
      queueRows.clear();
      queueEl.replaceChildren(el('div', { class: 'mr-queue-empty' },
        el('span', {
          class: 'mr-queue-empty-title',
          text: 'Nothing queued. Type /play and a song name in chat.',
        })));
      return;
    }

    const seen = new Set();
    const frag = document.createDocumentFragment();
    q.forEach((s) => {
      const canRemove = myId != null;
      let entry = queueRows.get(s.video_id);
      if (entry) {
        const sig = JSON.stringify([s.title, s.duration, s.thumbnail,
          s.added_by_name, canRemove]);
        if (sig !== entry.sig) entry = null;
      }
      if (!entry) {
        entry = makeQueueRow(s, canRemove);
        queueRows.set(s.video_id, entry);
      }
      seen.add(s.video_id);
      frag.append(entry.wrap);
    });
    for (const key of [...queueRows.keys()]) {
      if (!seen.has(key)) queueRows.delete(key);
    }
    queueEl.replaceChildren(frag);
  }

  function renderMsg(m) {
    if (m.lumine) return renderLumine(m);
    const mine = m.uid === myId;
    const bubble = el('div', {
      class: 'mr-chat-bubble' + (mine ? ' mine' : ''),
      text: m.text || '',
    });
    if (mine) return el('div', { class: 'mr-msg mine' }, bubble);

    const initial = ((m.name || '?').trim().charAt(0) || '?').toUpperCase();
    const ava = el('div', {
      class: 'mr-ava',
      style: `--ava-h:${hashHue(m.uid)}`,
    }, initial);
    return el('div', { class: 'mr-msg' },
      ava,
      el('div', { class: 'mr-msg-stack' },
        el('span', { class: 'mr-msg-name', text: m.name || 'Listener' }),
        bubble));
  }

  function renderLumine(m) {
    const type = m.type || 'system';
    const lines = String(m.text || '').split('\n').filter((line) => line.trim());
    const node = el('div', { class: 'mr-sys-line mr-sys-' + type });
    lines.forEach((line) => node.append(el('span', { text: line })));
    if (type === 'searching') {
      node.append(el('span', { class: 'mr-sys-typing' }, el('i'), el('i'), el('i')));
    }
    return node;
  }

  let lastChatTs = 0;
  function maybeDateDivider(m) {
    const t = tsOf(m);
    if (!t) return;
    const prev = lastChatTs;
    lastChatTs = t;
    if (prev && t - prev < 15 * 60 * 1000) return;
    const d = new Date(t);
    if (!isFinite(d.getTime())) return;
    const today = new Date();
    const sameDay = d.toDateString() === today.toDateString();
    const label = sameDay
      ? `Today ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
    chatList.append(el('div', { class: 'mr-date-divider', text: label }));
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
    if (!quiet || !lastChatTs) maybeDateDivider(m);
    const node = renderMsg(m);
    if (m.id != null) {
      node.dataset.mid = String(m.id);
      node.dataset.sig = chatSig(m);
    }
    chatList.append(node);
    while (chatList.children.length > 120) chatList.firstChild.remove();
    if (quiet) return;

    const near = chatList.scrollHeight - chatList.scrollTop
      - chatList.clientHeight < 90;
    if (chatOpen && near) {
      chatList.scrollTop = chatList.scrollHeight;
      chatDown.hidden = true;
    } else if (chatOpen) {
      chatDown.hidden = false;
      if (chatDownCount) {
        const n = Number(chatDownCount.dataset.n || 0) + 1;
        chatDownCount.dataset.n = String(n);
        chatDownCount.textContent = n > 99 ? '99+' : String(n);
      }
    } else if (!m.lumine && m.uid !== myId) {
      unreadChat++;
      setChatBadge(unreadChat);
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
      reconnecting = false;
      paintHeaderSub();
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
      reconnecting = true;
      paintHeaderSub();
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
    reconnecting = true;
    paintHeaderSub();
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
    updateSendVisibility();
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

  let endAlert = null;

  function closeEndAlert() {
    if (endAlert) { endAlert.remove(); endAlert = null; }
  }

  function confirmEnd() {
    if (endAlert) return;
    haptic('medium');
    const overlay = el('div', { class: 'mr-stop-overlay' });
    const keepBtn = el('button', {
      class: 'mr-stop-secondary', type: 'button', text: 'Keep playing',
    });
    const stopBtn = el('button', {
      class: 'mr-stop-primary', type: 'button', text: 'Stop music',
    });
    const card = el('div', { class: 'mr-stop-card' },
      el('h2', { class: 'mr-stop-title', text: 'Stop the music?' }),
      el('p', {
        class: 'mr-stop-text',
        text: 'The current song stops and the whole queue clears for everyone in the room.',
      }),
      el('div', { class: 'mr-stop-actions' }, stopBtn, keepBtn));
    overlay.append(card);
    overlay.addEventListener('pointerdown', (e) => {
      if (e.target === overlay) closeEndAlert();
    });
    keepBtn.addEventListener('click', closeEndAlert);
    stopBtn.addEventListener('click', () => {
      closeEndAlert();
      sendAction('end');
    });
    document.body.append(overlay);
    endAlert = overlay;
    onCleanup(closeEndAlert);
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
  if (viewGen !== gen) return;
  loader.remove();
  document.body.append(root);
}
