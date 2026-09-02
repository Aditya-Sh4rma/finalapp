import { api } from '../js/api.js';
import { store } from '../js/store.js';
import { el, icon, toast } from '../js/ui.js';
import { navigate, onCleanup } from '../js/router.js';
import { haptic, isTelegram, initData } from '../js/tg.js';
import { initAudio, unlockAudio, playSong, stopAudio, preloadNext,
         syncServerTime, isPlaying, pauseLocal, resumeLocal } from './audio.js';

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
const P_VOL = '<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>';
const P_CHAT = '<path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1L3 21l1.6-4.2A8.5 8.5 0 1 1 21 12z"/>';
const P_BACK = '<path d="M15 18l-6-6 6-6"/>';
const P_RIGHT = '<path d="M9 18l6-6-6-6"/>';
const P_LIST = '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>';
const P_SEND = '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>';

export async function render(container, params) {
  viewGen++;
  const gen = viewGen;
  const roomId = params.id;
  const myId = store.me ? store.me.id : null;

  container.classList.add('mr-room-page');
  const root = el('div', { class: 'mr-root' });
  container.append(root);

  initAudio();
  let unlockOverlay = null;
  let audioUnlocked = false;
  let videoMode = false;

  let ws = null;
  let pollTimer = null;
  let reconnectTimer = null;
  let pingTimer = null;
  let lastState = null;
  let currentSongId = null;
  let chatOpen = false;
  let fullscreen = false;
  let lastChatLen = 0;

  /* ================= HEADER ================= */
  const roomNameEl = el('span', { class: 'mr-roomname', text: 'Music Room' });
  const codeVal = el('span', { class: 'mr-code-val', text: '—' });
  const listenersEl = el('span', { class: 'mr-online-num', text: '0' });

  const header = el('div', { class: 'mr-header' },
    el('button', {
      class: 'mr-hdr-btn', 'aria-label': 'Back',
      onclick: function() { haptic('light'); showExitDialog(); },
    }, svgIcon(P_BACK)),
    el('div', { class: 'mr-hdr-mid' },
      roomNameEl,
      el('div', {
        class: 'mr-code-chip', title: 'Copy room code',
        onclick: function() {
          haptic('success');
          try {
            navigator.clipboard.writeText(codeVal.textContent);
            toast('Room code copied');
          } catch (err) { toast('Code: ' + codeVal.textContent); }
        },
      }, codeVal, svgIcon(P_LIST))),
    el('div', { class: 'mr-online-wrap' },
      el('div', { class: 'mr-online-dot' }),
      listenersEl));

  /* ================= MEDIA SCREEN ================= */
  const thumbEl = el('img', { class: 'mr-thumb', alt: '', loading: 'lazy',
    referrerpolicy: 'no-referrer' });
  const videoEl = el('video', { class: 'mr-video', playsinline: true });
  const fsBtn = el('button', { class: 'mr-fs-btn', 'aria-label': 'Fullscreen',
    onclick: function() { haptic('light'); toggleFullscreen(); },
  }, svgIcon(P_FS));

  const screen = el('div', { class: 'mr-screen2' }, thumbEl, videoEl, fsBtn);

  thumbEl.addEventListener('click', function() {
    haptic('light');
    const cur = lastState && lastState.current;
    if (cur && cur.mode === 'video') startVideo();
  });

  videoEl.addEventListener('click', function() {
    if (videoEl.paused) videoEl.play().catch(function() {});
  });

  function startVideo() {
    const cur = lastState && lastState.current;
    if (!cur || videoMode) return;
    videoMode = true;
    videoEl.src = '/api/v1/music/stream/' + cur.video_id + '?mode=video';
    const target = new Date(cur.started_at).getTime();
    videoEl.currentTime = Math.max(0, (Date.now() - target) / 1000);
    videoEl.play().catch(function() {});
    screen.classList.add('video-mode');
    pauseLocal();
  }

  function exitVideoMode() {
    videoMode = false;
    if (videoEl) {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    }
    screen.classList.remove('video-mode');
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

  /* ================= CONTROLS ================= */
  const skipB = el('button', {
    class: 'mr-ctrl', 'aria-label': 'Skip',
    onclick: function() { sendCommand('/skip'); },
  }, svgIcon(P_SKIP));

  const pauseB = el('button', {
    class: 'mr-ctrl mr-ctrl-pause', 'aria-label': 'Pause',
    onclick: function() { sendCommand('/pause'); },
  }, svgIcon(P_PAUSE));

  const endB = el('button', {
    class: 'mr-ctrl mr-ctrl-end', 'aria-label': 'End',
    onclick: function() { sendCommand('/end'); },
  }, svgIcon(P_END));

  const controls = el('div', { class: 'mr-controls' }, skipB, pauseB, endB);

  /* ================= QUEUE ================= */
  const queueEl = el('div', { class: 'mr-queue' });
  const queueWrap = el('div', { class: 'mr-queue-wrap' },
    el('span', { class: 'mr-queue-label', text: 'QUEUE' }),
    queueEl);

  /* ================= CHAT DRAWER (right side) ================= */
  const chatList = el('div', { class: 'mr-chat-list' });
  const chatInput = el('input', {
    class: 'mr-chat-input', type: 'text',
    placeholder: 'Message or /play song...', maxlength: '500',
  });
  const chatSend = el('button', { class: 'mr-chat-send', 'aria-label': 'Send' },
    svgIcon(P_SEND));

  const chatPanel = el('div', { class: 'mr-chat-panel' },
    el('div', { class: 'mr-chat-head' },
      el('span', { class: 'mr-chat-title', text: 'ROOM CHAT' }),
      el('button', {
        class: 'mr-chat-close', 'aria-label': 'Close chat',
        onclick: function() { setChatOpen(false); },
      }, svgIcon(P_RIGHT))),
    chatList,
    el('div', { class: 'mr-composer' }, chatInput, chatSend));

  const chatFAB = el('button', {
    class: 'mr-chat-fab', 'aria-label': 'Open chat',
    onclick: function() { haptic('light'); setChatOpen(!chatOpen); },
  }, svgIcon(P_CHAT));

  const chatBadge = el('span', { class: 'mr-chat-badge', text: '0', style: 'display:none' });
  chatFAB.append(chatBadge);

  let unreadChat = 0;

  function setChatOpen(v) {
    chatOpen = v;
    chatPanel.classList.toggle('open', v);
    if (v) {
      unreadChat = 0;
      chatBadge.style.display = 'none';
      chatList.scrollTop = chatList.scrollHeight;
      setTimeout(function() {
        if (chatOpen) {
          chatInput.focus();
          chatInput.scrollIntoView({ block: 'nearest' });
        }
      }, 320);
    }
  }

  /* ================= ASSEMBLE ================= */
  const stage = el('div', { class: 'mr-stage' },
    screen, songInfo, controls, queueWrap);

  root.append(header, stage, chatFAB, chatPanel);

  /* ================= DATA ================= */
  async function loadInitial() {
    try {
      const r = await api.get('/music/rooms/' + roomId);
      if (viewGen !== gen) return;
      applyState(r.room);
    } catch (e) {
      if (viewGen !== gen) return;
      root.innerHTML = '';
      root.append(
        el('div', { class: 'mr-header' },
          el('button', { class: 'mr-hdr-btn',
            onclick: function() { navigate('/lounge'); } }, svgIcon(P_BACK)),
          el('div', { class: 'mr-hdr-mid' },
            el('span', { class: 'mr-roomname', text: 'ROOM CLOSED' }))),
        el('div', { class: 'mr-centered' },
          el('p', { class: 'muted', text: e.message }),
          el('button', { class: 'btn btn-primary mt-16',
            onclick: function() { navigate('/music'); } }, 'BACK TO LOBBY')));
      return;
    }
    connectWs();
    showUnlock();
  }

  function showUnlock() {
    if (audioUnlocked || unlockOverlay) return;
    unlockOverlay = el('div', { class: 'mr-unlock-overlay' },
      el('div', { class: 'mr-unlock-card' },
        svgIcon(P_VOL, 'mr-unlock-icon'),
        el('div', { class: 'mr-unlock-title', text: 'Enable Sound' }),
        el('div', { class: 'mr-unlock-sub', text: 'Tap to join the listening party' }),
        el('button', {
          class: 'btn btn-primary',
          onclick: async function() {
            haptic('medium');
            await unlockAudio();
            audioUnlocked = true;
            unlockOverlay.remove();
            unlockOverlay = null;
            if (lastState && lastState.current) applyMedia(lastState.current);
          },
        }, 'JOIN LISTENING')));
    document.body.append(unlockOverlay);
  }

  /* ================= STATE ================= */
  function applyState(room) {
    lastState = room;
    syncServerTime(room.server_time);
    if (room.room_name) roomNameEl.textContent = room.room_name;
    codeVal.textContent = room.code || '—';
    listenersEl.textContent = String((room.members || []).length);

    renderQueue(room.queue || []);

    const chatLen = (room.chat || []).length;
    if (chatLen !== lastChatLen) {
      renderChat(room.chat || []);
    }

    const cur = room.current;

    if (cur) {
      applyMedia(cur);
      pDur.textContent = formatTime(cur.duration || 0);
      pauseB.innerHTML = '';
      pauseB.append(svgIcon(cur.paused ? P_PLAY : P_PAUSE));
    } else {
      songTitle.textContent = 'Nothing playing';
      pTime.textContent = '0:00';
      pDur.textContent = '0:00';
      pBarFill.style.width = '0%';
      currentSongId = null;
      thumbEl.removeAttribute('src');
      screen.classList.remove('has-thumb');
      exitVideoMode();
    }

    const next = (room.queue || [])[0];
    if (next) preloadNext(next.video_id, next.mode || 'audio');
  }

  function applyMedia(cur) {
    songTitle.textContent = cur.title || 'Unknown';

    if (cur.video_id !== currentSongId) {
      currentSongId = cur.video_id;
      exitVideoMode();
      if (cur.thumbnail) {
        thumbEl.src = cur.thumbnail;
        screen.classList.add('has-thumb');
      } else {
        thumbEl.removeAttribute('src');
        screen.classList.remove('has-thumb');
      }
      if (audioUnlocked && cur.mode === 'audio') {
        playSong(cur);
        schedulePlayRetry();
      }
    } else if (videoMode && cur.mode === 'video') {
      const target = new Date(cur.started_at).getTime();
      videoEl.currentTime = Math.max(0, (Date.now() - target) / 1000);
      if (!cur.paused && videoEl.paused) {
        videoEl.play().catch(function() {});
      }
    }
    if (cur.mode !== 'video' && videoMode) exitVideoMode();
  }

  function schedulePlayRetry() {
    setTimeout(function() {
      if (viewGen !== gen) return;
      if (audioUnlocked && !videoMode && !isPlaying()) {
        playSong(lastState.current);
      }
    }, 1200);
  }

  function formatTime(s) {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return m + ':' + String(sec).padStart(2, '0');
  }

  let stateAt = Date.now();

  let progressIv = setInterval(function() {
    if (!lastState || !lastState.current) return;
    const cur = lastState.current;
    let elapsed = cur.elapsed || 0;
    if (!cur.paused) {
      elapsed = (cur.elapsed || 0) + (Date.now() - stateAt) / 1000;
    }
    const pct = Math.min(100, (elapsed / (cur.duration || 1)) * 100);
    pBarFill.style.width = pct + '%';
    pTime.textContent = formatTime(elapsed);
  }, 1000);
  onCleanup(function() { clearInterval(progressIv); });

  let lastPausedState = null;
  const pauseWatchIv = setInterval(function() {
    if (!lastState || !lastState.current) return;
    const paused = !!lastState.current.paused;
    if (paused !== lastPausedState) {
      lastPausedState = paused;
      if (videoMode) {
        if (paused) {
          videoEl.pause();
        } else {
          const target = new Date(lastState.current.started_at).getTime();
          videoEl.currentTime = Math.max(0, (Date.now() - target) / 1000);
          videoEl.play().catch(function() {});
        }
      } else if (paused) {
        pauseLocal();
      } else {
        resumeLocal(lastState.current);
      }
    }
  }, 1000);
  onCleanup(function() { clearInterval(pauseWatchIv); });

  /* ================= QUEUE RENDER ================= */
  function renderQueue(q) {
    queueEl.innerHTML = '';
    if (!q.length) {
      queueEl.append(el('span', { class: 'mr-queue-empty', text: 'Empty' }));
      return;
    }
    q.slice(0, 8).forEach(function(s, i) {
      queueEl.append(el('div', { class: 'mr-queue-item' },
        el('span', { class: 'mr-qi-num', text: String(i + 1) }),
        el('span', { class: 'mr-qi-title',
          text: (s.mode === 'video' ? '[V] ' : '') + (s.title || 'Unknown') }),
        el('span', { class: 'mr-qi-dur', text: formatTime(s.duration || 0) })));
    });
    if (q.length > 8) {
      queueEl.append(el('span', { class: 'mr-queue-more',
        text: '+' + (q.length - 8) + ' more' }));
    }
  }

  /* ================= CHAT RENDER ================= */
  function renderChat(messages) {
    const nearBtm = chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 100;
    chatList.innerHTML = '';
    for (const m of (messages || []).slice(-60)) {
      chatList.append(renderMsg(m));
    }
    lastChatLen = messages.length;
    if (nearBtm) chatList.scrollTop = chatList.scrollHeight;
  }

  function renderMsg(m) {
    if (m.lumine) return renderLumine(m);
    const mine = m.uid === myId;
    return el('div', { class: 'mr-msg' + (mine ? ' mine' : '') },
      el('span', { class: 'mr-msg-name', text: m.name || '?' }),
      el('span', { class: 'mr-msg-text', text: m.text || '' }));
  }

  function renderLumine(m) {
    const cls = 'mr-lumine mr-l-' + (m.type || 'system');
    const lines = (m.text || '').split('\n').map(function(line) {
      return el('div', { class: 'mr-lumine-line', text: line });
    });
    return el('div', { class: cls },
      el('span', { class: 'mr-lumine-badge', text: 'Lumine' }),
      ...lines);
  }

  function appendChatMsg(m) {
    chatList.append(renderMsg(m));
    lastChatLen++;
    if (chatOpen) {
      chatList.scrollTop = chatList.scrollHeight;
    } else if (!m.lumine && m.uid !== myId) {
      unreadChat++;
      chatBadge.textContent = unreadChat > 9 ? '9+' : String(unreadChat);
      chatBadge.style.display = '';
    }
  }

  /* ================= FULLSCREEN ================= */
  function toggleFullscreen() {
    haptic('light');
    fullscreen = !fullscreen;
    root.classList.toggle('mr-fullscreen', fullscreen);
    const cur = lastState && lastState.current;
    if (fullscreen) {
      setChatOpen(false);
      if (cur && cur.mode === 'video' && !videoMode) startVideo();
      if (screen.requestFullscreen) {
        screen.requestFullscreen().catch(function() {});
      }
    } else {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(function() {});
      }
    }
  }

  /* ================= WS ================= */
  function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let auth;
    if (isTelegram()) {
      auth = 'token=' + encodeURIComponent(initData());
    } else {
      const dev = new URLSearchParams(window.location.search).get('dev_id');
      auth = 'dev_id=' + encodeURIComponent(dev || '');
    }
    return proto + '//' + location.host + '/api/v1/music/ws?room=' + roomId + '&' + auth;
  }

  function connectWs() {
    if (ws) { try { ws.close(); } catch (e) {} }
    try {
      ws = new WebSocket(wsUrl());
    } catch (e) {
      startPolling();
      scheduleReconnect();
      return;
    }
    ws.onopen = function() {
      stopPolling();
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(function() {
        if (ws && ws.readyState === 1) ws.send('ping');
      }, 25000);
    };
    ws.onmessage = function(ev) {
      let data;
      try { data = JSON.parse(ev.data); } catch (e) { return; }
      if (data.t === 'error') {
        toast(data.detail || 'Connection error', 'error');
        return;
      }
      if (data.t === 'state') {
        stateAt = Date.now();
        applyState(data);
      } else if (data.t === 'chat' && data.msg) {
        appendChatMsg(data.msg);
      }
    };
    ws.onclose = function() {
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
      if (viewGen > 0 && lastState) {
        startPolling();
        scheduleReconnect();
      }
    };
    ws.onerror = function() {};
  }

  function scheduleReconnect() {
    if (reconnectTimer || !roomId) return;
    reconnectTimer = setTimeout(function() {
      reconnectTimer = null;
      if (lastState) connectWs();
    }, 5000);
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(async function() {
      try {
        const r = await api.get('/music/rooms/' + roomId);
        if (viewGen !== gen) return;
        stateAt = Date.now();
        applyState(r.room);
      } catch (e) {}
    }, 3000);
  }

  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  /* ================= ACTIONS ================= */
  async function sendChat() {
    const text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = '';
    haptic('light');
    try {
      await api.post('/music/rooms/' + roomId + '/chat', { text: text });
    } catch (e) {
      toast(e.message, 'error');
      chatInput.value = text;
    }
  }

  async function sendCommand(cmd) {
    haptic('medium');
    try {
      await api.post('/music/rooms/' + roomId + '/chat', { text: cmd });
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  function showExitDialog() {
    const ov = el('div', { class: 'mr-exit-overlay' },
      el('div', { class: 'mr-exit-card' },
        el('div', { class: 'mr-exit-title', text: 'Leave Music Room?' }),
        el('div', { class: 'mr-exit-sub', text: 'Your listening party continues without you.' }),
        el('div', { class: 'mr-exit-btns' },
          el('button', {
            class: 'btn btn-primary',
            onclick: async function() {
              ov.remove();
              try { await api.post('/music/rooms/' + roomId + '/leave'); } catch (e) {}
              doTeardown();
              navigate('/lounge');
            },
          }, 'LEAVE'),
          el('button', {
            class: 'btn btn-ghost',
            onclick: function() { ov.remove(); },
          }, 'CANCEL'))));
    document.body.append(ov);
  }

  function doTeardown() {
    viewGen++;
    if (ws) { try { ws.close(); } catch (e) {} ws = null; }
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    stopPolling();
    stopAudio();
    exitVideoMode();
    if (unlockOverlay) { unlockOverlay.remove(); unlockOverlay = null; }
    if (chatPanel && chatPanel.classList) chatPanel.classList.remove('open');
  }

  onCleanup(doTeardown);

  /* ================= EVENTS ================= */
  chatSend.addEventListener('click', sendChat);
  chatInput.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') { e.preventDefault(); sendChat(); }
  });

  /* ================= INIT ================= */
  await loadInitial();
}
