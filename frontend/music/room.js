import { api } from '../js/api.js';
import { store } from '../js/store.js';
import { el, icon, fmt, fmtTime, toast } from '../js/ui.js';
import { navigate, onCleanup } from '../js/router.js';
import { haptic, isTelegram, initData } from '../js/tg.js';
import { initAudio, unlockAudio, playSong, stopAudio, preloadNext,
         syncServerTime, setVolume, isPlaying } from './audio.js';

let viewGen = 0;

export async function render(container, params) {
  viewGen++;
  const gen = viewGen;
  const roomId = params.id;
  const myId = store.me?.id ?? null;

  container.classList.add('mr-room-page');
  const root = el('div', { class: 'mr-root' });
  container.append(root);

  /* ---- audio init + unlock overlay ---- */
  initAudio();
  let unlockOverlay = null;
  let audioUnlocked = false;

  /* ---- state ---- */
  let ws = null;
  let pollTimer = null;
  let reconnectTimer = null;
  let pingTimer = null;
  let lastState = null;

  /* ---- header ---- */
  const codeVal = el('span', { class: 'mr-code-val', text: '—' });
  const header = el('div', { class: 'mr-header' },
    el('button', {
      class: 'mr-hdr-btn', 'aria-label': 'Back',
      onclick: () => { haptic('light'); showExitDialog(); },
    }, icon('back')),
    el('div', { class: 'mr-hdr-mid' },
      el('span', { class: 'mr-hdr-phase', text: '🎧 MUSIC ROOM' }),
      el('div', { class: 'mr-code-chip', title: 'Copy room code',
        onclick: () => {
          haptic('success');
          try {
            navigator.clipboard.writeText(codeVal.textContent);
            toast('Room code copied!');
          } catch (_) { toast(`Code: ${codeVal.textContent}`); }
        },
      }, codeVal, icon('list'))),
    el('div', { class: 'mr-online-wrap' },
      el('div', { class: 'mr-online-dot' }),
      el('span', { class: 'mr-online-num', text: '0' })));

  /* ---- player bar ---- */
  const pTitle = el('span', { class: 'mr-p-title', text: 'Nothing playing' });
  const pTime = el('span', { class: 'mr-p-time', text: '0:00' });
  const pDur = el('span', { class: 'mr-p-dur', text: '0:00' });
  const pBar = el('div', { class: 'mr-p-bar' },
    el('div', { class: 'mr-p-fill', style: 'width:0%' }));
  const pVol = el('input', {
    class: 'mr-p-vol', type: 'range', min: '0', max: '100', value: '100',
    onchange: (e) => setVolume(e.target.value / 100),
  });
  const skipBtn = el('button', {
    class: 'mr-p-skip', 'aria-label': 'Skip',
    onclick: () => sendCommand('/skip'),
  }, el('span', { text: '⏭' }));

  const playerBar = el('div', { class: 'mr-player' },
    el('div', { class: 'mr-p-info' },
      el('div', { class: 'mr-p-titlerow' }, pTitle, skipBtn),
      el('div', { class: 'mr-p-progress' }, pTime, pBar, pDur)),
    el('div', { class: 'mr-p-controls' }, pVol));

  /* ---- queue strip ---- */
  const queueEl = el('div', { class: 'mr-queue' });
  const queueWrap = el('div', { class: 'mr-queue-wrap' },
    el('span', { class: 'mr-queue-label', text: 'QUEUE' }),
    queueEl);

  /* ---- chat area ---- */
  const chatList = el('div', { class: 'mr-chat-list' });
  const chatInput = el('input', {
    class: 'mr-chat-input', type: 'text',
    placeholder: 'Message or /play song…', maxlength: '500',
  });
  const sendBtn = el('button', { class: 'mr-chat-send' }, icon('send'));

  const composer = el('div', { class: 'mr-composer' }, chatInput, sendBtn);

  /* ---- assemble ---- */
  root.append(header, playerBar, queueWrap,
    el('div', { class: 'mr-chat-wrap' }, chatList), composer);

  /* ---- data ---- */
  async function loadInitial() {
    try {
      const r = await api.get(`/music/rooms/${roomId}`);
      if (viewGen !== gen) return;
      applyState(r.room);
    } catch (e) {
      if (viewGen !== gen) return;
      root.innerHTML = '';
      root.append(
        el('div', { class: 'mr-header' },
          el('button', { class: 'mr-hdr-btn', onclick: () => navigate('/lounge') }, icon('back')),
          el('div', { class: 'mr-hdr-mid' },
            el('span', { class: 'mr-hdr-phase', text: 'ROOM CLOSED' }))),
        el('div', { class: 'mr-centered' },
          el('p', { class: 'muted', text: e.message }),
          el('button', { class: 'btn btn-primary mt-16',
            onclick: () => navigate('/music') }, 'BACK TO LOBBY')));
      return;
    }
    connectWs();
    showUnlock();
  }

  function showUnlock() {
    if (audioUnlocked || unlockOverlay) return;
    unlockOverlay = el('div', { class: 'mr-unlock-overlay' },
      el('div', { class: 'mr-unlock-card' },
        el('div', { class: 'mr-unlock-icon' }, '🎧'),
        el('div', { class: 'mr-unlock-title', text: 'Enable Sound' }),
        el('div', { class: 'mr-unlock-sub', text: 'Tap to join the listening party' }),
        el('button', {
          class: 'btn btn-primary',
          onclick: async () => {
            haptic('medium');
            const ok = await unlockAudio();
            audioUnlocked = true;
            unlockOverlay.remove();
            unlockOverlay = null;
            if (lastState && lastState.current) playSong(lastState.current);
          },
        }, '🔊 JOIN LISTENING')));
    document.body.append(unlockOverlay);
  }

  /* ---- state application ---- */
  function applyState(room) {
    lastState = room;
    syncServerTime(room.server_time);
    codeVal.textContent = room.code || '—';
    const online = (room.members || []).length;
    const onlineNum = header.querySelector('.mr-online-num');
    if (onlineNum) onlineNum.textContent = String(online);

    renderQueue(room.queue || []);
    renderChat(room.chat || []);

    const cur = room.current;
    if (cur && audioUnlocked) {
      if (!isPlaying() || currentSongId !== cur.video_id) {
        playSong(cur);
      }
      updatePlayerInfo(cur);
    } else if (!cur) {
      pTitle.textContent = 'Nothing playing';
      pTime.textContent = '0:00';
      pDur.textContent = '0:00';
      pBar.firstElementChild.style.width = '0%';
    }

    if (cur) currentSongId = cur.video_id;

    const next = (room.queue || [])[0];
    if (next) preloadNext(next.video_id);
  }

  let currentSongId = null;
  let lastChatLen = 0;
  const seenMsgs = new Set();

  function updatePlayerInfo(cur) {
    pTitle.textContent = cur.title || 'Unknown';
    pDur.textContent = formatTime(cur.duration || 0);
  }

  function formatTime(s) {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2, '0')}`;
  }

  /* progress loop */
  let progressIv = setInterval(() => {
    if (!lastState || !lastState.current || !isPlaying()) return;
    const cur = lastState.current;
    const target = new Date(cur.started_at).getTime();
    const elapsed = (Date.now() - target) / 1000;
    const pct = Math.min(100, (elapsed / cur.duration) * 100);
    pBar.firstElementChild.style.width = `${pct}%`;
    pTime.textContent = formatTime(elapsed);
  }, 1000);
  onCleanup(() => clearInterval(progressIv));

  /* ---- queue render ---- */
  function renderQueue(q) {
    queueEl.innerHTML = '';
    if (!q.length) {
      queueEl.append(el('span', { class: 'mr-queue-empty', text: 'Empty — /play to add' }));
      return;
    }
    q.slice(0, 8).forEach((s, i) => {
      queueEl.append(el('div', { class: 'mr-queue-item' },
        el('span', { class: 'mr-qi-num', text: String(i + 1) }),
        el('span', { class: 'mr-qi-title', text: s.title || 'Unknown' }),
        el('span', { class: 'mr-qi-dur', text: formatTime(s.duration || 0) })));
    });
    if (q.length > 8) {
      queueEl.append(el('span', { class: 'mr-queue-more',
        text: `+${q.length - 8} more` }));
    }
  }

  /* ---- chat render ---- */
  function renderChat(messages) {
    const isNew = messages.length > lastChatLen;
    const nearBtm = chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 100;

    chatList.innerHTML = '';
    for (const m of (messages || []).slice(-50)) {
      chatList.append(renderMsg(m));
    }
    lastChatLen = messages.length;

    if (isNew || nearBtm) {
      chatList.scrollTop = chatList.scrollHeight;
    }
  }

  function renderMsg(m) {
    const mine = m.uid === myId;
    if (m.lumine) {
      return renderLumine(m);
    }
    return el('div', { class: `mr-msg ${mine ? 'mine' : ''}` },
      el('span', { class: 'mr-msg-name', text: m.name || '?' }),
      el('span', { class: 'mr-msg-text', text: m.text || '' }),
      el('span', { class: 'mr-msg-time', text: fmtTime(m.ts) }));
  }

  function renderLumine(m) {
    const cls = `mr-lumine mr-l-${m.type || 'system'}`;
    const text = (m.text || '').split('\n').map(line =>
      el('div', { class: 'mr-lumine-line', text: line }));
    return el('div', { class: cls },
      el('span', { class: 'mr-lumine-badge' }, '🎵 Lumine'),
      ...text);
  }

  /* ---- WS ---- */
  function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let auth;
    if (isTelegram()) auth = 'token=' + encodeURIComponent(initData());
    else {
      const dev = new URLSearchParams(location.search).get('dev_id');
      auth = 'dev_id=' + encodeURIComponent(dev || '');
    }
    return `${proto}://${location.host}/api/v1/music/ws?room=${roomId}&${auth}`;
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
        toast(data.detail || 'Connection error', 'error');
        return;
      }
      if (data.t === 'state') {
        applyState(data);
      } else if (data.t === 'chat') {
        if (data.msg) {
          lastChatLen++;
          chatList.append(renderMsg(data.msg));
          chatList.scrollTop = chatList.scrollHeight;
        }
      }
    };
    ws.onclose = () => {
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
      if (viewGen > 0 && lastState) {
        startPolling();
        scheduleReconnect();
      }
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

  /* ---- actions ---- */
  async function sendChat() {
    const text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = '';
    haptic('light');
    try {
      await api.post(`/music/rooms/${roomId}/chat`, { text });
    } catch (e) {
      toast(e.message, 'error');
      chatInput.value = text;
    }
  }

  async function sendCommand(cmd) {
    haptic('medium');
    try {
      await api.post(`/music/rooms/${roomId}/chat`, { text: cmd });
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
            onclick: async () => {
              ov.remove();
              try { await api.post(`/music/rooms/${roomId}/leave`); } catch (_) {}
              teardown();
              navigate('/lounge');
            },
          }, 'LEAVE'),
          el('button', {
            class: 'btn btn-ghost',
            onclick: () => ov.remove(),
          }, 'CANCEL'))));
    document.body.append(ov);
  }

  function teardown() {
    viewGen++;
    if (ws) { try { ws.close(); } catch (_) {} ws = null; }
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    stopPolling();
    stopAudio();
    if (unlockOverlay) { unlockOverlay.remove(); unlockOverlay = null; }
    headerEl = null;
  }

  onCleanup(teardown);

  /* ---- events ---- */
  sendBtn.addEventListener('click', sendChat);
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); sendChat(); }
  });

  /* ---- init ---- */
  await loadInitial();
}
