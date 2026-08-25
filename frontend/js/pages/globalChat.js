import { api } from '../api.js';
import { store } from '../store.js';
import { onCleanup } from '../router.js';
import { el, icon, fmtTime, toast } from '../ui.js';
import { haptic } from '../tg.js';

let CHAT_MAX = 2000;
const GROUP_WINDOW_MS = 180000;

export async function render(container) {
  container.classList.add('gc-fixed');
  /* ---- state ---- */
  let pollIv = null;
  let presenceIv = null;
  let lastTs = null;
  let oldestTs = null;
  let noMoreHistory = false;
  let replyingTo = null;
  let userScrolledUp = false;
  const seen = new Set();

  /* ---- cleanup ---- */
  onCleanup(() => {
    clearInterval(pollIv);
    clearInterval(presenceIv);
    replyingTo = null;
    const tb = document.getElementById('topbar');
    if (tb) tb.style.display = '';
  });

  /* ---- helpers ---- */
  function dn(m) {
    return m.name || (m.username ? '@' + m.username : 'Player ' + m.user_id);
  }

  function scrollToBottom(force) {
    requestAnimationFrame(() => {
      if (force || !userScrolledUp) scrollEl.scrollTop = scrollEl.scrollHeight;
    });
  }

  /* ---- header + online count ---- */
  const onlineNum = el('span', {});
  const chatHeader = el('div', { class: 'row-between mb-8' },
    el('h2', { class: 'fs-18 fw-800', text: 'Global Chat' }),
    el('span', { class: 'row', style: 'gap:5px;font-size:11px;font-weight:700;color:var(--success)' },
      el('div', { class: 'online-dot' }), onlineNum));

  /* ---- scroll area ---- */
  const scrollEl = el('div', { class: 'chat-scroll' });

  /* ---- load older button ---- */
  const olderBtn = el('button', { class: 'btn btn-ghost btn-sm',
    text: 'Load earlier messages',
    onclick() { loadOlder(olderBtn); } });

  /* ---- reply bar elements ---- */
  const replyNameDiv = el('div', { class: 'fw-800 fs-12 accent-text' });
  const replyTextDiv = el('div', { class: 'muted fs-11' });
  const replyCloseBtn = el('button', { class: 'rm-btn' }, icon('x'));
  const replyBar = el('div', { class: 'reply-bar', style: 'display:none' },
    el('div', { class: 'grow' }, replyNameDiv, replyTextDiv), replyCloseBtn);

  /* ---- sticker panel elements ---- */
  const packTabsRow = el('div', { class: 'pack-tabs' });
  const stickerGrid = el('div', { class: 'sticker-grid' });
  const stickerPanel = el('div', { class: 'sticker-panel', style: 'display:none' },
    packTabsRow, stickerGrid);

  /* ---- composer elements ---- */
  const composerInput = el('input', { type: 'text', placeholder: 'Message…' });
  const stickerToggleBtn = el('button', { class: 'attach-btn' }, icon('sticker'));
  const sendBtn = el('button', { class: 'send-btn' }, icon('send'));
  const composerWrap = el('div', { class: 'chat-composer' },
    stickerToggleBtn, composerInput, sendBtn);

  /* ---- internal state for rendering ---- */
  let lastMeta = null;

  /* ---- helper functions ---- */
  function displayName(m) {
    return m.name || (m.username ? '@' + m.username : 'Player ' + m.user_id);
  }

  function makeAvatar(m, grouped) {
    if (grouped) return el('span', { class: 'gavatar spacer' });
    if (m.photo_url) {
      const img = document.createElement('img');
      img.className = 'gavatar'; img.src = m.photo_url;
      img.loading = 'lazy'; img.referrerpolicy = 'no-referrer';
      img.addEventListener('error', () => img.replaceWith(makeInitials(m)));
      return img;
    }
    return makeInitials(m);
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

  /* ---- message rendering ---- */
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
    // Telegram-group style: other users show a PFP; own messages get none
    // (no photo, no initials, no reserved spacer) — layout adjusts naturally.
    if (!mine) row.append(makeAvatar(m, grouped));

    const col = el('div', { class: 'gmsg-col' });
    if (!mine && !grouped)
      col.append(el('div', { class: 'gmsg-name', text: displayName(m) }));

    // reply quote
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

    // sticker bubble: correct element per media type (video vs static image);
    // legacy messages (sticker_is_video null/undefined) fall back to URL extension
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
    row.append(col);

    const replyBtn = el('button', { class: 'gmsg-reply-btn', title: 'Reply' }, icon('reply'));
    replyBtn.addEventListener('click', (e) => { e.stopPropagation(); startReplyFn(m); });
    row.append(replyBtn);

    const emptyPh = scrollEl.querySelector('.empty-state');
    if (emptyPh) emptyPh.remove();

    if (prepend) scrollEl.prepend(row); else scrollEl.append(row);
    setLastMeta(m);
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

  /* ---- data loading ---- */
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

  async function loadOlder(btn) {
    if (noMoreHistory || !oldestTs) { btn.remove(); return; }
    btn.setAttribute('disabled', '');
    try {
      const older = await api.get('/chat/global', { before: oldestTs, limit: 40 });
      if (!older.items.length) { noMoreHistory = true; btn.remove(); return; }
      const prevH = scrollEl.scrollHeight;
      for (const m of older.items.reverse()) insertAtTop(m);
      oldestTs = older.items[0].created_at;
      scrollEl.scrollTop += scrollEl.scrollHeight - prevH;
      if (older.items.length < 40) noMoreHistory = true;
    } catch (e) { toast(e.message, 'error'); }
    finally { btn.removeAttribute('disabled'); }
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

  /* ---- sticker loading ---- */
  let packsLoaded = false;
  let allPacks = [];
  let currentPackIdx = 0;

  async function loadStickerPacksData() {
    try {
      const res = await api.get('/chat/stickers');
      allPacks = res.packs || [];
      packsLoaded = true;
      renderPackTabs();
      showPack(0);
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
      const common = { loading: 'lazy', alt: '',
        style: 'width:100%;aspect-ratio:1;object-fit:contain;border-radius:8px;cursor:pointer;',
        onclick: () => { sendStickerMessage(s.id, pk.id); stickerPanel.style.display = 'none'; } };
      // Static preview for every grid cell (thumbnail when available); only
      // fall back to a non-playing <video> frame for thumbnails-less videos.
      let node;
      if (s.is_video && s.preview_url === s.url)
        node = el('video', { ...common, src: s.url, muted: true, playsinline: true, preload: 'metadata' });
      else
        node = el('img', { ...common, src: s.preview_url || s.url });
      stickerGrid.append(node);
    }
  }

  /* ---- actions ---- */
  function doSend() {
    const text = composerInput.value.trim().slice(0, CHAT_MAX);
    if (!text) return;
    composerInput.value = '';
    haptic();
    try {
      sendBtn.setAttribute('disabled', '');
      const body = { text };
      if (replyingTo) body.reply_to_message_id = replyingTo.id;
      const m = api.post('/chat/global', body).then(msg => {
        appendMsg(msg); lastTs = msg.created_at; scrollToBottom(true);
        closeReplyBar(); api.post('/chat/global/read').catch(() => {});
      }).catch(e => { throw e; });
      // don't await — keep input responsive
      m.finally(() => sendBtn.removeAttribute('disabled'));
    } catch (e) { toast(e.message, 'error'); composerInput.value = text; }
  }

  function cancelReplyFn() {
    replyingTo = null;
    replyBar.style.display = 'none';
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

  async function loadAndShowPacks() {
    try {
      const res = await api.get('/chat/stickers');
      allPacks = res.packs || [];
      packsLoaded = true;
      renderPackTabs();
      showPack(currentPackIdx);
    } catch (e) { toast(e.message, 'error'); }
  }

  function showPack(idx) {
    const pk = allPacks[idx];
    stickerGrid.innerHTML = '';
    if (!pk) return;
    for (const s of pk.stickers || []) {
      const common = { loading: 'lazy', alt: '',
        style: 'width:100%;aspect-ratio:1;object-fit:contain;border-radius:8px;cursor:pointer;',
        onclick() {
          sendStickerMessage(s.id, pk.id);
          stickerPanel.style.display = 'none';
        }};
      let node;
      if (s.is_video && s.preview_url === s.url)
        node = el('video', { ...common, src: s.url, muted: true, playsinline: true, preload: 'metadata' });
      else
        node = el('img', { ...common, src: s.preview_url || s.url });
      stickerGrid.append(node);
    }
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

  /* ---- wire up events ---- */
  sendBtn.addEventListener('mousedown', e => e.preventDefault()); // keep input focused
  sendBtn.addEventListener('click', () => doSend());
  composerInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend(); }
  });
  stickerToggleBtn.addEventListener('click', () => {
    haptic();
    stickerPanel.style.display = stickerPanel.style.display === 'none' ? '' : 'none';
    if (!packsLoaded) loadAndShowPacks();
    setTimeout(() => composerInput.focus(), 50);
  });
  replyCloseBtn.addEventListener('click', closeReplyBar);

  scrollEl.addEventListener('scroll', () => {
    userScrolledUp = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight > 80;
    if (scrollEl.scrollTop < 60 && oldestTs && !noMoreHistory)
      loadOlder(olderBtn);
  });

  /* ---- hide topbar for full-page chat ---- */
  const topbar = document.getElementById('topbar');
  if (topbar) topbar.style.display = 'none';

  /* ---- assemble UI ---- */
  container.append(
    chatHeader,
    olderBtn,
    el('div', { style: 'flex:1;display:flex;flex-direction:column;min-height:0' }, scrollEl),
    replyBar,
    stickerPanel,
    composerWrap,
  );

  /* ---- init ---- */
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
