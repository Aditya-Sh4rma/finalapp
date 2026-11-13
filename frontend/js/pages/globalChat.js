import { api } from '../api.js?v=20261113a';
import { store } from '../store.js?v=20261113a';
import { onCleanup, navigate } from '../router.js?v=20261113a';
import { el, icon, fmtTime, toast } from '../ui.js?v=20261113a';
import { haptic } from '../tg.js?v=20261113a';
import { idText } from '../usernames.js?v=20261113a';
import { openCreateRoom, openJoinRoom } from '../musicRooms.js?v=20261113a';

let CHAT_MAX = 2000;
const GROUP_WINDOW_MS = 180000;

export async function render(container) {
  container.classList.add('gc-fixed');
  let pollIv = null;
  let presenceIv = null;
  let lastTs = null;
  let oldestTs = null;
  let noMoreHistory = false;
  let replyingTo = null;
  let userScrolledUp = false;
  let loadingOlder = false;
  let stickerTypingAtOpen = false;
  let stickerScrollTimer = null;
  const seen = new Set();

  onCleanup(() => {
    clearInterval(pollIv);
    clearInterval(presenceIv);
    replyingTo = null;
    const tb = document.getElementById('topbar');
    if (tb) tb.style.display = '';
    clearInterval(roomsTimer);
    roomsTimer = null;
    clearTimeout(stickerScrollTimer);
    stickerScrollTimer = null;
    stickerTypingAtOpen = false;
    roomsOpen = false;
    if (roomsLayer) {
      roomsLayer.remove();
      roomsLayer = null;
    }
    document.body.classList.remove('rooms-open');
  });

  function dn(m) {
    return m.name || idText(m.user_id) || 'Player ' + m.user_id;
  }

  function scrollToBottom(force) {
    requestAnimationFrame(() => {
      if (force || !userScrolledUp) scrollEl.scrollTop = scrollEl.scrollHeight;
    });
  }

  const onlineNum = el('span', {});
  const menuBtn = el('button', {
    class: 'gc-menu-btn',
    type: 'button',
    'aria-label': 'Open rooms',
    'aria-expanded': 'false',
    'aria-controls': 'rooms-drawer',
  }, icon('menu'));
  const chatHeader = el('div', { class: 'row-between mb-8 gc-head' },
    el('div', { class: 'gc-head-left' }, menuBtn,
      el('h2', { class: 'gc-title', text: 'Global Chat' })),
    el('span', { class: 'gc-presence' },
      el('div', { class: 'online-dot' }), onlineNum));

  const scrollEl = el('div', { class: 'chat-scroll' });

  const replyNameDiv = el('div', { class: 'fw-800 fs-12 accent-text' });
  const replyTextDiv = el('div', { class: 'muted fs-11' });
  const replyCloseBtn = el('button', { class: 'rm-btn' }, icon('x'));
  const replyBar = el('div', { class: 'reply-bar', style: 'display:none' },
    el('div', { class: 'grow' }, replyNameDiv, replyTextDiv), replyCloseBtn);

  const packTabsRow = el('div', { class: 'pack-tabs' });
  const stickerGrid = el('div', { class: 'sticker-grid' });
  const stickerCloseBtn = el('button', {
    class: 'sticker-close',
    type: 'button',
    'aria-label': 'Close stickers',
  }, icon('x'));
  const stickerPanel = el('div', {
    class: 'sticker-panel',
    'aria-hidden': 'true',
  },
    el('div', { class: 'sticker-head' },
      el('span', { class: 'sticker-title', text: 'Stickers' }),
      stickerCloseBtn),
    packTabsRow, stickerGrid);
  stickerPanel.inert = true;
  /* Tapping any sticker control must not steal focus from the composer —
     the keyboard should stay open the whole time. */
  stickerPanel.addEventListener('mousedown', e => e.preventDefault());

  const composerInput = el('input', {
    type: 'text',
    placeholder: 'Message',
    'aria-label': 'Message',
    autocomplete: 'off',
  });
  const stickerToggleBtn = el('button', {
    class: 'attach-btn',
    type: 'button',
    'aria-label': 'Stickers',
    'aria-expanded': 'false',
  }, icon('smile'));
  const sendBtn = el('button', {
    class: 'send-btn is-empty',
    type: 'button',
    'aria-label': 'Send message',
  }, icon('arrowUp'));
  const composerWrap = el('div', { class: 'chat-composer is-empty' },
    stickerToggleBtn, composerInput, sendBtn);

  /* ---------- Rooms drawer ---------- */
  let roomsLayer = null;
  let roomsDrawer = null;
  let roomsScrim = null;
  let roomsListEl = null;
  let roomsOnlineEl = null;
  let roomsOpen = false;
  let roomsTimer = null;
  let roomsSeq = 0;
  let roomsSig = null;
  let roomsDrag = null;
  let roomsSwiped = false;
  let roomsFocusBefore = null;

  function setRoomsOnline(count) {
    if (!roomsOnlineEl) return;
    roomsOnlineEl.textContent = `${Number(count) || 0} online`;
  }

  async function loadRoomStats() {
    try {
      const s = await api.get('/music/rooms/stats');
      if (!roomsOpen) return;
      setRoomsOnline(s.online ?? s.listeners ?? 0);
    } catch (_) {}
  }

  function renderRoomsEmpty() {
    if (!roomsListEl) return;
    roomsSig = 'empty';
    roomsListEl.innerHTML = '';
    roomsListEl.append(el('div', { class: 'rooms-empty' },
      el('span', { class: 'rooms-empty-ic', 'aria-hidden': 'true' },
        icon('headphones')),
      el('div', { class: 'rooms-empty-title', text: 'No rooms yet' }),
      el('div', {
        class: 'rooms-empty-text',
        text: "Create your own listening room or join a friend's room using an invite code.",
      })));
  }

  function renderRoomsError(msg) {
    if (!roomsListEl) return;
    roomsSig = 'error';
    roomsListEl.innerHTML = '';
    roomsListEl.append(el('div', { class: 'rooms-empty' },
      el('span', { class: 'rooms-empty-ic', 'aria-hidden': 'true' },
        icon('music-2')),
      el('div', { class: 'rooms-empty-title', text: 'Could not load your rooms' }),
      el('div', { class: 'rooms-empty-text', text: msg || 'Please try again.' }),
      el('button', {
        class: 'rooms-retry',
        type: 'button',
        onclick: () => loadMyRooms(),
      }, 'Retry')));
  }

  function renderMyRooms(items) {
    if (!roomsListEl) return;
    const list = items || [];
    const sig = list
      .map(r => `${r.room_id}:${r.room_name}:${r.listeners}`)
      .join('|');
    if (sig === roomsSig) return;
    roomsSig = sig;
    roomsListEl.innerHTML = '';
    if (!list.length) {
      renderRoomsEmpty();
      return;
    }
    for (const room of list) {
      const name = room.room_name || 'Music Room';
      const n = Number(room.listeners) || 0;
      const meta = `${n} ${n === 1 ? 'member' : 'members'}`;
      roomsListEl.append(el('button', {
        class: 'rooms-item',
        type: 'button',
        'data-room-id': room.room_id,
        'aria-label': `${name} — ${meta}`,
        onclick: () => {
          haptic('light');
          closeRooms(false);
          navigate(`/music/room/${room.room_id}`);
        },
      },
        el('span', { class: 'rooms-thumb', 'aria-hidden': 'true' },
          icon('music-2')),
        el('span', { class: 'rooms-item-main' },
          el('span', { class: 'rooms-item-name', text: name }),
          el('span', { class: 'rooms-item-meta', text: meta })),
        el('span', { class: 'rooms-item-end' }, icon('chevron'))));
    }
  }

  async function loadMyRooms() {
    if (!roomsListEl) return;
    const seq = ++roomsSeq;
    if (!roomsSig) {
      roomsListEl.innerHTML = '';
      roomsListEl.append(el('div', { class: 'rooms-loading' },
        el('div', { class: 'spinner rooms-spinner' })));
    }
    try {
      const res = await api.get('/music/rooms/mine');
      if (seq !== roomsSeq || !roomsOpen) return;
      renderMyRooms(res.items || []);
    } catch (e) {
      if (seq !== roomsSeq || !roomsOpen) return;
      renderRoomsError(e && e.message);
    }
  }

  function loadRoomsDrawer() {
    loadRoomStats();
    loadMyRooms();
  }

  function openCreateFromDrawer() {
    haptic('light');
    openCreateRoom({
      onCreated: (res) => {
        closeRooms(false);
        navigate(`/music/room/${res.room_id}`);
      },
    });
  }

  function openJoinFromDrawer() {
    haptic('light');
    openJoinRoom({
      onJoined: (res) => {
        closeRooms(false);
        navigate(`/music/room/${res.room_id}`);
      },
    });
  }

  function onDrawerPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    roomsDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, active: false };
  }

  function onDrawerPointerMove(e) {
    if (!roomsDrag || e.pointerId !== roomsDrag.id) return;
    const dx = e.clientX - roomsDrag.x;
    const dy = e.clientY - roomsDrag.y;
    if (!roomsDrag.active) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx)) { roomsDrag = null; return; }
      roomsDrag.active = true;
      roomsDrawer.classList.add('is-dragging');
      try { roomsDrawer.setPointerCapture(e.pointerId); } catch (_) {}
    }
    const offset = dx < 0 ? dx : dx * .12;
    roomsDrawer.style.transform = `translateX(${offset}px)`;
    roomsScrim.style.opacity = String(Math.max(0, 1 + offset / 320));
    if (e.cancelable) e.preventDefault();
  }

  function onDrawerPointerUp(e) {
    if (!roomsDrag || e.pointerId !== roomsDrag.id) return;
    const dx = e.clientX - roomsDrag.x;
    const active = roomsDrag.active;
    roomsDrag = null;
    if (!active) return;
    roomsSwiped = true;
    setTimeout(() => { roomsSwiped = false; }, 80);
    roomsDrawer.classList.remove('is-dragging');
    roomsDrawer.style.transform = '';
    roomsScrim.style.opacity = '';
    if (dx < -64) closeRooms();
  }

  function buildRoomsDrawer() {
    if (roomsLayer) return;
    const closeBtn = el('button', {
      class: 'rooms-close',
      type: 'button',
      'aria-label': 'Close rooms',
    }, icon('x'));
    const createBtn = el('button', {
      class: 'rooms-create',
      type: 'button',
      onclick: openCreateFromDrawer,
    }, icon('plus-circle'), el('span', { text: 'Create Room' }));
    const joinBtn = el('button', {
      class: 'rooms-join',
      type: 'button',
      onclick: openJoinFromDrawer,
    }, icon('key-round'), el('span', { text: 'Join with Code' }));

    roomsListEl = el('div', { class: 'rooms-list' });
    roomsOnlineEl = el('span', { text: '0 online' });
    const roomsActions = el('div', { class: 'rooms-actions' }, createBtn, joinBtn);

    roomsDrawer = el('aside', {
      class: 'rooms-drawer',
      id: 'rooms-drawer',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'rooms-title',
    },
      el('div', { class: 'rooms-head' },
        el('h2', { class: 'rooms-title', id: 'rooms-title', text: 'Rooms' }),
        closeBtn),
      el('div', { class: 'rooms-body' },
        el('div', { class: 'rooms-section-head' },
          el('span', { class: 'rooms-section-title' },
            icon('music-2'), el('span', { text: 'Music Rooms' }))),
        roomsListEl),
      roomsActions,
      el('div', { class: 'rooms-foot' },
        icon('users'), roomsOnlineEl),
    );
    roomsScrim = el('div', { class: 'rooms-scrim', 'aria-hidden': 'true' });
    roomsLayer = el('div', {
      class: 'rooms-layer',
      'aria-hidden': 'true',
    }, roomsScrim, roomsDrawer);
    roomsDrawer.inert = true;
    closeBtn.onclick = () => closeRooms();
    roomsScrim.addEventListener('click', () => closeRooms());
    roomsDrawer.addEventListener('pointerdown', onDrawerPointerDown);
    roomsDrawer.addEventListener('pointermove', onDrawerPointerMove);
    roomsDrawer.addEventListener('pointerup', onDrawerPointerUp);
    roomsDrawer.addEventListener('pointercancel', onDrawerPointerUp);
    roomsDrawer.addEventListener('click', (e) => {
      if (!roomsSwiped) return;
      roomsSwiped = false;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    document.body.append(roomsLayer);
  }

  function openRooms() {
    if (roomsOpen) return;
    buildRoomsDrawer();
    roomsOpen = true;
    roomsFocusBefore = document.activeElement;
    roomsLayer.classList.add('is-open');
    roomsLayer.removeAttribute('aria-hidden');
    roomsDrawer.inert = false;
    menuBtn.setAttribute('aria-expanded', 'true');
    document.body.classList.add('rooms-open');
    loadRoomsDrawer();
    clearInterval(roomsTimer);
    roomsTimer = setInterval(loadRoomsDrawer, 15000);
    setTimeout(() => {
      if (!roomsOpen) return;
      const btn = roomsDrawer && roomsDrawer.querySelector('.rooms-close');
      if (btn) btn.focus({ preventScroll: true });
    }, 240);
  }

  function closeRooms(restoreFocus = true) {
    if (!roomsOpen) return;
    roomsOpen = false;
    clearInterval(roomsTimer);
    roomsTimer = null;
    if (roomsDrawer) {
      roomsDrawer.classList.remove('is-dragging');
      roomsDrawer.style.transform = '';
      roomsDrawer.inert = true;
    }
    if (roomsScrim) roomsScrim.style.opacity = '';
    roomsLayer.classList.remove('is-open');
    roomsLayer.setAttribute('aria-hidden', 'true');
    menuBtn.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('rooms-open');
    if (restoreFocus && roomsFocusBefore && roomsFocusBefore.focus) {
      try { roomsFocusBefore.focus({ preventScroll: true }); } catch (_) {}
    }
  }

  function onRoomsKeydown(e) {
    if (e.key !== 'Escape' || !roomsOpen) return;
    if (document.querySelector('#overlay-root .overlay')) return;
    e.preventDefault();
    closeRooms();
  }

  menuBtn.addEventListener('click', () => {
    haptic('light');
    openRooms();
  });
  document.addEventListener('keydown', onRoomsKeydown);
  onCleanup(() => {
    clearInterval(roomsTimer);
    document.removeEventListener('keydown', onRoomsKeydown);
    document.body.classList.remove('rooms-open');
    if (roomsLayer) roomsLayer.remove();
    roomsLayer = null;
    roomsDrawer = null;
    roomsListEl = null;
    roomsOnlineEl = null;
    roomsSeq++;
    roomsSig = null;
  });

  let lastMeta = null;

  function displayName(m) {
    return m.name || idText(m.user_id) || 'Player ' + m.user_id;
  }

  function makeAvatar(m, grouped) {
    if (grouped) return el('span', { class: 'gavatar spacer' });
    let face;
    if (m.photo_url) {
      const img = document.createElement('img');
      img.className = 'gavatar'; img.src = m.photo_url;
      img.loading = 'lazy'; img.referrerpolicy = 'no-referrer';
      img.addEventListener('error', () => img.replaceWith(makeInitials(m)));
      face = img;
    } else {
      face = makeInitials(m);
    }
    return el('button', {
      class: 'gavatar-btn',
      type: 'button',
      title: `${displayName(m)}'s profile`,
      'aria-label': `Open ${displayName(m)}'s profile`,
      onclick: (e) => {
        e.stopPropagation();
        haptic();
        navigate(`/user/${m.user_id}`);
      },
    }, face);
  }

  function makeInitials(m) {
    return el('span', { class: 'gavatar',
      text: ((displayName(m))[0] || '?').toUpperCase() });
  }

  function spinnerDiv() {
    return el('div', { style: 'display:grid;place-items:center;padding:30px' },
      el('div', { class: 'spinner' }));
  }

  function errorState(msg) {
    return el('div', { class: 'empty-state', style: 'margin:auto' },
      el('div', { class: 'es-icon' }, icon('x')),
      el('h3', { text: 'Could not load chat' }),
      el('p', { text: msg || '' }),
      el('button', { class: 'btn btn-primary mt-12',
        onclick() { scrollEl.innerHTML = ''; loadHistory(); }, text: 'Retry' }));
  }

  function appendMsg(m) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    renderMsgRow(m, false);
  }
  function insertAtTop(m) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    renderMsgRow(m, true);
  }
  function renderMsgRow(m, prepend) {
    const mine = m.user_id === store.me?.id;
    const prev = lastMeta;
    const grouped = !prepend && prev && prev.user_id === m.user_id &&
      (new Date(m.created_at) - new Date(prev.created_at)) < GROUP_WINDOW_MS;

    const row = el('div', {
      class: `gmsg-row ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}`,
      'data-mid': m.id,
    });
    msgEls.set(m.id, row);

    const swipe = el('div', { class: 'gmsg-swipe' });
    const replyHint = el('div', {
      class: 'gmsg-swipe-reply', 'aria-hidden': 'true',
    }, icon('reply'));
    row.append(swipe, replyHint);
    if (!mine) swipe.append(makeAvatar(m, grouped));

    const col = el('div', { class: 'gmsg-col' });
    if (!mine && !grouped)
      col.append(el('div', { class: 'gmsg-name', text: displayName(m) }));

    if (m.reply_preview) {
      const rp = m.reply_preview;
      const rq = el('div', { class: 'reply-quote' },
        el('div', { class: 'reply-quote-name',
          text: rp.unavailable ? '' : (rp.name || '?') }),
        el('div', { class: 'reply-quote-text',
          text: rp.unavailable ? 'Original message unavailable'
            : (rp.text || (rp.message_type === 'sticker' ? 'Sticker' : '')) }));
      if (!rp.unavailable)
        rq.addEventListener('click', (e) => { e.stopPropagation(); scrollToMessage(rp.id); });
      col.append(rq);
    }

    if (m.sticker_url && m.message_type === 'sticker') {
      const isVid = m.sticker_is_video === true ||
        (m.sticker_is_video == null && /\.(webm|mp4)(\?|$)/.test(m.sticker_url));
      let media;
      if (isVid) {
        media = el('video', { class: 'chat-sticker-img', src: m.sticker_url,
                              autoplay: true, loop: true, muted: true,
                              playsinline: true });
      } else {
        media = el('img', { class: 'chat-sticker-img', src: m.sticker_url,
                            alt: '', referrerpolicy: 'no-referrer' });
      }
      media.addEventListener('error', () => {
        const ph = el('div', { class: 'gmsg-bubble muted', style: 'font-size:12px' },
          'Sticker unavailable');
        media.replaceWith(ph);
      });
      col.append(media);
    } else {
      col.append(el('div', { class: 'gmsg-bubble', text: m.text || '' }));
    }

    col.append(el('div', { class: 'msg-time', style: mine ? 'text-align:right' : '',
                           text: fmtTime(m.created_at) }));
    swipe.append(col);
    bindSwipeReply(row, swipe, replyHint, m);

    const emptyPh = scrollEl.querySelector('.empty-state');
    if (emptyPh) emptyPh.remove();

    if (prepend) scrollEl.prepend(row); else scrollEl.append(row);
    setLastMeta(m);
  }

  /* Telegram-style swipe left on a message to reply. The row follows the
     finger, a reply icon fades in on the right, and a short pull springs
     back without starting a reply. */
  const SWIPE_REPLY_DIST = 56;

  function bindSwipeReply(row, swipe, hint, m) {
    let drag = null;
    let suppressClick = false;

    row.addEventListener('pointerdown', (e) => {
      if (drag) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY,
               active: false, dx: 0 };
    });

    row.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.active) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        /* Vertical movement belongs to the chat scroller, and only a left
           pull opens reply. */
        if (dx >= 0 || Math.abs(dy) > Math.abs(dx) * 1.1) {
          drag = null;
          return;
        }
        drag.active = true;
        swipe.classList.add('is-dragging');
        try { row.setPointerCapture(e.pointerId); } catch (_) {}
      }
      e.preventDefault();
      const raw = Math.min(110, -dx);
      drag.dx = raw;
      const pull = raw > 64 ? 64 + (raw - 64) * 0.3 : raw;
      swipe.style.transform = `translateX(${-pull}px)`;
      const p = Math.min(1, raw / SWIPE_REPLY_DIST);
      hint.style.opacity = String(p);
      hint.style.transform = `translateY(-50%) scale(${0.62 + p * 0.38})`;
    });

    const finish = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const d = drag;
      drag = null;
      if (!d.active) return;
      swipe.classList.remove('is-dragging');
      swipe.style.transform = '';
      hint.style.opacity = '0';
      hint.style.transform = 'translateY(-50%) scale(.62)';
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 80);
      if (d.dx >= SWIPE_REPLY_DIST) {
        haptic('light');
        startReplyFn(m);
      }
    };

    row.addEventListener('pointerup', finish);
    row.addEventListener('pointercancel', finish);
    row.addEventListener('pointerleave', () => {
      if (drag && !drag.active) drag = null;
    });
    row.addEventListener('click', (e) => {
      if (!suppressClick) return;
      e.preventDefault();
      e.stopPropagation();
    }, true);
  }

  function setLastMeta(m) { lastMeta = m; }

  function scrollToMessage(mid) {
    const el_ = msgEls.get(mid);
    if (el_) {
      el_.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => { el_.style.background = ''; }, 1500);
      el_.style.background = 'var(--accent-soft)';
    } else {
      toast('Original message unavailable');
    }
  }
  const msgEls = new Map();

  async function loadHistory() {
    try {
      const res = await api.get('/chat/global', { limit: 50 });
      scrollEl.innerHTML = '';
      msgEls.clear();
      if (!res.items.length) {
        scrollEl.append(el('div', { class: 'empty-state', style: 'margin:auto' },
          el('div', { class: 'es-icon' }, icon('chat')),
          el('h3', { text: 'Welcome to Global Chat!' }),
          el('p', { text: 'No messages yet.' })));
        return;
      }
      for (const m of res.items) appendMsg(m);
      lastTs = res.items[res.items.length - 1].created_at;
      oldestTs = res.items[0].created_at;
      scrollToBottom(true);
    } catch (e) {
      scrollEl.innerHTML = '';
      scrollEl.append(errorState(e.message));
    }
  }

  async function loadOlder() {
    if (loadingOlder || noMoreHistory || !oldestTs) return;
    loadingOlder = true;
    try {
      const older = await api.get('/chat/global', { before: oldestTs, limit: 40 });
      if (!older.items.length) { noMoreHistory = true; return; }
      const prevH = scrollEl.scrollHeight;
      const prevT = scrollEl.scrollTop;
      for (const m of older.items.reverse()) insertAtTop(m);
      oldestTs = older.items[0].created_at;
      scrollEl.scrollTop = prevT + (scrollEl.scrollHeight - prevH);
      if (older.items.length < 40) noMoreHistory = true;
    } catch (e) { toast(e.message, 'error'); }
    finally { loadingOlder = false; }
  }

  async function pollNewMessages() {
    try {
      if (!lastTs) return;
      const fresh = await api.get('/chat/global', { after: lastTs, limit: 50 });
      if (!fresh.items.length) return;
      const nearBtm = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 160;
      for (const m of fresh.items) appendMsg(m);
      lastTs = fresh.items[fresh.items.length - 1].created_at;
      if (nearBtm) scrollToBottom(true);
    } catch (_) {}
  }

  async function updatePresenceAndRead() {
    try {
      await api.post('/chat/global/read');
      const r = await fetch(api_base_url + '/chat/global/presence',
        { headers: getAuthHeaderValue() });
      if (r.ok) onlineNum.textContent = `${(await r.json()).online ?? 0} Online`;
    } catch (_) {}
  }
  const api_base_url = '/api/v1';
  function getAuthHeaderValue() {
    const d = window.Telegram?.WebApp?.initData || '';
    if (d) return { Authorization: `tma ${d}` };
    const devId = new URLSearchParams(window.location.search).get('dev_id');
    return devId ? { 'X-Dev-Id': devId } : {};
  }

  let packsLoaded = false;
  let allPacks = [];
  let currentPackIdx = 0;

  async function loadAndShowPacks() {
    try {
      const res = await api.get('/chat/stickers');
      allPacks = res.packs || [];
      packsLoaded = true;
      renderPackTabs();
      showPack(currentPackIdx);
    } catch (e) { toast(e.message, 'error'); }
  }

  function renderPackTabs() {
    packTabsRow.innerHTML = '';
    allPacks.forEach((pk, i) => {
      packTabsRow.append(el('button', {
        class: `pack-tab${i === currentPackIdx ? ' active' : ''}`, text: pk.title,
        onclick(e) {
          currentPackIdx = i;
          packTabsRow.querySelectorAll('.pack-tab').forEach(t => t.classList.remove('active'));
          e.currentTarget.classList.add('active');
          showPack(i);
        }}));
    });
  }

  function showPack(idx) {
    const pk = allPacks[idx];
    stickerGrid.innerHTML = '';
    if (!pk) return;
    for (const s of pk.stickers || []) {
      const cell = el('button', {
        class: 'sticker-cell',
        type: 'button',
        'aria-label': 'Send sticker',
        onclick() {
          sendStickerMessage(s.id, pk.id);
          closeStickerPanel();
        },
      });
      const common = { loading: 'lazy', alt: '',
        style: 'width:100%;aspect-ratio:1;object-fit:contain;border-radius:8px;' };
      if (s.is_video && s.preview_url === s.url)
        cell.append(el('video', { ...common, src: s.url, muted: true, playsinline: true, preload: 'metadata' }));
      else
        cell.append(el('img', { ...common, src: s.preview_url || s.url }));
      stickerGrid.append(cell);
    }
  }

  function syncComposer() {
    const empty = !composerInput.value.trim();
    composerWrap.classList.toggle('is-empty', empty);
    sendBtn.classList.toggle('is-empty', empty);
  }

  function setStickerPanel(open) {
    stickerPanel.classList.toggle('is-open', open);
    stickerPanel.setAttribute('aria-hidden', String(!open));
    stickerPanel.inert = !open;
    stickerToggleBtn.classList.toggle('is-active', open);
    stickerToggleBtn.setAttribute('aria-expanded', String(open));
    if (open && !packsLoaded) loadAndShowPacks();
  }

  function openStickerPanel() {
    /* Keep the pointerdown snapshot if the button already took focus. */
    stickerTypingAtOpen = stickerTypingAtOpen
      || document.activeElement === composerInput;
    setStickerPanel(true);
    /* The keyboard stays up; only the chat area makes room for the panel. */
    if (stickerTypingAtOpen) composerInput.focus({ preventScroll: true });
    clearTimeout(stickerScrollTimer);
    stickerScrollTimer = setTimeout(() => {
      if (!userScrolledUp) scrollEl.scrollTop = scrollEl.scrollHeight;
    }, 300);
  }

  function closeStickerPanel() {
    const keepKeyboard = stickerTypingAtOpen;
    setStickerPanel(false);
    clearTimeout(stickerScrollTimer);
    stickerScrollTimer = null;
    stickerTypingAtOpen = false;
    if (keepKeyboard && document.activeElement !== composerInput)
      composerInput.focus({ preventScroll: true });
  }

  async function doSend() {
    const text = composerInput.value.trim().slice(0, CHAT_MAX);
    if (!text) return;
    composerInput.value = '';
    syncComposer();
    haptic();
    sendBtn.setAttribute('disabled', '');
    try {
      const body = { text };
      if (replyingTo) body.reply_to_message_id = replyingTo.id;
      const m = await api.post('/chat/global', body);
      appendMsg(m); lastTs = m.created_at; scrollToBottom(true);
      closeReplyBar(); api.post('/chat/global/read').catch(() => {});
    } catch (e) {
      toast(e.message, 'error');
      composerInput.value = text;
      syncComposer();
      composerInput.focus({ preventScroll: true });
    } finally {
      sendBtn.removeAttribute('disabled');
    }
  }

  function startReplyFn(m) {
    replyingTo = { id: m.id, name: dn(m), text: m.sticker_url ? 'Sticker' : (m.text || '').slice(0, 80) };
    replyNameDiv.textContent = `Replying to ${replyingTo.name}`;
    replyTextDiv.textContent = replyingTo.text;
    replyBar.style.display = '';
    setTimeout(() => composerInput.focus(), 50);
  }

  function closeReplyBar() {
    replyingTo = null;
    replyBar.style.display = 'none';
  }

  async function sendStickerMessage(sid, pid) {
    try {
      haptic();
      const body = { sticker_id: sid, sticker_pack_id: pid };
      if (replyingTo) body.reply_to_message_id = replyingTo.id;
      const m = await api.post('/chat/global', body);
      appendMsg(m); lastTs = m.created_at; scrollToBottom(true);
      closeReplyBar();
    } catch (e) { toast(e.message, 'error'); }
  }

  sendBtn.addEventListener('mousedown', e => e.preventDefault());
  sendBtn.addEventListener('click', () => doSend());
  composerInput.addEventListener('input', () => {
    syncComposer();
    if (stickerPanel.classList.contains('is-open')) closeStickerPanel();
  });
  composerInput.addEventListener('pointerdown', () => {
    if (stickerPanel.classList.contains('is-open')) closeStickerPanel();
  });
  composerInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend(); }
  });
  /* Remember typing focus before the button can steal it on touch. */
  stickerToggleBtn.addEventListener('pointerdown', () => {
    stickerTypingAtOpen = document.activeElement === composerInput;
  });
  stickerToggleBtn.addEventListener('mousedown', e => e.preventDefault());
  stickerToggleBtn.addEventListener('click', () => {
    haptic();
    if (stickerPanel.classList.contains('is-open')) closeStickerPanel();
    else openStickerPanel();
  });
  stickerCloseBtn.addEventListener('click', () => {
    haptic('light');
    closeStickerPanel();
  });
  composerInput.addEventListener('focus', () => {
    if (stickerPanel.classList.contains('is-open')) closeStickerPanel();
  });
  replyCloseBtn.addEventListener('click', closeReplyBar);

  scrollEl.addEventListener('scroll', () => {
    userScrolledUp = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight > 80;
    if (scrollEl.scrollTop < 100 && oldestTs && !noMoreHistory)
      loadOlder();
  });

  const topbar = document.getElementById('topbar');
  if (topbar) topbar.style.display = 'none';

  container.append(
    chatHeader,
    el('div', { style: 'flex:1;display:flex;flex-direction:column;min-height:0' }, scrollEl),
    replyBar,
    stickerPanel,
    composerWrap,
  );

  api.get('/meta').then(m => {
    CHAT_MAX = m.chat_max_message_length || 2000;
    composerInput.setAttribute('maxlength', String(CHAT_MAX));
  }).catch(() => {});

  scrollEl.append(spinnerDiv());
  loadHistory();
  updatePresenceAndRead();
  scrollToBottom(true);
  pollIv = setInterval(pollNewMessages, 2500);
  presenceIv = setInterval(updatePresenceAndRead, 30000);
}
