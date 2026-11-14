import { api } from '../api.js?v=20261113c';
import { store } from '../store.js?v=20261113c';
import { onCleanup, navigate } from '../router.js?v=20261113c';
import { el, icon, fmtTime, toast } from '../ui.js?v=20261113c';
import { haptic } from '../tg.js?v=20261113c';
import { idText } from '../usernames.js?v=20261113c';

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
    clearTimeout(stickerScrollTimer);
    stickerScrollTimer = null;
    stickerTypingAtOpen = false;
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
    'aria-label': 'Open community menu',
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

  /* ---------- Community drawer ---------- */
  let communityLayer = null;
  let communityDrawer = null;
  let communityScrim = null;
  let communityOpen = false;
  let communityTimer = null;
  let communitySeq = 0;
  let communityDrag = null;
  let communitySwiped = false;
  let communityFocusBefore = null;
  let edgeDrag = null;
  let edgeSwiped = false;
  let communityAnnBadge = null;
  let communityGcOnline = null;
  let communityGcUnread = null;
  let communityMusicOnline = null;
  let communityChatCard = null;

  function setBadge(node, count) {
    if (!node) return;
    const n = Math.max(0, Number(count) || 0);
    node.textContent = `${n} new`;
    node.hidden = n <= 0;
  }

  function setOnline(node, count) {
    if (!node) return;
    node.textContent = `${Math.max(0, Number(count) || 0)} online`;
  }

  async function loadCommunityCounts() {
    const seq = ++communitySeq;
    const [ann, gc, music] = await Promise.allSettled([
      api.get('/announcements/unread'),
      api.get('/chat/global/unread'),
      api.get('/music/rooms/stats'),
    ]);
    if (seq !== communitySeq || !communityOpen) return;
    if (ann.status === 'fulfilled') {
      setBadge(communityAnnBadge, ann.value.unread);
    }
    if (gc.status === 'fulfilled') {
      setBadge(communityGcUnread, gc.value.unread);
      setOnline(communityGcOnline, gc.value.online);
    }
    if (music.status === 'fulfilled') {
      setOnline(communityMusicOnline,
        music.value.online ?? music.value.listeners ?? 0);
    }
  }

  function syncCommunityActive() {
    if (!communityChatCard) return;
    const hash = location.hash || '';
    const active = hash.startsWith('#/chat') || hash.startsWith('#/lounge');
    communityChatCard.classList.toggle('is-active', active);
    communityChatCard.setAttribute('aria-current', active ? 'page' : 'false');
  }

  function openUpdates() {
    haptic('light');
    closeCommunity(false);
    navigate('/updates');
  }

  function openGlobalChat() {
    haptic('light');
    const hash = location.hash || '';
    const onChat = hash.startsWith('#/chat') || hash.startsWith('#/lounge');
    closeCommunity(false);
    if (!onChat) navigate('/chat');
  }

  function openMusicRooms() {
    haptic('light');
    closeCommunity(false);
    navigate('/music');
  }

  function communitySection(label, card) {
    return el('section', { class: 'cm-section' },
      el('h3', { class: 'cm-label', text: label }),
      card);
  }

  function buildCommunityDrawer() {
    if (communityLayer) return;

    const closeBtn = el('button', {
      class: 'rooms-close',
      type: 'button',
      'aria-label': 'Close community menu',
    }, icon('x'));

    communityAnnBadge = el('span', {
      class: 'cm-badge',
      hidden: true,
    });
    const announcementsCard = el('button', {
      class: 'cm-card cm-updates',
      type: 'button',
      onclick: openUpdates,
    },
      el('span', { class: 'cm-card-main' },
        el('span', { class: 'cm-card-title', text: 'Announcements' })),
      communityAnnBadge);

    communityGcOnline = el('span', { class: 'cm-meta-online', text: '0 online' });
    communityGcUnread = el('span', { class: 'cm-badge', hidden: true });
    communityChatCard = el('button', {
      class: 'cm-card cm-stack cm-chat',
      type: 'button',
      onclick: openGlobalChat,
    },
      el('span', { class: 'cm-channel', text: '#general-chat' }),
      el('span', { class: 'cm-meta' },
        communityGcOnline,
        communityGcUnread));

    communityMusicOnline = el('span', { class: 'cm-meta-online', text: '0 online' });
    const musicCard = el('button', {
      class: 'cm-card cm-stack cm-music',
      type: 'button',
      onclick: openMusicRooms,
    },
      el('span', { class: 'cm-card-title', text: 'Music Room' }),
      el('span', { class: 'cm-meta' },
        el('span', { class: 'cm-dot', 'aria-hidden': 'true' }),
        communityMusicOnline));

    communityDrawer = el('aside', {
      class: 'rooms-drawer cm-drawer',
      id: 'rooms-drawer',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'rooms-title',
    },
      el('div', { class: 'cm-head' },
        el('h2', { class: 'cm-title', id: 'rooms-title', text: 'Community' }),
        closeBtn),
      el('div', { class: 'cm-body' },
        communitySection('UPDATES', announcementsCard),
        communitySection('GLOBAL CHAT', communityChatCard),
        communitySection('MUSIC ROOM', musicCard)),
    );

    communityScrim = el('div', { class: 'rooms-scrim', 'aria-hidden': 'true' });
    communityLayer = el('div', {
      class: 'rooms-layer',
      'aria-hidden': 'true',
    }, communityScrim, communityDrawer);
    communityDrawer.inert = true;
    closeBtn.onclick = () => closeCommunity();
    communityScrim.addEventListener('click', () => closeCommunity());
    communityDrawer.addEventListener('pointerdown', onCommunityPointerDown);
    communityDrawer.addEventListener('pointermove', onCommunityPointerMove);
    communityDrawer.addEventListener('pointerup', onCommunityPointerUp);
    communityDrawer.addEventListener('pointercancel', onCommunityPointerUp);
    communityDrawer.addEventListener('click', (e) => {
      if (!communitySwiped) return;
      communitySwiped = false;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    document.body.append(communityLayer);
  }

  function openCommunity() {
    if (communityOpen) return;
    buildCommunityDrawer();
    communityOpen = true;
    communityFocusBefore = document.activeElement;
    syncCommunityActive();
    communityLayer.classList.add('is-open');
    communityLayer.removeAttribute('aria-hidden');
    communityDrawer.inert = false;
    menuBtn.setAttribute('aria-expanded', 'true');
    document.body.classList.add('rooms-open');
    loadCommunityCounts();
    clearInterval(communityTimer);
    communityTimer = setInterval(loadCommunityCounts, 15000);
    setTimeout(() => {
      if (!communityOpen) return;
      const btn = communityDrawer && communityDrawer.querySelector('.rooms-close');
      if (btn) btn.focus({ preventScroll: true });
    }, 240);
  }

  function applyClosedState() {
    communitySeq++;
    clearInterval(communityTimer);
    communityTimer = null;
    if (communityDrawer) {
      communityDrawer.classList.remove('is-dragging');
      communityDrawer.style.transform = '';
      communityDrawer.inert = true;
    }
    if (communityScrim) communityScrim.style.opacity = '';
    if (communityLayer) {
      communityLayer.classList.remove('is-open');
      communityLayer.setAttribute('aria-hidden', 'true');
    }
    menuBtn.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('rooms-open');
  }

  function closeCommunity(restoreFocus = true) {
    if (!communityOpen) return;
    communityOpen = false;
    applyClosedState();
    if (restoreFocus && communityFocusBefore && communityFocusBefore.focus) {
      try { communityFocusBefore.focus({ preventScroll: true }); } catch (_) {}
    }
  }

  function onCommunityPointerDown(e) {
    if (!communityOpen) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    communityDrag = {
      id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX,
      active: false,
    };
  }

  function onCommunityPointerMove(e) {
    if (!communityDrag || e.pointerId !== communityDrag.id) return;
    const dx = e.clientX - communityDrag.x;
    const dy = e.clientY - communityDrag.y;
    if (!communityDrag.active) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx)) { communityDrag = null; return; }
      communityDrag.active = true;
      communityDrawer.classList.add('is-dragging');
      try { communityDrawer.setPointerCapture(e.pointerId); } catch (_) {}
    }
    communityDrag.lastX = e.clientX;
    const offset = dx < 0 ? dx : dx * .12;
    communityDrawer.style.transform = `translateX(${offset}px)`;
    communityScrim.style.opacity = String(Math.max(0, 1 + offset / 320));
    if (e.cancelable) e.preventDefault();
  }

  function onCommunityPointerUp(e) {
    if (!communityDrag || e.pointerId !== communityDrag.id) return;
    const cancelled = e.type === 'pointercancel';
    const dx = (cancelled ? communityDrag.lastX : e.clientX) - communityDrag.x;
    const active = communityDrag.active;
    communityDrag = null;
    if (!active) return;
    communitySwiped = true;
    setTimeout(() => { communitySwiped = false; }, 80);
    communityDrawer.classList.remove('is-dragging');
    communityDrawer.style.transform = '';
    communityScrim.style.opacity = '';
    if (!cancelled && dx < -64) closeCommunity();
  }

  /* Left-edge swipe opens the drawer. It only starts inside a narrow edge
     strip so it can never fight the message swipe-to-reply gesture. */
  function onEdgePointerDown(e) {
    if (communityOpen) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.clientX > 26) return;
    if (document.querySelector('#overlay-root .overlay, .sk-overlay')) return;
    const target = e.target;
    if (target && target.closest
        && target.closest('input, textarea, [contenteditable], .mr-bubble')) return;
    edgeDrag = {
      id: e.pointerId, x: e.clientX, y: e.clientY, active: false, width: 0,
    };
  }

  function onEdgePointerMove(e) {
    if (!edgeDrag || e.pointerId !== edgeDrag.id) return;
    const dx = e.clientX - edgeDrag.x;
    const dy = e.clientY - edgeDrag.y;
    if (!edgeDrag.active) {
      if (dx < 8) {
        if (Math.abs(dy) > 12) edgeDrag = null;
        return;
      }
      if (Math.abs(dy) > Math.abs(dx)) { edgeDrag = null; return; }
      edgeDrag.active = true;
      buildCommunityDrawer();
      edgeDrag.width = communityDrawer.getBoundingClientRect().width
        || window.innerWidth * .78;
      communityDrawer.classList.add('is-dragging');
      communityLayer.classList.add('is-open');
      communityLayer.removeAttribute('aria-hidden');
      communityScrim.style.opacity = '0';
      menuBtn.setAttribute('aria-expanded', 'true');
      document.body.classList.add('rooms-open');
      try { communityDrawer.setPointerCapture(e.pointerId); } catch (_) {}
    }
    const width = edgeDrag.width || 280;
    const pull = Math.max(0, Math.min(width, dx));
    communityDrawer.style.transform = `translateX(${-width + pull}px)`;
    communityScrim.style.opacity = String(Math.min(1, pull / width));
    if (e.cancelable) e.preventDefault();
  }

  function onEdgePointerUp(e) {
    if (!edgeDrag || e.pointerId !== edgeDrag.id) return;
    const cancelled = e.type === 'pointercancel';
    const dx = e.clientX - edgeDrag.x;
    const active = edgeDrag.active;
    const width = edgeDrag.width || 280;
    edgeDrag = null;
    if (!active) return;
    edgeSwiped = true;
    setTimeout(() => { edgeSwiped = false; }, 80);
    communityDrawer.classList.remove('is-dragging');
    communityDrawer.style.transform = '';
    communityScrim.style.opacity = '';
    if (!cancelled && dx >= Math.min(72, width * .3)) {
      openCommunity();
    } else {
      applyClosedState();
    }
  }

  function onEdgeClickCapture(e) {
    if (!edgeSwiped) return;
    edgeSwiped = false;
    e.preventDefault();
    e.stopPropagation();
  }

  function onCommunityKeydown(e) {
    if (e.key !== 'Escape' || !communityOpen) return;
    if (document.querySelector('#overlay-root .overlay')) return;
    e.preventDefault();
    closeCommunity();
  }

  menuBtn.addEventListener('click', () => {
    haptic('light');
    openCommunity();
  });
  document.addEventListener('keydown', onCommunityKeydown);
  document.addEventListener('pointerdown', onEdgePointerDown, true);
  document.addEventListener('pointermove', onEdgePointerMove, { capture: true, passive: false });
  document.addEventListener('pointerup', onEdgePointerUp, true);
  document.addEventListener('pointercancel', onEdgePointerUp, true);
  document.addEventListener('click', onEdgeClickCapture, true);

  onCleanup(() => {
    clearInterval(communityTimer);
    communityTimer = null;
    document.removeEventListener('keydown', onCommunityKeydown);
    document.removeEventListener('pointerdown', onEdgePointerDown, true);
    document.removeEventListener('pointermove', onEdgePointerMove, true);
    document.removeEventListener('pointerup', onEdgePointerUp, true);
    document.removeEventListener('pointercancel', onEdgePointerUp, true);
    document.removeEventListener('click', onEdgeClickCapture, true);
    document.body.classList.remove('rooms-open');
    if (communityLayer) communityLayer.remove();
    communityLayer = null;
    communityDrawer = null;
    communityScrim = null;
    communityAnnBadge = null;
    communityGcOnline = null;
    communityGcUnread = null;
    communityMusicOnline = null;
    communityChatCard = null;
    communityOpen = false;
    communitySeq++;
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
