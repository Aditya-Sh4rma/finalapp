import { api } from '../js/api.js?v=20261126ad';
import { store } from '../js/store.js?v=20261126ad';
import { el, icon, fmt, toast } from '../js/ui.js?v=20261126ad';
import { navigate, onCleanup } from '../js/router.js?v=20261126ad';
import { haptic, isTelegram, initData } from '../js/tg.js?v=20261126ad';
import { createChatPanel } from './chat.js?v=20261126ad';
import * as cine from './transitions.js?v=20261126ad';
import { playTap, playVoteCast, playTickUrgent,
         setAmbience, stopAmbience, toggleMute, isMuted } from './sounds.js?v=20261126ad';

let viewGen = 0;
let ws = null;
let wsAlive = false;
let pingTimer = null;
let reconnectTimer = null;
let pollTimer = null;
let room = null;
let roomId = null;
let myId = null;
let joined = false;

let rootEl = null;
let screenEl = null;
let headerEl = null;
let timerEl = null;
let timerInterval = null;
let chatPanel = null;
let chatBtn = null;

let lastPhase = null;
let roleShown = false;
let votePopupOpen = false;
let exitPopupOpen = false;
let tickPlayedAt = -1;

export async function render(container, params) {
  viewGen++;
  const gen = viewGen;
  container.classList.add('mf-page');

  const topbar = document.getElementById('topbar');
  const tabbar = document.getElementById('tabbar');
  if (topbar) topbar.style.display = 'none';
  if (tabbar) tabbar.style.display = 'none';

  roomId = params.id;
  myId = store.me?.id ?? null;

  rootEl = el('div', { class: 'mf-root' });
  container.append(rootEl);
  onCleanup(teardown);

  try {
    const r = await api.get(`/mafia/rooms/${roomId}`);
    if (viewGen !== gen) return;
    room = r.room;
    joined = true;
  } catch (e) {
    if (viewGen !== gen) return;
    rootEl.append(
      el('div', { class: 'mf-header' }, mkBack()),
      el('div', { class: 'mf-centered' },
        el('p', { class: 'muted', text: e.message }),
        el('button', { class: 'btn btn-primary mt-16', onclick: () => navigate('/mafia') }, 'BACK TO LOBBY'),
      ),
    );
    return;
  }

  buildScreen();
  renderPhase();
  connectWs();
}

function mkBack() {
  return el('button', { class: 'mf-hdr-btn', 'aria-label': 'Back', onclick: exitToLobby }, icon('back'));
}

function mkMute() {
  const b = el('button', { class: 'mf-hdr-btn mf-mute-btn', 'aria-label': 'Toggle sound', onclick: () => {
    toggleMute();
    b.innerHTML = '';
    b.append(icon(isMuted() ? 'volumeOff' : 'volumeOn'));
    haptic('light');
  } });
  b.append(icon(isMuted() ? 'volumeOff' : 'volumeOn'));
  return b;
}

function teardown() {
  viewGen++;
  if (ws) { try { ws.close(); } catch (_) {} ws = null; }
  if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  stopPolling();
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
  stopAmbience();
  restoreBars();
  rootEl = null;
  screenEl = null;
  headerEl = null;
  timerEl = null;
  chatPanel = null;
  chatBtn = null;
  room = null;
  joined = false;
  lastPhase = null;
  roleShown = false;
  votePopupOpen = false;
  exitPopupOpen = false;
}

function restoreBars() {
  requestAnimationFrame(() => {
    const topbar = document.getElementById('topbar');
    const tabbar = document.getElementById('tabbar');
    if (topbar) topbar.style.display = '';
    if (tabbar) tabbar.style.display = '';
  });
}

async function exitToLobby() {
  if (room && room.phase !== 'finished' && joined) {
    showExitDialog(room.host_id === myId);
    return;
  }
  teardown();
  navigate('/mafia');
}

function showExitDialog(isHost) {
  if (exitPopupOpen) return;
  exitPopupOpen = true;
  haptic('light');

  const ov = el('div', { class: 'mf-confirm' },
    el('div', { class: 'mf-confirm-card' },
      el('div', { class: 'mf-confirm-title', text: isHost ? '🚪 Leave Game?' : '🚪 Leave Game?' }),
      el('p', { class: 'muted mf-small', text: isHost
        ? 'END the game for everyone (rewards settle) or just leave yourself.'
        : 'Leaving mid-game kills your character. The game continues.' }),
      el('div', { class: 'mf-confirm-row' },
        isHost
          ? el('button', {
              class: 'btn btn-danger grow',
              onclick: () => {
                ov.remove(); exitPopupOpen = false;
                api.post(`/mafia/rooms/${roomId}/kill`)
                  .then(() => { store.refreshMe(); teardown(); navigate('/mafia'); })
                  .catch(e => toast(e.message, 'error'));
              },
            }, 'END GAME')
          : null,
        el('button', {
          class: 'btn btn-ghost grow',
          onclick: async () => {
            ov.remove(); exitPopupOpen = false;
            try { await api.post(`/mafia/rooms/${roomId}/leave`); } catch (_) {}
            store.refreshMe();
            teardown();
            navigate('/mafia');
          },
        }, 'LEAVE'),
        el('button', {
          class: 'btn btn-ghost grow',
          onclick: () => { ov.remove(); exitPopupOpen = false; },
        }, 'CANCEL'),
      ),
    ),
  );
  document.body.append(ov);
}

/* ---------------- WS ---------------- */

function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let auth;
  if (isTelegram()) auth = 'token=' + encodeURIComponent(initData());
  else {
    const dev = new URLSearchParams(location.search).get('dev_id');
    auth = 'dev_id=' + encodeURIComponent(dev || '');
  }
  return `${proto}://${location.host}/api/v1/mafia/ws?room=${roomId}&${auth}`;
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
    wsAlive = true;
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
    handleMsg(data);
  };
  ws.onclose = () => {
    wsAlive = false;
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (viewGen > 0 && room && room.phase !== 'finished') {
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
    if (room && room.phase !== 'finished') connectWs();
  }, 5000);
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    if (!roomId || (room && room.phase === 'finished')) return;
    try {
      const r = await api.get(`/mafia/rooms/${roomId}`);
      room = r.room;
      onState();
    } catch (_) {}
  }, 2500);
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

function handleMsg(data) {
  if (data.t === 'error') {
    toast(data.detail || 'Connection error', 'error');
    return;
  }
  if (data.t === 'state') {
    room = { ...room, ...data };
    onState();
  } else if (data.t === 'chat') {
    if (chatPanel && data.channel && data.msg) {
      room.chat = { ...(room.chat || {}),
        [data.channel]: [...((room.chat || {})[data.channel] || []), data.msg] };
      chatPanel.update(room.chat, myId, chatAvailability());
      updateChatBadge();
    }
  }
}

/* ---------------- STATE ---------------- */

function onState() {
  const phase = room.phase;
  if (!phase) return;

  if (!roleShown && phase !== 'lobby' && room.you?.role && room.you.alive !== undefined) {
    roleShown = true;
    queueCinematic(async () => {
      await cine.roleReveal(room.you.role_info, isMafiaTeam());
      renderPhase();
    });
    return;
  }

  const deaths = (room.pending_deaths || []).length;
  if (phase !== lastPhase) {
    handlePhaseChange(phase, lastPhase, deaths);
    lastPhase = phase;
    renderPhase();
  } else {
    renderPhaseSoft();
  }
}

function isMafiaTeam() {
  const r = room.you?.role;
  return r === 'mafia' || r === 'don';
}

function chatAvailability() {
  const alive = room.you?.alive !== false;
  const mafia = isMafiaTeam();
  const phase = room.phase;
  return {
    day: true,
    dayOpen: phase === 'day_discuss' || phase === 'day_vote' || phase === 'resolution',
    mafia: mafia,
    ghost: !alive,
  };
}

let cineBusy = false;
async function queueCinematic(fn) {
  if (cineBusy) { setTimeout(() => queueCinematic(fn), 800); return; }
  cineBusy = true;
  try { await fn(); } catch (_) {}
  cineBusy = false;
}

async function handlePhaseChange(newPhase, prev, deaths) {
  const day = room.day_number || 1;

  if (newPhase === 'night') {
    setAmbience('night');
    await queueCinematic(() => cine.nightFall(day));
  } else if (newPhase === 'day_discuss') {
    setAmbience('day');
    await queueCinematic(() => cine.dayBreak(day));
    if (!deaths) {
      await queueCinematic(() => cine.peacefulNight());
    } else {
      for (const pid of room.pending_deaths || []) {
        const p = (room.players || []).find(x => x.id === pid);
        if (p) {
          const method = Math.random() < 0.5 ? 'knife' : 'gun';
          await queueCinematic(() => cine.killReveal(p.name, method));
        }
      }
    }
  } else if (newPhase === 'resolution') {
    const vr = room.vote_result;
    if (vr && vr.eliminated_id != null) {
      const p = (room.players || []).find(x => x.id === vr.eliminated_id);
      if (p) {
        const votes = Object.values(vr.counts || {}).length
          ? (vr.counts[String(vr.eliminated_id)] || 0) : 0;
        await queueCinematic(() => cine.lynchReveal(p.name, votes));
      }
    }
  } else if (newPhase === 'finished') {
    stopAmbience();
    const youWon = room.rewards?.winners?.includes(myId);
    const reward = youWon ? room.rewards?.amount : null;
    await queueCinematic(() => cine.winScreen(room.winner, youWon, reward));
    store.refreshMe();
    renderPhase();
  }
}

/* ---------------- SCREEN BUILD ---------------- */

function buildScreen() {
  rootEl.innerHTML = '';
  headerEl = el('div', { class: 'mf-header' });
  timerEl = el('span', { class: 'mf-timer', text: '' });
  screenEl = el('div', { class: 'mf-screen' });

  chatPanel = createChatPanel({
    onSend: (text, channel) => {
      api.post(`/mafia/rooms/${roomId}/chat`, { text, channel })
        .catch(e => toast(e.message, 'error'));
    },
    getChannels: chatAvailability,
  });

  chatBtn = el('button', { class: 'mf-chat-btn', onclick: () => {
    playTap();
    chatPanel.setOpen(!chatPanel.open);
    updateChatBadge();
  } }, icon('chat'));

  rootEl.append(headerEl, screenEl, chatPanel.el);
}

function updateChatBadge() {
  if (!chatBtn) return;
  chatBtn.innerHTML = '';
  chatBtn.append(icon('chat'));
  const n = chatPanel.unreadTotal;
  if (n > 0 && !chatPanel.open) {
    chatBtn.append(el('span', { class: 'mf-chat-badge-dot',
      text: n > 9 ? '9+' : String(n) }));
  }
}

/* ---------------- PHASE RENDERS ---------------- */

function renderPhase() {
  if (!screenEl || !room) return;
  renderHeader();
  startTimer();
  const phase = room.phase;
  screenEl.innerHTML = '';

  if (phase === 'lobby') renderLobby();
  else if (phase === 'night') renderNight();
  else if (phase === 'day_discuss') renderDayDiscuss();
  else if (phase === 'day_vote') renderDayVote();
  else if (phase === 'resolution') renderResolution();
  else if (phase === 'finished') renderFinished();

  updateChatBadge();
  if (chatPanel) chatPanel.update(room.chat || {}, myId, chatAvailability());
}

function renderPhaseSoft() {
  tickTimer();
  if (room.phase === 'day_vote') updateVoteBadges();
  if (room.phase === 'night') updateNightPending();
  if (chatPanel) chatPanel.update(room.chat || {}, myId, chatAvailability());
  updateChatBadge();
}

function renderHeader() {
  const phase = room.phase;
  const icons = { night: '🌙', day_discuss: '☀️', day_vote: '🗳', resolution: '⚖️',
                  lobby: '🏠', finished: '🏁' };
  const names = { night: 'NIGHT', day_discuss: 'DISCUSSION', day_vote: 'VOTING',
                  resolution: 'RESULT', lobby: 'LOBBY', finished: 'GAME OVER' };

  headerEl.innerHTML = '';
  headerEl.append(
    mkBack(),
    el('div', { class: 'mf-hdr-mid' },
      el('span', { class: 'mf-hdr-phase' },
        `${icons[phase] || ''} ${names[phase] || ''}`),
      phase !== 'lobby' && phase !== 'finished'
        ? el('span', { class: 'mf-hdr-day', text: `DAY ${room.day_number || 1}` })
        : null,
    ),
    timerEl,
    mkMute(),
  );
}

function startTimer() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
  tickPlayedAt = -1;
  if (!room.phase_ends_at) {
    timerEl.textContent = '';
    return;
  }
  tickTimer();
  timerInterval = setInterval(tickTimer, 1000);
}

function tickTimer() {
  if (!timerEl || !room?.phase_ends_at) return;
  const left = Math.max(0, Math.floor((new Date(room.phase_ends_at) - Date.now()) / 1000));
  const m = Math.floor(left / 60);
  const s = left % 60;
  timerEl.textContent = `${m}:${String(s).padStart(2, '0')}`;
  timerEl.classList.toggle('mf-timer-urgent', left <= 10 && left > 0);
  if (left <= 10 && left > 0 && left !== tickPlayedAt) {
    tickPlayedAt = left;
    playTickUrgent();
  }
  if (left === 0 && timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

/* ---------------- LOBBY ---------------- */

function renderLobby() {
  const players = room.players || [];
  const isHost = room.host_id === myId;
  const canStart = players.length >= room.min_players;

  const codeBox = el('div', { class: 'mf-lobby-code' },
    el('span', { class: 'mf-lobby-code-label', text: 'ROOM CODE' }),
    el('span', { class: 'mf-lobby-code-val', text: room.code || '—' }),
    el('button', {
      class: 'mf-lobby-copy',
      onclick: () => {
        playTap();
        try { navigator.clipboard.writeText(room.code || ''); toast('Code copied!'); }
        catch (_) { toast('Copy failed', 'error'); }
      },
    }, icon('list'), 'COPY'),
  );

  const grid = playerGrid(players, { showDead: false, onTap: null });

  const startBtn = el('button', {
    class: 'btn btn-primary mf-lobby-start',
    onclick: async () => {
      if (!canStart) { toast(`Need ${room.min_players} players`, 'error'); return; }
      playTap();
      try {
        await api.post(`/mafia/rooms/${roomId}/start`);
      } catch (e) { toast(e.message, 'error'); }
    },
  }, icon('zap'), isHost ? 'START GAME' : `WAITING FOR HOST (${players.length}/${room.min_players}+)`);

  if (!isHost) startBtn.setAttribute('disabled', '');

  screenEl.append(
    codeBox,
    el('div', { class: 'mf-lobby-count' },
      `${players.length} / ${room.max_players} players • min ${room.min_players} to start`),
    grid,
    startBtn,
  );

  if (isHost) {
    screenEl.append(el('button', {
      class: 'btn btn-ghost mf-close-room-btn',
      onclick: () => showCloseDialog(),
    }, '🗑 CLOSE ROOM'));
  }
}

function showCloseDialog() {
  if (exitPopupOpen) return;
  exitPopupOpen = true;
  haptic('light');

  const ov = el('div', { class: 'mf-confirm' },
    el('div', { class: 'mf-confirm-card' },
      el('div', { class: 'mf-confirm-title', text: '🗑 Close Room?' }),
      el('p', { class: 'muted mf-small', text: 'All players will be removed. Entry fees refunded (lobby only).' }),
      el('div', { class: 'mf-confirm-row' },
        el('button', {
          class: 'btn btn-danger grow',
          onclick: () => {
            ov.remove(); exitPopupOpen = false;
            api.post(`/mafia/rooms/${roomId}/kill`)
              .then(() => { store.refreshMe(); teardown(); navigate('/mafia'); })
              .catch(e => toast(e.message, 'error'));
          },
        }, 'CLOSE'),
        el('button', {
          class: 'btn btn-ghost grow',
          onclick: () => { ov.remove(); exitPopupOpen = false; },
        }, 'CANCEL'),
      ),
    ),
  );
  document.body.append(ov);
}

/* ---------------- PLAYER GRID ---------------- */

function playerGrid(players, { showDead = true, onTap = null, voteMap = null }) {
  const wrap = el('div', { class: 'mf-grid' });
  for (const p of players) {
    const cell = el('div', {
      class: 'mf-cell' + (p.alive ? '' : ' dead') + (p.connected ? '' : ' dc'),
      'data-pid': String(p.id),
    });
    const avatar = el('div', { class: 'mf-avatar' },
      el('span', { class: 'mf-avatar-txt', text: (p.name || '?').trim()[0]?.toUpperCase() || '?' }));
    if (!p.alive) avatar.append(el('span', { class: 'mf-dead-mark', text: '💀' }));

    const name = el('span', { class: 'mf-cell-name', text: p.name || 'Player' });
    cell.append(avatar, name);

    if (p.role && !p.alive) {
      cell.append(el('span', { class: 'mf-cell-role',
        text: `${(ROLE_EMOJI[p.role] || '')} ${(ROLE_SHORT[p.role] || '')}`.trim() }));
    }
    if (p.host) cell.append(el('span', { class: 'mf-cell-crown', text: '👑' }));
    if (p.id === myId) cell.classList.add('me');

    const partnerIds = (room.mafia_partners || []).map(x => x.id);
    if (partnerIds.includes(p.id) && isMafiaTeam() && p.alive) {
      cell.append(el('span', { class: 'mf-cell-mafia-dot', title: 'Mafia partner' }));
    }

    if (voteMap) {
      const v = voteMap[p.id] || 0;
      if (v > 0) cell.append(el('span', { class: 'mf-vote-badge', text: `🗳 ${v}` }));
      const myVote = voteMap.myVote;
      if (myVote === p.id) cell.classList.add('my-vote');
    }

    if (onTap && p.alive) {
      cell.classList.add('tap-able');
      cell.addEventListener('pointerdown', () => { onTap(p); });
    }
    wrap.append(cell);
  }
  return wrap;
}

const ROLE_EMOJI = { mafia: '🔪', don: '👑', detective: '🕵️', doctor: '🧑‍⚕️', civilian: '👥' };
const ROLE_SHORT = { mafia: 'MAFIA', don: 'DON', detective: 'DET', doctor: 'DOC', civilian: 'CIV' };

/* ---------------- NIGHT ---------------- */

function renderNight() {
  const you = room.you || {};
  const n = room.night || {};
  const waiting = el('div', { class: 'mf-night-wait',
    text: n.acted ? '' : `${n.pending_count || 0} player(s) still choosing...` });

  const box = el('div', { class: 'mf-card mf-night-card' });

  if (!you.alive) {
    box.append(el('div', { class: 'mf-night-dead', text: 'You are dead. 👻 Ghost chat is open.' }));
    screenEl.append(box);
    return;
  }

  if (!n.action) {
    box.append(
      el('div', { class: 'mf-card-title', text: '🌙 The town sleeps...' }),
      el('p', { class: 'muted mf-small', text: 'Wait for the dawn. Mafia walks in the shadows.' }),
    );
    screenEl.append(box, waiting);
    return;
  }

  if (n.acted) {
    box.append(
      el('div', { class: 'mf-card-title', text: '🌙 Your choice is made' }),
      el('p', { class: 'muted mf-small', text: 'Waiting for others...' }),
      el('div', { class: 'mf-dots' },
        el('i'), el('i'), el('i')),
    );
    screenEl.append(box);
    return;
  }

  const labels = { kill: '🔪 Choose a victim', check: '🕵️ Investigate a player', save: '🧑‍⚕️ Protect a player' };
  box.append(el('div', { class: 'mf-card-title', text: labels[n.action] || 'Night action' }));

  const donHint = you.role === 'don' && !room.you.don_power_used
    ? el('div', { class: 'mf-don-hint', text: '👑 Don Power: hold a player card to FORCE your kill target (once per game)' })
    : null;

  const grid = playerGrid(room.players || [], {
    onTap: (p) => {
      playTap();
      api.post(`/mafia/rooms/${roomId}/night-action`, { target_id: p.id })
        .then(() => haptic('medium'))
        .catch(e => toast(e.message, 'error'));
    },
  });

  if (donHint) {
    let holdTimer = null;
    grid.querySelectorAll('.mf-cell').forEach(cell => {
      const pid = parseInt(cell.dataset.pid, 10);
      cell.addEventListener('pointerdown', () => {
        holdTimer = setTimeout(() => {
          holdTimer = null;
          if (!n.targets?.includes(pid)) return;
          haptic('heavy');
          api.post(`/mafia/rooms/${roomId}/night-action`, { target_id: pid, force: true })
            .then(() => toast('👑 Don power used! Your target is forced.'))
            .catch(e => toast(e.message, 'error'));
        }, 700);
      });
      cell.addEventListener('pointerup', () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } });
      cell.addEventListener('pointerleave', () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } });
    });
  }

  const targets = new Set(n.targets || []);
  grid.querySelectorAll('.mf-cell').forEach(cell => {
    const pid = parseInt(cell.dataset.pid, 10);
    if (!targets.has(pid)) cell.classList.add('not-target');
  });

  screenEl.append(box, donHint, grid);
}

function updateNightPending() {
  const elx = screenEl?.querySelector('.mf-night-wait');
  const n = room.night || {};
  if (elx && !n.acted) elx.textContent = `${n.pending_count || 0} player(s) still choosing...`;
}

/* ---------------- DAY ---------------- */

function renderDayDiscuss() {
  const deaths = room.pending_deaths || [];
  const banner = deaths.length
    ? el('div', { class: 'mf-death-banner' },
        ...deaths.map(pid => {
          const p = (room.players || []).find(x => x.id === pid);
          return p ? el('span', { class: 'mf-death-name', text: `💀 ${p.name}` }) : null;
        }),
        el('span', { class: 'mf-death-note', text: 'killed last night' }))
    : el('div', { class: 'mf-death-banner peaceful' }, '🕊️ Everyone survived the night');

  const alive = (room.players || []).filter(p => p.alive);
  const info = el('div', { class: 'mf-card mf-day-card' },
    el('div', { class: 'mf-card-title', text: '💬 DISCUSSION' }),
    el('p', { class: 'muted mf-small', text: 'Discuss suspicions. Voting opens soon.' }),
    el('div', { class: 'mf-day-meta' },
      el('span', { text: `👥 ${room.alive_count || alive.length} alive` }),
      isMafiaTeam() ? el('span', { class: 'mf-mafia-count', text: `🔪 ${(room.mafia_partners || []).length + 1} mafia` }) : null,
    ),
  );

  const chatCta = el('button', { class: 'mf-chat-cta', onclick: () => {
    playTap();
    chatPanel.setOpen(true);
  } }, icon('chat'), 'OPEN CHAT');

  screenEl.append(banner, info, chatCta);
}

/* ---------------- VOTE ---------------- */

function voteMapFromRoom() {
  const votes = room.votes || {};
  const map = {};
  for (const [voter, target] of Object.entries(votes)) {
    if (target === 'skip') continue;
    map[target] = (map[target] || 0) + 1;
  }
  const myVote = votes[String(myId)];
  if (myVote && myVote !== 'skip') map.myVote = parseInt(myVote, 10);
  return map;
}

function renderDayVote() {
  const votes = room.votes || {};
  const aliveCount = room.alive_count || 0;
  const you = room.you || {};
  const voted = votes[String(myId)] !== undefined;
  const votedCount = Object.keys(votes).length;

  const bar = el('div', { class: 'mf-vote-bar' },
    el('span', { class: 'mf-vote-bar-label', text: '🗳 VOTE' }),
    el('span', { class: 'mf-vote-bar-count',
      text: `${votedCount}/${aliveCount} voted` }),
    you.alive && voted
      ? el('button', { class: 'mf-vote-skip', onclick: () => castVote('skip') }, 'SKIP VOTE')
      : null,
  );

  const grid = playerGrid(room.players || [], {
    voteMap: voteMapFromRoom(),
    onTap: you.alive && !voted ? (p) => showVoteConfirm(p) : null,
  });

  if (!you.alive) {
    screenEl.append(
      el('div', { class: 'mf-card' },
        el('div', { class: 'mf-card-title', text: '👻 Dead — watching the vote' })),
      bar, grid,
    );
    return;
  }

  if (voted) {
    const myTarget = votes[String(myId)];
    const targetName = myTarget === 'skip' ? 'SKIP'
      : (room.players || []).find(x => x.id === parseInt(myTarget, 10))?.name || 'Unknown';
    screenEl.append(
      bar,
      el('div', { class: 'mf-card' },
        el('div', { class: 'mf-card-title', text: '✅ Vote cast' }),
        el('p', { class: 'muted mf-small', text: `You voted: ${targetName}` }),
        el('button', { class: 'btn btn-ghost mf-btn-block', onclick: () => castVote('skip') }, 'CHANGE TO SKIP'),
      ),
      grid,
    );
    return;
  }

  screenEl.append(
    bar,
    el('div', { class: 'mf-card' },
      el('div', { class: 'mf-card-title', text: '🗳 Tap a player to eliminate' }),
      el('p', { class: 'muted mf-small', text: 'Majority required. Tie = no elimination.' }),
    ),
    grid,
  );
}

function updateVoteBadges() {
  const grid = screenEl?.querySelector('.mf-grid');
  if (!grid) return;
  const map = voteMapFromRoom();
  grid.querySelectorAll('.mf-cell').forEach(cell => {
    const pid = parseInt(cell.dataset.pid, 10);
    const badge = cell.querySelector('.mf-vote-badge');
    const v = map[pid] || 0;
    if (v > 0) {
      if (badge) badge.textContent = `🗳 ${v}`;
      else cell.append(el('span', { class: 'mf-vote-badge', text: `🗳 ${v}` }));
    } else if (badge) badge.remove();
    cell.classList.toggle('my-vote', map.myVote === pid);
  });
  const cnt = screenEl?.querySelector('.mf-vote-bar-count');
  if (cnt) cnt.textContent = `${Object.keys(room.votes || {}).length}/${room.alive_count || 0} voted`;
}

function showVoteConfirm(p) {
  if (votePopupOpen) return;
  votePopupOpen = true;
  haptic('medium');
  const ov = el('div', { class: 'mf-confirm' },
    el('div', { class: 'mf-confirm-card' },
      el('div', { class: 'mf-confirm-title', text: `Eliminate ${p.name}?` }),
      el('p', { class: 'muted mf-small', text: 'Majority needed. You can change to skip later.' }),
      el('div', { class: 'mf-confirm-row' },
        el('button', { class: 'btn btn-danger grow', onclick: () => { ov.remove(); votePopupOpen = false; castVote(p.id); } }, 'VOTE'),
        el('button', { class: 'btn btn-ghost grow', onclick: () => { ov.remove(); votePopupOpen = false; } }, 'CANCEL'),
      ),
    ),
  );
  document.body.append(ov);
}

async function castVote(target) {
  playVoteCast();
  try {
    await api.post(`/mafia/rooms/${roomId}/vote`, { target_id: target });
    haptic('light');
  } catch (e) {
    toast(e.message, 'error');
  }
}

/* ---------------- RESOLUTION ---------------- */

function renderResolution() {
  const vr = room.vote_result;
  const box = el('div', { class: 'mf-card mf-res-card' });
  if (vr && vr.eliminated_id != null) {
    const p = (room.players || []).find(x => x.id === vr.eliminated_id);
    box.append(
      el('div', { class: 'mf-card-title', text: `⚖️ ${p?.name || 'Someone'} was eliminated` }),
      el('div', { class: 'mf-res-tally' },
        ...Object.entries(vr.counts || {}).map(([pid, c]) => {
          const pp = (room.players || []).find(x => x.id === parseInt(pid, 10));
          return el('div', { class: 'mf-res-row' },
            el('span', { text: pp?.name || '?' }),
            el('b', { text: String(c) }));
        }),
        vr.skip ? el('div', { class: 'mf-res-row skip' },
          el('span', { text: 'Skipped' }), el('b', { text: String(vr.skip) })) : null,
      ),
    );
  } else {
    box.append(
      el('div', { class: 'mf-card-title', text: '⚖️ No one was eliminated' }),
      el('p', { class: 'muted mf-small', text: 'No majority reached. The night comes...' }),
    );
  }
  screenEl.append(box, playerGrid(room.players || [], { showDead: true }));
}

/* ---------------- FINISHED ---------------- */

function renderFinished() {
  const won = room.rewards?.winners?.includes(myId);
  const winner = room.winner === 'mafia' ? 'MAFIA' : 'TOWN';

  const card = el('div', { class: `mf-card mf-final-card${won ? ' won' : ''}` },
    el('div', { class: 'mf-final-title', text: `${winner} WINS` }),
    won
      ? el('div', { class: 'mf-final-reward' },
          el('span', { class: 'mf-coin' }),
          el('span', { text: `+${fmt(room.rewards?.amount || 0)}` }))
      : el('div', { class: 'muted mf-small', text: 'Your team lost.' }),
    el('div', { class: 'mf-final-roles' },
      ...(room.players || []).map(p =>
        el('div', { class: `mf-final-row${p.role && ['mafia', 'don'].includes(p.role) ? ' bad' : ''}` },
          el('span', { text: `${ROLE_EMOJI[p.role] || ''} ${p.name}` }),
          el('b', { text: ROLE_SHORT[p.role] || p.role || '' }),
        ))),
    el('div', { class: 'mf-final-btns' },
      el('button', { class: 'btn btn-primary mf-btn-block', onclick: () => navigate('/mafia') }, 'BACK TO LOBBY'),
    ),
  );
  screenEl.append(card);
}
