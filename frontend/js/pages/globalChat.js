import { api } from '../api.js';
import { store } from '../store.js';
import { onCleanup } from '../router.js';
import { el, icon, fmtTime, toast } from '../ui.js';
import { haptic } from '../tg.js';

let CHAT_MAX = 2000;
const GROUP_WINDOW_MS = 180000;

export async function render(container) {
  let lastTs = null;
  let oldestTs = null;
  let pollIv = null;
  let presenceIv = null;
  let noMoreHistory = false;
  let replyingTo = null;
  const seen = new Set();
  const msgEls = new Map();

  onCleanup(() => {
    if (pollIv) clearInterval(pollIv);
    if (presenceIv) clearInterval(presenceIv);
    replyingTo = null;
  });

  const dn = m => m.name || (m.username ? '@' + m.username : 'Player ' + m.user_id);
  const scrollBottom = f => requestAnimationFrame(() => { if (f || !userScrolledUp) scroll.scrollTop = scroll.scrollHeight; });
  let userScrolledUp = false;

  /* ---- header + online ---- */
  const onlineNum = el('span', { text: '' });
  const header = el('div', { class: 'row-between mb-8' },
    el('h2', { class: 'fs-18 fw-800', text: 'Global Chat' }),
    el('span', { class: 'gc-online' },
      el('div', { class: 'online-dot' }), onlineNum));

  /* ---- scroll ---- */
  const scroll = el('div', { class: 'chat-scroll' });

  /* ---- reply bar ---- */
  const replyLabel = el('div', { class: 'grow' });
  const replyBar = el('div', { class: 'reply-bar', style: 'display:none' }, replyLabel);
  function startReply(m) {
    replyingTo = { id: m.id, name: dn(m), text: (m.text || 'Sticker').slice(0, 80) };
    replyLabel.innerHTML = '';
    replyLabel.append(
      el('div', { class: 'fw-800 fs-12 accent-text', text: `Replying to ${replyingTo.name}` }),
      el('div', { class: 'muted fs-11', text: replyingTo.text }));
    replyBar.style.display = '';
    setTimeout(() => composerInput.focus(), 100);
  }
  function cancelReply() { replyingTo = null; replyBar.style.display = 'none'; }
  rmReplyHandler = () => cancelReply();

  /* ---- sticker panel ---- */
  const packTabs = el('div', { class: 'pack-tabs' });
  const stickerGrid = el('div', { class: 'sticker-grid' });
  const stickerPanel = el('div', { class: 'sticker-panel', style: 'display:none' }, packTabs, stickerGrid);
  let packsLoaded = false;
  let allPacks = [];
  let currentPack = 0;

  async function loadPacks() {
    try {
      const res = await api.get('/stickers');
      allPacks = res.packs || [];
      packsLoaded = true;
      if (!allPacks.length) {
        stickerGrid.innerHTML = '<p class="muted center" style="padding:16px">No sticker packs configured.</p>';
        return;
      }
      packTabs.innerHTML = '';
      allPacks.forEach((pk, i) => {
        packTabs.append(el('button', { class: `pack-tab${i === currentPack ? ' active' : ''}`,
          text: pk.title,
          onclick(e) { currentPack = i; packTabs.querySelectorAll('.pack-tab').forEach(t => t.classList.remove('active')); e.currentTarget.classList.add('active'); showPack(i); }}));
      });
      showPack(0);
    } catch (e) { toast(e.message, 'error'); }
  }

  function showPack(idx) {
    stickerGrid.innerHTML = '';
    const pk = allPacks[idx];
    if (!pk) return;
    for (const s of pk.stickers || []) {
      stickerGrid.append(el('div', { class: 'sticker-cell',
        onclick() { sendSticker(s.id, pk.id); stickerPanel.style.display = 'none'; input.focus(); } },
        el('img', { src: s.url, loading: 'lazy', alt: s.id })));
    }
  }

  async function sendSticker(sid, pid) {
    try {
      haptic();
      const body = { sticker_id: sid, sticker_pack_id: pid };
      if (replyingTo) body.reply_to_message_id = replyingTo.id;
      const m = await api.post('/chat/global', body);
      appendMsg(m); lastTs = m.created_at; cancelReply(); scrollToBottom(true);
      api.post('/chat/global/read').catch(() => {});
    } catch (e) { toast(e.message, 'error'); }
  }

  /* ---- message rendering ---- */
  function appendMsg(m) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    renderRow(m, scroll, false);
  }

  function insertMsgAtTop(m) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    renderRow(m, scroll, true);
  }

  function renderRow(m, target, prepend) {
    const mine = m.user_id === store.me?.id;
    const prev = getLastMeta();
    const grouped = !prepend && prev && prev.user_id === m.user_id &&
      (new Date(m.created_at) - new Date(prev.created_at)) < GROUP_WINDOW_MS;

    const row = el('div', { class: `gmsg-row ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}`, 'data-mid': m.id });
    row.append(avatarEl(m, grouped));

    const col = el('div', { class: 'gmsg-col' });
    if (!mine && !grouped)
      col.append(el('div', { class: 'gmsg-name', text: displayName(m) }));

    // reply quote
    if (m.reply_preview) {
      const rp = m.reply_preview;
      const q = el('div', { class: 'reply-quote' },
        el('div', { class: 'reply-quote-name', text: rp.name || '?' }),
        el('div', { class: 'reply-quote-text',
          text: rp.unavailable ? 'Original message unavailable'
                : (rp.text || (rp.message_type === 'sticker' ? 'Sticker' : '')) }),
      );
      q.addEventListener('click', () => scrollToMessage(rp.id));
      col.append(q);
    }

    // sticker or text bubble
    if (m.message_type === 'sticker' && m.sticker_url) {
      col.append(el('img', { class: 'chat-sticker-img', src: m.sticker_url,
                             loading: 'lazy', alt: 'Sticker' }));
    } else {
      col.append(el('div', { class: 'gmsg-bubble', text: m.text || '' }));
    }

    col.append(el('div', { class: 'msg-time', style: mine ? 'text-align:right' : '',
                           text: fmtTime(m.created_at) }));
    row.append(col);

    const ph = scroll.querySelector('.empty-state');
    if (ph) ph.remove();
    if (prepend) scroll.prepend(row); else scroll.append(row);
    setLastMeta(m);
  }

  function scrollToMessage(mid) {
    const el_ = msgEls.get(mid) || scroll.querySelector(`[data-mid="${mid}"]`);
    if (el_) { el_.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    else toast('Original message unavailable');
  }

  let _last = null;
  function getLastMeta() { return _last; }
  function setLastMeta(m) { _last = m; }

  function avatarNode(m, grouped) {
    if (grouped) return el('span', { class: 'gavatar spacer' });
    if (m.photo_url) {
      const img = el('img', { class: 'gavatar', src: m.photo_url, loading: 'lazy',
                              referrerpolicy: 'no-referrer' });
      img.addEventListener('error', () => img.replaceWith(initialsAvatar(m)));
      return img;
    }
    return initialsAvatar(m);
  }
  function initialsAvatar(m) {
    return el('span', { class: 'gavatar',
      text: ((displayName(m))[0] || '?').toUpperCase() });
  }
  function displayName(m) {
    return m.name || (m.username ? '@' + m.username : `Player ${m.user_id}`);
  }

  /* ---- load / poll / older ---- */
  async function loadInitial() {
    try {
      const res = await api.get('/chat/global', { limit: 50 });
      scroll.innerHTML = '';
      if (!res.items.length) {
        scroll.append(el('div', { class: 'empty-state', style: 'margin:auto' },
          el('div', { class: 'es-icon' }, icon('chat')),
          el('h3', { text: 'Welcome to Global Chat!' }),
          el('p', { text: 'No messages yet. Say hi to start the conversation.' }),
        ));
        return;
      }
      for (const m of res.items) appendMsg(m);
      lastTs = res.items[res.items.length - 1].created_at;
      oldestTs = res.items[0].created_at;
      scrollToBottom(true);
    } catch (e) {
      scroll.innerHTML = '';
      scroll.append(errorState(e.message));
    }
  }

  function errorState(msg) {
    return el('div', { class: 'empty-state', style: 'margin:auto' },
      el('div', { class: 'es-icon' }, icon('x')),
      el('h3', { text: 'Could not load chat' }),
      el('p', { text: msg || '' }),
      el('button', { class: 'btn btn-primary mt-12',
        onclick: () => { scroll.innerHTML = ''; loadInitial(); }, text: 'Retry' }));
  }
  function spinnerDiv() {
    return el('div', { style: 'display:grid;place-items:center;padding:30px' },
      el('div', { class: 'spinner' }));
  }

  async function loadOlder(btn) {
    if (noMoreHistory || !oldestTs) { if (btn) btn.remove(); return; }
    btn.setAttribute('disabled', '');
    try {
      const older = await api.get('/chat/global', { before: oldestTs, limit: 40 });
      if (!older.items.length) { noMoreHistory = true; return; }
      const prevH = scroll.scrollHeight;
      for (const m of older.items.reverse()) insertMsgAtTop(m);
      oldestTs = older.items[0].created_at;
      scroll.scrollTop += scroll.scrollHeight - prevH;
      if (older.items.length < 40) noMoreHistory = true;
    } catch (e) { toast(e.message, 'error'); }
    finally { btn.removeAttribute('disabled'); }
  }

  const olderBtn = el('button', { class: 'btn btn-ghost btn-sm',
    text: 'Load earlier messages', onclick: e => loadOlder(e.currentTarget) });

  async function poll() {
    try {
      if (!lastTs) return;
      const fresh = await api.get('/chat/global', { after: lastTs, limit: 50 });
      if (!fresh.items.length) return;
      const nearBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 160;
      for (const m of fresh.items) appendMsg(m);
      lastTs = fresh.items[fresh.items.length - 1].created_at;
      if (nearBottom) scrollToBottom(true);
    } catch (_) {}
  }

  /* ---- presence ---- */
  async function heartbeatAndPresence() {
    try {
      await api.post('/chat/global/read');
      const r = await fetch(api_base_url + '/chat/global/presence',
        { headers: { Authorization: getAuthHeaderValue() } });
      if (r.ok) {
        const d = await r.json();
        onlineNum.textContent = `${d.online ?? 0} Online`;
      }
    } catch (_) {}
  }

  const api_base_url = '/api/v1';
  function getAuthHeaderValue() {
    const d = window.Telegram?.WebApp?.initData || '';
    return d ? `tma ${d}` : '';
  }

  /* ---- composer elements ---- */
  const input = el('input', { type: 'text', placeholder: 'Message…',
                              maxlength: String(CHAT_MAX) });
  const stickerBtn = el('button', { class: 'attach-btn' }, icon('sticker'));
  const sendBtn = el('button', { class: 'send-btn' }, icon('send'));
  const composer = el('div', { class: 'chat-composer' }, stickerBtn, input, sendBtn);

  async function doSend() {
    const text = input.value.trim().slice(0, CHAT_MAX);
    if (!text) return;
    input.value = '';
    haptic();
    try {
      sendBtn.setAttribute('disabled', '');
      const body = { text };
      if (replyingTo) body.reply_to_message_id = replyingTo.id;
      const m = await api.post('/chat/global', body);
      appendMsg(m); lastTs = m.created_at; scrollToBottom(true);
      api.post('/chat/global/read').catch(() => {});
    } catch (e) { toast(e.message, 'error'); input.value = text; }
    finally { sendBtn.removeAttribute('disabled'); input.focus(); }
  }

  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend(); }
  });
  sendBtn.addEventListener('click', doSend);
  input.addEventListener('input', () => {
    if (stickerPanel.style.display !== 'none') stickerPanel.style.display = 'none';
  });
  stickerBtn.addEventListener('click', () => {
    haptic();
    const vis = stickerPanel.style.display !== 'none';
    stickerPanel.style.display = vis ? 'none' : '';
    if (!vis) loadPacks();
    setTimeout(() => input.focus(), 100);
  });

  /* ---- assemble ---- */
  container.append(
    header,
    el('div', { class: 'center mb-8' }, olderBtn),
    el('div', { style: 'flex:1;display:flex;flex-direction:column;min-height:0' }, scroll),
    replyBar,
    stickerPanel,
    composer,
  );

  /* ---- init ---- */
  api.get('/meta').then(m => {
    CHAT_MAX = m.chat_max_message_length || 2000;
    input.setAttribute('maxlength', String(CHAT_MAX));
  }).catch(() => {});

  scroll.append(spinnerDiv());
  await loadInitial();
  api.post('/chat/global/read').catch(() => {});
  scrollToBottom(true);
  pollIv = setInterval(poll, 2500);
  presenceIv = setInterval(heartbeatAndPresence, 30000);
}
