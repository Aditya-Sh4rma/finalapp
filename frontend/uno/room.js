import { api } from '../js/api.js';
import { store } from '../js/store.js';
import { el, icon, toast, openSheet, confirmDialog } from '../js/ui.js';
import { navigate, onCleanup } from '../js/router.js';
import { haptic, isTelegram, initData } from '../js/tg.js';
import { cardEl, backEl, RING_HEX } from './cards.js';

const prefersMotion = !window.matchMedia ||
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * UNO room view.
 *
 * State model (strictly separated):
 *   view.latest  – authoritative snapshot from the backend (room+game state)
 *   view.result  – RESULT STATE: null during lobby/playing; only populated
 *                  from a backend snapshot whose status === 'finished'.
 *   view.ui      – transient UI bookkeeping (chat badge, hand diff keys…)
 *
 * Every field exists before applyState()/WS handlers can run, so this class
 * of temporal-dead-zone / init-order bugs is structurally impossible.
 */
export async function render(container, params) {
  const view = {
    rid: params.id,
    latest: null,
    result: null,            // null until backend reports finished
    shownResultKey: null,    // idempotency: one result screen per game end
    lastTopKey: null,
    fxSeq: 0,
    handSig: '', handMounted: false, prevLen: 0,
    chat: { open: false, unread: 0, logEl: null, lastLen: -1 },
    ws: null, wsAlive: false,
    pollTimer: null, retryTimer: null, pingTimer: null,
    stopped: false,
  };

  /* ---------------- initial fetch (backend authoritative) --------------- */
  container.append(el('div', { class: 'skeleton', style: 'height:420px;border-radius:24px' }));
  let first;
  try {
    first = (await api.get(`/uno/rooms/${view.rid}`)).room;
  } catch (e) {
    container.innerHTML = '';
    container.append(goneCard(e.message));
    return;
  }
  await store.refreshMe();
  container.innerHTML = '';
  container.classList.add('uo-board');

  /* ------------------------------ shell -------------------------------- */
  /* players-around-table layout: opponent chips on top, game table in the
     middle, current-user bar + fanned hand at the bottom */
  const oppsRow = el('div', { class: 'uo-opps' });
  const center = el('div', { class: 'uo-center' });
  const table = el('div', { class: 'uo-table' },
    el('div', { class: 'table-glow' }),
    center,
  );
  const youBar = el('div', { class: 'uo-youbar' });
  const effectStrip = el('div', {});
  const handWrap = el('div', { class: 'uo-hand-wrap' });
  const actions = el('div', { class: 'uo-actions' });

  const codeChip = first.code
    ? el('button', { class: 'uo-code-chip', title: 'Copy code', onclick: () => copyCode() },
        el('span', {}, first.code))
    : el('span', { class: 'uo-code-chip', style: 'letter-spacing:1px' }, 'BOT MATCH');

  container.append(
    el('div', { class: 'uo-head' },
      el('button', { class: 'spk-back', 'aria-label': 'Back', onclick: () => doExit() }, icon('back')),
      el('div', { class: 'uo-head-title' },
        el('span', { class: 'spk-kicker', text: first.type === 'bot' ? 'PRACTICE' : 'MULTIPLAYER' }),
        el('span', { class: 'spk-name', text: 'UNO' })),
      codeChip,
      el('button', { class: 'uo-exit', onclick: () => doExit() }, 'EXIT'),
    ),
    oppsRow,
    table,
    effectStrip,
    youBar,
    handWrap,
    actions,
  );

  /* --------------------- state application (single door) --------------- */
  function applyState(state) {
    if (!state || typeof state !== 'object') return;   // malformed frame: ignore

    // RESULT STATE — derived ONLY from an authoritative finished snapshot.
    // Lobby/waiting/playing snapshots always leave it null.
    if (state.status === 'finished') {
      if (!view.result) {
        view.result = extractResult(view.latest, state);
        openResultSheet();
      }
    } else {
      view.result = null;              // new/restarted game resets result state
      view.shownResultKey = null;
    }

    view.latest = state;
    renderBoard(state);
  }

  function extractResult(prev, s) {
    // Backend fields are authoritative; tolerate missing names gracefully.
    return {
      winnerId: s.winner_id ?? null,
      winnerName: s.winner_name ?? null,
      youId: s.you_id ?? null,
      reason: s.end_reason ?? 'win',
      type: s.type ?? 'multi',
      key: `${s.winner_id ?? '?'}:${s.end_reason ?? '?'}`,
    };
  }

  function openResultSheet() {
    const r = view.result;
    if (!r) return;
    const key = r.key;
    if (key === view.shownResultKey) return;   // duplicate end-event: no-op
    view.shownResultKey = key;

    const won = r.reason !== 'abandoned' && r.winnerId !== null && r.winnerId === r.youId;
    haptic(won ? 'success' : 'light');

    let title, sub;
    if (r.reason === 'abandoned') {
      title = 'Match ended';
      sub = 'A player left — the room was closed.';
    } else if (won) {
      title = 'YOU WIN';
      sub = r.type === 'bot' ? 'You defeated the bot!' : 'Well played!';
    } else if (r.winnerName) {
      title = `${r.winnerName} wins`;
      sub = r.type === 'bot' && r.winnerId === -1
        ? 'The bot takes this one. Rematch?' : '';
    } else {
      title = 'Game over';
      sub = '';
    }

    const content = el('div', { class: 'uo-result' },
      el('div', { class: `uo-res-badge ${won ? 'win' : ''}` }, icon('trophy')),
      el('h2', { text: title }),
      sub ? el('p', { text: sub }) : null,
      el('button', {
        class: 'btn btn-primary btn-block mt-16',
        onclick: () => {
          ov.close();
          api.post(`/uno/rooms/${view.rid}/leave`).catch(() => {});
          navigate('/uno');
        },
      }, 'BACK TO LOBBY'),
    );
    const ov = openSheet(content, { closable: false });
  }

  /* --------------------------- realtime -------------------------------- */
  function connectWS() {
    if (view.stopped) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let auth;
    if (isTelegram()) auth = 'token=' + encodeURIComponent(initData());
    else {
      const dev = new URLSearchParams(location.search).get('dev_id');
      auth = 'dev_id=' + encodeURIComponent(dev || '');
    }
    try {
      view.ws = new WebSocket(`${proto}://${location.host}/api/v1/uno/ws?room=${view.rid}&${auth}`);
    } catch (_) {
      startPolling();
      return;
    }
    view.ws.onopen = () => {
      view.wsAlive = true;
      stopPolling();
      view.pingTimer = setInterval(() => {
        try { view.ws.send('ping'); } catch (_) {}
      }, 25000);
    };
    view.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if ((msg.t === 'state') && msg.room_id) applyState(msg);
      } catch (_) {}                     // malformed frame: skip, keep playing
    };
    view.ws.onclose = () => {
      view.wsAlive = false;
      clearInterval(view.pingTimer);
      if (!view.stopped) {
        startPolling();
        view.retryTimer = setTimeout(connectWS, 5000);
      }
    };
    view.ws.onerror = () => { try { view.ws.close(); } catch (_) {} };
  }

  function startPolling() {
    if (view.pollTimer) return;
    view.pollTimer = setInterval(async () => {
      if (view.stopped) return;
      try {
        const res = await api.get(`/uno/rooms/${view.rid}`);
        applyState(res.room);
      } catch (_) {}
    }, 2500);
  }
  function stopPolling() {
    clearInterval(view.pollTimer);
    view.pollTimer = null;
  }

  onCleanup(() => {
    view.stopped = true;
    stopPolling();
    clearInterval(view.pingTimer);
    clearTimeout(view.retryTimer);
    try { view.ws && view.ws.close(); } catch (_) {}
  });

  /* --------------------------- rendering ------------------------------- */
  function renderBoard(state) {
    // unread chat tracking
    if (state.chat) {
      const len = state.chat.length;
      if (view.chat.lastLen >= 0 && len > view.chat.lastLen && !view.chat.open) {
        view.chat.unread += len - view.chat.lastLen;
      }
      view.chat.lastLen = len;
    }

    if (state.status === 'waiting') {
      const me = state.players.find((p) => p.you);
      renderYouBar(state, { waiting: true,
        text: me?.host
          ? (state.players.length >= 2 ? 'Tap START to deal' : 'Waiting for players…')
          : 'Waiting for host…' });
      renderOpponents(state);
      renderCenter(state);
      renderHand(state);
      renderActions(state);
      return;
    }

    // bot-play flight: discard top changed while a bot had the turn
    const topKey = state.top ? `${state.top.c}${state.top.v}` : '';
    const prevTurnBot = view.latest?.players?.[view.latest.turn_idx ?? -1]?.is_bot;
    if (view.latest && topKey !== view.lastTopKey && prevTurnBot) {
      flyCard(
        rectOf('.uo-opp .uo-avatar.bot'),
        rectOf('.uo-discard-wrap'),
        cardEl(state.top, { size: 'sm' }));
    }
    view.lastTopKey = topKey;

    renderYouBar(state, {
      yourTurn: state.turn_is_you,
      mustPlayDrawn: state.must_play_drawn,
      thinking: !state.turn_is_you &&
        !!state.players[state.turn_idx ?? -1]?.is_bot,
      turnName: state.turn_name,
    });
    renderOpponents(state);
    renderCenter(state);

    if (state.last_effect && state.last_effect.seq !== view.fxSeq) {
      view.fxSeq = state.last_effect.seq;
      const fx = state.last_effect;
      const who = state.players.find((p) => p.id === fx.by)?.name || 'Player';
      effectStrip.innerHTML = '';
      effectStrip.append(el('div', { class: 'uo-effect' },
        `${who} plays ${fx.type === 'W4' ? 'Wild Draw Four' : 'Draw Two'} · ${fx.amount} cards`));
      setTimeout(() => { effectStrip.innerHTML = ''; }, 3000);
    }

    renderHand(state);
    renderActions(state);

    if (view.chat.logEl && state.chat && state.chat.length !== view.chat.count) {
      fillLog(view.chat.logEl, state.chat);
    }
  }

  function renderOpponents(state) {
    oppsRow.innerHTML = '';
    const turnId = state.players[state.turn_idx ?? -1]?.id;
    state.players.forEach((p) => {
      if (p.you) return;
      const isTurn = state.status === 'playing' && p.id === turnId;
      const thinking = isTurn && p.is_bot;
      oppsRow.append(el('div',
        { class: `uo-opp${isTurn ? ' turn' : ''}${thinking ? ' thinking' : ''}` },
        el('div', { class: 'uo-avatar' + (p.is_bot ? ' bot' : '') },
          p.is_bot ? botFace() : initialOf(p.name)),
        el('span', { class: 'uo-opp-count' }, String(p.count)),
        el('div', { class: 'uo-meta' },
          el('span', { class: 'uo-opp-name' },
            p.host ? el('span', { class: 'host-mark' }, icon('crown')) : null,
            ` ${p.name}`),
          el('span', { class: 'uo-opp-sub' },
            thinking ? 'Thinking' :
            p.is_bot ? 'BOT' :
            p.connected === false ? 'Away' : 'Player')),
      ));
    });
    if (!oppsRow.children.length) {
      oppsRow.append(el('div', { class: 'uo-opp invite' },
        el('div', { class: 'uo-avatar empty' }, '+'),
        el('div', { class: 'uo-meta' },
          el('span', { class: 'uo-opp-name', text: 'Open seat' }),
          el('span', { class: 'uo-opp-sub', text: 'Share your room code' }))));
    }
  }

  function renderCenter(state) {
    center.innerHTML = '';
    const top = state.top;
    const ring = el('div', { class: 'uo-color-ring', style: `--uc:${RING_HEX[state.current_color] || 'transparent'}` });
    const discard = el('div', { class: 'uo-discard-wrap' },
      el('i', { class: 'ghost g1' }),
      el('i', { class: 'ghost g2' }),
      ring,
      top ? cardEl(top, { size: 'lg', classes: ['pop'] }) : el('div', { class: 'uo-card sz-lg empty-slot' }));
    const deck = el('button', {
      class: 'uo-deckpile',
      title: 'Draw pile',
      'aria-label': 'Draw a card',
      onclick: () => { const a = actions.querySelector('.draw'); a && !a.disabled && a.click(); },
    },
      backEl(),
      dirSvg(state.direction));
    center.append(el('div', { class: 'uo-center-inner' }, deck, discard));
  }

  function initialOf(name) {
    return (name || '?').trim().charAt(0).toUpperCase();
  }

  function botFace() {
    const s = document.createElement('span');
    s.className = 'bot-svg';
    s.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">'
      + '<rect x="4.5" y="8" width="15" height="10.5" rx="3.2"/>'
      + '<path d="M12 8V4.8"/><circle cx="12" cy="3.7" r="1.05" fill="currentColor" stroke="none"/>'
      + '<circle cx="9.3" cy="12.9" r="1.2" fill="currentColor" stroke="none"/>'
      + '<circle cx="14.7" cy="12.9" r="1.2" fill="currentColor" stroke="none"/>'
      + '<path d="M9.6 16h4.8"/></svg>';
    return s;
  }

  function renderYouBar(state, o = {}) {
    youBar.innerHTML = '';
    const me = state.players.find((p) => p.you) || { name: 'You' };
    let statusText = o.text || '';
    let cls = '';
    if (!o.waiting) {
      if (o.yourTurn) {
        cls = ' mine';
        statusText = 'YOUR TURN' + (o.mustPlayDrawn ? ' — play the drawn card or pass' : '');
      } else if (o.thinking) {
        cls = ' think';
        statusText = `${o.turnName || 'Bot'} is thinking…`;
      } else {
        statusText = `${o.turnName || ''}\u2019s turn`;
      }
    }
    youBar.append(
      el('div', { class: 'uo-youbar-inner' },
        el('div', { class: 'uo-avatar you' }, initialOf(me.name)),
        el('div', { class: 'uo-youmeta' },
          el('span', { class: 'uo-youname' },
            me.host ? el('span', { class: 'host-mark' }, icon('crown')) : null,
            ` ${me.name} `),
          el('span', { class: 'uo-youcards', text: `${state.your_hand?.length ?? me.count ?? 0} cards · You` })),
        el('div', { class: 'uo-status' + cls, text: statusText })),
    );
  }

  function dirSvg(direction) {
    const i = el('i', { class: 'uo-dir' + (direction === -1 ? ' ccw' : '') });
    i.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 4l3 3-3 3"/><path d="M20 7H9a5 5 0 0 0-5 5"/><path d="M7 20l-3-3 3-3"/><path d="M4 17h11a5 5 0 0 0 5-5"/></svg>';
    return i;
  }

  /* hand diffing: rebuild only when hand/playable actually change so WS
     bursts can never re-run animations or blank out card faces */
  function renderHand(state) {
    if (state.status === 'waiting') {
      view.handSig = ''; view.handMounted = false; view.prevLen = 0;
      handWrap.innerHTML = '';
      handWrap.append(
        el('div', { class: 'uo-hand-label', text: 'SEATED' }),
        el('div', { class: 'uo-seated' },
          state.players.map((p) =>
            el('div', { class: 'uo-seatchip' }, p.name.slice(0, 10)))));
      return;
    }
    const sig = JSON.stringify([state.your_hand, state.playable,
      state.must_play_drawn, state.turn_is_you]);
    if (sig === view.handSig && view.handMounted) return;

    const grew = view.handMounted && state.your_hand.length > view.prevLen;
    const firstDeal = !view.handMounted;
    view.handSig = sig;
    view.prevLen = state.your_hand.length;
    view.handMounted = true;

    const scrollBox = handWrap.querySelector('.uo-hand');
    const keepScroll = scrollBox ? scrollBox.scrollLeft : 0;
    const n = state.your_hand.length;
    // fan step shrinks as the hand grows so it always fits the viewport
    const step = n <= 5 ? 7 : n <= 8 ? 5 : n <= 12 ? 3.6 : 2.6;
    handWrap.innerHTML = '';
    handWrap.append(
      el('div', { class: 'uo-hand-label' }, `YOUR HAND · ${n} CARDS`),
      el('div', {
        class: 'uo-hand fan' + (n > 7 ? ' tight' : ''),
        style: `--n:${n};--step:${step}deg`,
      },
        state.your_hand.map((c, i) => {
          const cls = [];
          if (state.playable[i]) cls.push('playable');
          else if (state.turn_is_you) cls.push('dimmed');
          if (state.must_play_drawn && i === state.your_hand.length - 1) cls.push('drawn');
          if ((grew && i >= view.prevLen - 1) || firstDeal) cls.push('dealt');
          const card = cardEl(c, { classes: cls, idx: i });
          card.style.setProperty('--rot',
            `${((i - (n - 1) / 2) * step).toFixed(2)}deg`);
          if (state.playable[i]) {
            card.addEventListener('click', (ev) => playCard(state, i, c, ev.currentTarget));
          }
          return card;
        })));
    const box = handWrap.querySelector('.uo-hand');
    box.scrollLeft = keepScroll;
  }

  function renderActions(state) {
    actions.innerHTML = '';

    if (state.status === 'waiting') {
      const me = state.players.find((p) => p.you);
      const startBtn = el('button', {
        class: 'uo-btn draw',
        disabled: !(me?.host && state.players.length >= 2),
        onclick: () => doStart(),
      }, `START GAME · ${state.players.length}/4`);
      actions.append(startBtn,
        el('button', { class: 'uo-btn pass', onclick: () => doExit() }, 'LEAVE'));
      return;
    }

    const drawBtn = el('button', {
      class: 'uo-btn draw',
      disabled: !state.turn_is_you || state.must_play_drawn,
      onclick: () => act('/draw', {}, {
        from: rectOf('.uo-deckpile'),
        to: rectOf('.uo-hand'),
      }),
    }, 'DRAW');
    const passBtn = el('button', {
      class: 'uo-btn pass',
      disabled: !state.turn_is_you || !state.must_play_drawn,
      onclick: () => act('/pass'),
    }, 'PASS');
    const chatBtn = el('button', { class: 'uo-btn chat', title: 'Room chat', onclick: () => openChat() },
      icon('chat'));
    if (view.chat.unread > 0 && !view.chat.open) {
      chatBtn.append(el('span', { class: 'uo-chat-dot' }, String(view.chat.unread)));
    }
    actions.append(drawBtn, passBtn, chatBtn);
  }

  /* ----------------------------- actions ------------------------------- */
  async function act(path, body, fx = null) {
    if (fx?.from && fx.to) flyCard(fx.from, fx.to, fx.face ?? null);
    try {
      const res = await api.post(`/uno/rooms/${view.rid}${path}`, body ?? {});
      applyState(res.room);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  function playCard(state, idx, card, cardNode) {
    haptic('light');
    const runPlay = (chosen) => {
      let face = null;
      if (prefersMotion && cardNode) {
        face = cardNode.cloneNode(true);
        face.classList.remove('dimmed');
      }
      act('/play', { card_index: idx, chosen_color: chosen }, {
        from: cardNode?.getBoundingClientRect(),
        to: rectOf('.uo-discard-wrap'),
        face,
      });
    };
    if (card.c === 'w') {
      import('../js/ui.js').then(({ openSheet: os }) => {
        const pick = (color) => { sheet.close(); runPlay(color); };
        const grid = el('div', { class: 'uo-colors' },
          ...['r', 'y', 'g', 'b'].map((c) =>
            el('button', { class: `uo-pick ${c}`, 'aria-label': c, onclick: () => pick(c) })));
        const sheet = os(el('div', {},
          el('div', { class: 'sheet-title', text: 'Choose a color' }),
          grid));
      });
    } else {
      runPlay(undefined);
    }
  }

  async function doStart() {
    haptic('medium');
    try {
      const res = await api.post(`/uno/rooms/${view.rid}/start`);
      applyState(res.room);
    } catch (e) { toast(e.message, 'error'); }
  }

  async function doExit() {
    haptic('medium');
    const ok = await confirmDialog({
      title: 'Exit Room?',
      body: view.latest?.status === 'playing'
        ? 'You will leave the ongoing game.'
        : 'Your seat will be freed.',
      confirmText: 'Exit',
      danger: true,
    });
    if (!ok) return;
    try { await api.post(`/uno/rooms/${view.rid}/leave`); } catch (_) {}
    navigate('/uno');
  }

  function copyCode() {
    const code = view.latest?.code || first.code;
    if (!code) return;
    try {
      navigator.clipboard?.writeText(code);
      toast(`Room code ${code} copied`);
      haptic('success');
    } catch (_) {
      toast(`Room code: ${code}`);
    }
  }

  /* ------------------------------ chat ---------------------------------- */
  function openChat() {
    view.chat.open = true;
    view.chat.unread = 0;
    renderBoard(latestState());
    const log = el('div', { class: 'uo-chat-log' });
    const input = el('input', { maxlength: '200', placeholder: 'Message the room…' });
    const send = async () => {
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      try {
        await api.post(`/uno/rooms/${view.rid}/chat`, { text });
        setTimeout(refreshOnce, 150);
      } catch (e) { toast(e.message, 'error'); }
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    const cur = latestState();
    openSheet(
      el('div', { class: 'uo-chat-box' },
        el('div', { class: 'sheet-title', text: `Room Chat${cur?.code ? ' · ' + cur.code : ''}` }),
        el('div', { class: 'mt-8', style: 'flex:1;display:flex;flex-direction:column;min-height:0' }, log),
        el('div', { class: 'uo-chat-input' }, input,
          el('button', { onclick: send }, 'SEND'))),
      { onClose: () => { view.chat.open = false; view.chat.logEl = null; renderBoard(latestState()); } },
    );
    view.chat.logEl = log;
    view.chat.count = (cur?.chat || []).length;
    fillLog(log, cur?.chat || []);
    setTimeout(() => input.focus(), 250);
  }

  function refreshOnce() {
    api.get(`/uno/rooms/${view.rid}`).then((res) => applyState(res.room)).catch(() => {});
  }

  function fillLog(box, msgs) {
    const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 24;
    box.innerHTML = '';
    const meId = view.latest?.you_id;
    msgs.forEach((m) => {
      box.append(el('div', { class: 'uo-msg' + (m.uid === meId ? ' mine' : '') },
        el('b', {}, m.name), m.text));
    });
    if (stick) box.scrollTop = box.scrollHeight;
  }

  /* ------------------------------ misc ---------------------------------- */
  function rectOf(sel) {
    const n = document.querySelector(sel);
    return n ? n.getBoundingClientRect() : null;
  }

  function flyCard(fromRect, toRect, faceNode) {
    if (!prefersMotion || !fromRect || !toRect) return;
    const ghost = faceNode || backEl();
    ghost.classList.add('uo-fly');
    ghost.style.left = `${fromRect.left}px`;
    ghost.style.top = `${fromRect.top}px`;
    document.body.append(ghost);
    const dx = toRect.left + toRect.width / 2 - (fromRect.left + fromRect.width / 2);
    const dy = toRect.top + toRect.height / 2 - (fromRect.top + fromRect.height / 2);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        ghost.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx >= 0 ? 10 : -10}deg) scale(.9)`;
        ghost.style.opacity = '.25';
      });
    });
    setTimeout(() => ghost.remove(), 420);
  }

  function goneCard(msg) {
    return el('div', { class: 'empty-state' },
      el('div', { class: 'es-icon' }, icon('x')),
      el('h3', { text: 'Room unavailable' }),
      el('p', { text: msg }),
      el('button', { class: 'btn btn-primary mt-12', onclick: () => navigate('/uno') }, 'Back to UNO Lobby'));
  }

  /* ------------------------------ boot ---------------------------------- */
  applyState(first);
  connectWS();

  function latestState() { return view.latest || first; }
}
