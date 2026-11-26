import { api } from './api.js?v=20261126ab';
import { el, icon } from './ui.js?v=20261126ab';
import { navigate, onCleanup } from './router.js?v=20261126ab';
import { haptic } from './tg.js?v=20261126ab';

/* Shared Community drawer used by Updates, Global Chat and Music Room.
   One implementation keeps the hamburger navigation identical everywhere. */
export function mountCommunityDrawer({ menuBtn = null } = {}) {
  let layer = null;
  let drawer = null;
  let scrim = null;
  let drawerOpen = false;
  let timer = null;
  let seq = 0;
  let drag = null;
  let swiped = false;
  let edgeDrag = null;
  let edgeSwiped = false;
  let focusBefore = null;

  let annBadge = null;
  let gcOnline = null;
  let gcUnread = null;
  let musicOnline = null;
  let cardUpdates = null;
  let cardChat = null;
  let cardMusic = null;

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

  async function loadCounts() {
    const current = ++seq;
    const [ann, gc, music] = await Promise.allSettled([
      api.get('/announcements/unread'),
      api.get('/chat/global/unread'),
      api.get('/music/rooms/stats'),
    ]);
    if (current !== seq || !drawerOpen) return;
    if (ann.status === 'fulfilled') setBadge(annBadge, ann.value.unread);
    if (gc.status === 'fulfilled') {
      setBadge(gcUnread, gc.value.unread);
      setOnline(gcOnline, gc.value.online);
    }
    if (music.status === 'fulfilled') {
      setOnline(musicOnline, music.value.online ?? music.value.listeners ?? 0);
    }
  }

  function syncActive() {
    const hash = location.hash || '';
    const key = hash.startsWith('#/updates') ? 'updates'
      : hash.startsWith('#/music') ? 'music'
      : (hash.startsWith('#/chat') || hash.startsWith('#/lounge')) ? 'chat'
      : '';
    const cards = { updates: cardUpdates, chat: cardChat, music: cardMusic };
    for (const [name, card] of Object.entries(cards)) {
      if (!card) continue;
      const active = name === key;
      card.classList.toggle('is-active', active);
      card.setAttribute('aria-current', active ? 'page' : 'false');
    }
  }

  function go(path) {
    haptic('light');
    closeCommunity(false);
    navigate(path);
  }

  function openUpdates() {
    go('/updates');
  }

  function openGlobalChat() {
    const hash = location.hash || '';
    const onChat = hash.startsWith('#/chat') || hash.startsWith('#/lounge');
    haptic('light');
    closeCommunity(false);
    if (!onChat) navigate('/chat');
  }

  function openMusicRooms() {
    go('/music');
  }

  function communitySection(label, card) {
    return el('section', { class: 'cm-section' },
      el('h3', { class: 'cm-label', text: label }),
      card);
  }

  function buildDrawer() {
    if (layer) return;

    const closeBtn = el('button', {
      class: 'rooms-close',
      type: 'button',
      'aria-label': 'Close community menu',
    }, icon('x'));

    annBadge = el('span', { class: 'cm-badge', hidden: true });
    cardUpdates = el('button', {
      class: 'cm-card cm-updates',
      type: 'button',
      onclick: openUpdates,
    },
      el('span', { class: 'cm-card-main' },
        el('span', { class: 'cm-card-title', text: 'Announcements' })),
      annBadge);

    gcOnline = el('span', { class: 'cm-meta-online', text: '0 online' });
    gcUnread = el('span', { class: 'cm-badge', hidden: true });
    cardChat = el('button', {
      class: 'cm-card cm-stack cm-chat',
      type: 'button',
      onclick: openGlobalChat,
    },
      el('span', { class: 'cm-channel', text: '#general-chat' }),
      el('span', { class: 'cm-meta' }, gcOnline, gcUnread));

    musicOnline = el('span', { class: 'cm-meta-online', text: '0 online' });
    cardMusic = el('button', {
      class: 'cm-card cm-stack cm-music',
      type: 'button',
      onclick: openMusicRooms,
    },
      el('span', { class: 'cm-card-title', text: 'Music Room' }),
      el('span', { class: 'cm-meta' },
        el('span', { class: 'cm-dot', 'aria-hidden': 'true' }),
        musicOnline));

    drawer = el('aside', {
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
        communitySection('UPDATES', cardUpdates),
        communitySection('GLOBAL CHAT', cardChat),
        communitySection('MUSIC ROOM', cardMusic)));

    scrim = el('div', { class: 'rooms-scrim', 'aria-hidden': 'true' });
    layer = el('div', {
      class: 'rooms-layer',
      'aria-hidden': 'true',
    }, scrim, drawer);
    drawer.inert = true;
    closeBtn.onclick = () => closeCommunity();
    scrim.addEventListener('click', () => closeCommunity());
    drawer.addEventListener('pointerdown', onPointerDown);
    drawer.addEventListener('pointermove', onPointerMove);
    drawer.addEventListener('pointerup', onPointerUp);
    drawer.addEventListener('pointercancel', onPointerUp);
    drawer.addEventListener('click', (e) => {
      if (!swiped) return;
      swiped = false;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    document.body.append(layer);
  }

  function openCommunity() {
    if (drawerOpen) return;
    buildDrawer();
    drawerOpen = true;
    focusBefore = document.activeElement;
    syncActive();
    layer.classList.add('is-open');
    layer.removeAttribute('aria-hidden');
    drawer.inert = false;
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'true');
    document.body.classList.add('rooms-open');
    loadCounts();
    clearInterval(timer);
    timer = setInterval(loadCounts, 15000);
    setTimeout(() => {
      if (!drawerOpen) return;
      const btn = drawer && drawer.querySelector('.rooms-close');
      if (btn) btn.focus({ preventScroll: true });
    }, 240);
  }

  function applyClosedState() {
    seq++;
    clearInterval(timer);
    timer = null;
    if (drawer) {
      drawer.classList.remove('is-dragging');
      drawer.style.transform = '';
      drawer.inert = true;
    }
    if (scrim) scrim.style.opacity = '';
    if (layer) {
      layer.classList.remove('is-open');
      layer.setAttribute('aria-hidden', 'true');
    }
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('rooms-open');
  }

  function closeCommunity(restoreFocus = true) {
    if (!drawerOpen) return;
    drawerOpen = false;
    applyClosedState();
    if (restoreFocus && focusBefore && focusBefore.focus) {
      try { focusBefore.focus({ preventScroll: true }); } catch (_) {}
    }
  }

  function onPointerDown(e) {
    if (!drawerOpen) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    drag = {
      id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX,
      active: false,
    };
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.active) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
      drag.active = true;
      drawer.classList.add('is-dragging');
      try { drawer.setPointerCapture(e.pointerId); } catch (_) {}
    }
    drag.lastX = e.clientX;
    const offset = dx < 0 ? dx : dx * .12;
    drawer.style.transform = `translateX(${offset}px)`;
    scrim.style.opacity = String(Math.max(0, 1 + offset / 320));
    if (e.cancelable) e.preventDefault();
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const cancelled = e.type === 'pointercancel';
    const dx = (cancelled ? drag.lastX : e.clientX) - drag.x;
    const active = drag.active;
    drag = null;
    if (!active) return;
    swiped = true;
    setTimeout(() => { swiped = false; }, 80);
    drawer.classList.remove('is-dragging');
    drawer.style.transform = '';
    scrim.style.opacity = '';
    if (!cancelled && dx < -64) closeCommunity();
  }

  /* Left-edge swipe opens the drawer. It only starts inside a narrow edge
     strip so it can never fight an in-page swipe gesture. */
  function onEdgePointerDown(e) {
    if (drawerOpen) return;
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
      buildDrawer();
      syncActive();
      edgeDrag.width = drawer.getBoundingClientRect().width
        || window.innerWidth * .78;
      drawer.classList.add('is-dragging');
      layer.classList.add('is-open');
      layer.removeAttribute('aria-hidden');
      scrim.style.opacity = '0';
      if (menuBtn) menuBtn.setAttribute('aria-expanded', 'true');
      document.body.classList.add('rooms-open');
      try { drawer.setPointerCapture(e.pointerId); } catch (_) {}
    }
    const width = edgeDrag.width || 280;
    const pull = Math.max(0, Math.min(width, dx));
    drawer.style.transform = `translateX(${-width + pull}px)`;
    scrim.style.opacity = String(Math.min(1, pull / width));
    if (e.cancelable) e.preventDefault();
  }

  /* Chrome starts its own edge-navigation gesture on touch devices and
     cancels the pointer stream unless the first horizontal touchmove is
     prevented. Pointer events cannot suppress that on their own. */
  function onEdgeTouchMove(e) {
    if (!edgeDrag || !edgeDrag.active) return;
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
    drawer.classList.remove('is-dragging');
    drawer.style.transform = '';
    scrim.style.opacity = '';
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

  function onKeydown(e) {
    if (e.key !== 'Escape' || !drawerOpen) return;
    if (document.querySelector('#overlay-root .overlay')) return;
    e.preventDefault();
    closeCommunity();
  }

  function onMenuClick() {
    haptic('light');
    openCommunity();
  }

  if (menuBtn) {
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.setAttribute('aria-controls', 'rooms-drawer');
    menuBtn.addEventListener('click', onMenuClick);
  }
  window.addEventListener('hashchange', syncActive);
  document.addEventListener('keydown', onKeydown);
  document.addEventListener('pointerdown', onEdgePointerDown, true);
  document.addEventListener('pointermove', onEdgePointerMove,
    { capture: true, passive: false });
  document.addEventListener('touchmove', onEdgeTouchMove,
    { capture: true, passive: false });
  document.addEventListener('pointerup', onEdgePointerUp, true);
  document.addEventListener('pointercancel', onEdgePointerUp, true);
  document.addEventListener('click', onEdgeClickCapture, true);

  onCleanup(() => {
    seq++;
    clearInterval(timer);
    timer = null;
    document.removeEventListener('keydown', onKeydown);
    window.removeEventListener('hashchange', syncActive);
    document.removeEventListener('pointerdown', onEdgePointerDown, true);
    document.removeEventListener('pointermove', onEdgePointerMove, true);
    document.removeEventListener('touchmove', onEdgeTouchMove, true);
    document.removeEventListener('pointerup', onEdgePointerUp, true);
    document.removeEventListener('pointercancel', onEdgePointerUp, true);
    document.removeEventListener('click', onEdgeClickCapture, true);
    if (menuBtn) {
      menuBtn.removeEventListener('click', onMenuClick);
      menuBtn.setAttribute('aria-expanded', 'false');
    }
    document.body.classList.remove('rooms-open');
    if (layer) layer.remove();
    layer = null;
    drawer = null;
    scrim = null;
    annBadge = null;
    gcOnline = null;
    gcUnread = null;
    musicOnline = null;
    cardUpdates = null;
    cardChat = null;
    cardMusic = null;
    drawerOpen = false;
    focusBefore = null;
  });

  return {
    open: openCommunity,
    close: closeCommunity,
    refresh: loadCounts,
  };
}
