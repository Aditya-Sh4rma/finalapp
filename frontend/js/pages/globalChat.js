import { api } from '../api.js';
import { store } from '../store.js';
import { navigate, onCleanup } from '../router.js';
import { el, icon, fmtTime, toast } from '../ui.js';
import { haptic } from '../tg.js';

let CHAT_MAX = 2000;
const GROUP_WINDOW_MS = 3 * 60 * 1000; // group consecutive msgs by same author

export async function render(container) {
  let lastTs = null;      // newest cursor (polling)
  let oldestTs = null;    // oldest cursor (history paging)
  let pollIv = null;
  let noMoreHistory = false;
  const seen = new Set();

  onCleanup(() => pollIv && clearInterval(pollIv));

  /* ---------- header ---------- */
  const header = el('div', { class: 'row-between mb-8' },
    el('div', {},
      el('h2', { class: 'fs-18', text: '🌐 Global Chat' }),
      el('p', { class: 'muted fs-11 fw-700', id: 'gc-online-hint',
                text: 'community room · be kind ✦' }),
    ),
  );

  /* ---------- scroll area ---------- */
  const scroll = el('div', { class: 'chat-scroll' });

  async function loadInitial() {
    try {
      const items = (await api.get('/chat/global', { limit: 50 })).items;
      scroll.innerHTML = '';
      if (!items.length) {
        scroll.append(el('div', { class: 'empty-state', style: 'margin:auto' },
          el('div', { class: 'es-icon' }, icon('chat')),
          el('h3', { text: 'Welcome to Global Chat!' }),
          el('p', { text: 'No messages yet. Say hi to the community 👋' }),
        ));
        return;
      }
      items.forEach((m) => appendMsg(m));
      lastTs = items[items.length - 1].created_at;
      oldestTs = items[0].created_at;
      scrollToBottom();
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
      el('button', {
        class: 'btn btn-primary mt-12',
        onclick: () => { scroll.innerHTML=''; scroll.append(spinner()); loadInitial(); },
        text: 'Retry',
      }),
    );
  }

  function spinner() {
    return el('div', { style: 'display:grid;place-items:center;padding:30px' },
      el('div', { class: 'spinner' }));
  }

  /* ---------- history (load older) ---------- */
  async function loadOlder(btn) {
    if (noMoreHistory || !oldestTs) { btn && btn.remove(); return; }
    try {
      btn && btn.setAttribute('disabled', '');
      const older = (await api.get('/chat/global',
        { before: oldestTs, limit: 40 })).items;
      if (!older.length) { noMoreHistory = true; btn && btn.remove(); return; }
      const atTop = scroll.scrollTop < 40;
      for (const m of older.reverse()) insertMsgAtTop(m);
      oldestTs = older[0].created_at;
      if (!atTop) scroll.scrollTop += 10; // keep viewport stable-ish
      if (older.length < 40) noMoreHistory = true;
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      btn && btn.removeAttribute('disabled');
    }
  }

  const olderBtn = el('button', {
    class: 'btn btn-ghost btn-sm',
    onclick: () => loadOlder(olderBtn),
    text: 'Load earlier messages',
  });
  olderBtn.addEventListener('click', () => loadOlder(olderBtn));

  /* ---------- polling ---------- */
  async function poll() {
    try {
      if (!lastTs) return;
      const fresh = (await api.get('/chat/global', { after: lastTs, limit: 50 })).items;
      if (fresh.length) {
        const nearBottom = scroll.scrollHeight - scroll.scrollTop -
                           scroll.clientHeight < 160;
        fresh.forEach((m) => appendMsg(m));
        lastTs = fresh[fresh.length - 1].created_at;
        if (nearBottom || fresh.some((m) => m.user_id === store.me?.id)) {
          scrollToBottom();
          api.post('/chat/global/read').catch(() => {});
        }
      }
    } catch (_) { /* transient network errors are silently retried */ }
  }

  /* ---------- message rendering ---------- */
  function appendMsg(m) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    const mine = m.user_id === store.me?.id;

    // compact grouping: same author within window
    const prev = lastMsgMeta();
    const grouped = prev && prev.user_id === m.user_id &&
      (new Date(m.created_at) - new Date(prev.created_at)) < GROUP_WINDOW_MS;

    const row = el('div', { class: `gmsg-row ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}` });

    if (!mine) {
      row.append(avatarNode(m, grouped));
    }

    const col = el('div', { class: 'gmsg-col' });
    if (!mine && !grouped) {
      col.append(el('div', { class: 'gmsg-name', text: displayName(m) }));
    }
    const bubble = el('div', { class: 'gmsg-bubble', text: m.text });
    col.append(bubble);
    col.append(el('div', {
      class: 'msg-time',
      style: mine ? 'text-align:right' : '',
      text: fmtTime(m.created_at),
    }));

    row.append(col);
    scroll.append(row);
    setLastMeta(m);
  }

  function insertMsgAtTop(m) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    const mine = m.user_id === store.me?.id;
    const row = el('div', { class: `gmsg-row ${mine ? 'mine' : ''}` });
    if (!mine) row.append(avatarNode(m, false));
    const col = el('div', { class: 'gmsg-col' });
    if (!mine) col.append(el('div', { class: 'gmsg-name', text: displayName(m) }));
    col.append(el('div', { class: 'gmsg-bubble', text: m.text }));
    col.append(el('div', { class: 'msg-time', text: fmtTime(m.created_at) }));
    row.append(col);
    scroll.prepend(row);
  }

  let _last = null;
  function lastMsgMeta() { return _last; }
  function setLastMeta(m) { _last = m; }

  function avatarNode(m, grouped) {
    if (grouped) return el('span', { class: 'gavatar spacer' });

    // Real Telegram profile photo via token-gated backend proxy
    // (cached server-side; browser caches 1h). Initials fallback on error.
    const tok = store.me?.avatar_token || '';
    const img = el('img', {
      class: 'gavatar',
      src: `/api/v1/users/${m.user_id}/avatar?t=${tok}`,
      loading: 'lazy',
      alt: '',
      referrerpolicy: 'no-referrer',
    });
    let retries = 0;
    img.addEventListener('error', () => {
      // Backend may still be fetching from Telegram's flaky CDN - retry a
      // couple of times with backoff before falling back to initials.
      if (retries < 3) {
        retries += 1;
        setTimeout(() => {
          img.src = `/api/v1/users/${m.user_id}/avatar?t=${tok}&r=${retries}`;
        }, 15000 * retries);
      } else {
        img.replaceWith(initialAvatar(m));
      }
    });
    return img;
  }

  function initialAvatar(m) {
    return el('span', {
      class: 'gavatar',
      text: ((displayName(m))[0] || '?').toUpperCase(),
    });
  }

  function displayName(m) {
    return m.name || (m.username ? '@' + m.username : `Player ${m.user_id}`);
  }

  function scrollToBottom() {
    requestAnimationFrame(() => { scroll.scrollTop = scroll.scrollHeight; });
  }

  /* ---------- composer ---------- */
  const input = el('input', {
    type: 'text',
    placeholder: 'Message the community…',
    maxlength: String(CHAT_MAX),
  });
  const sendBtn = el('button', { class: 'send-btn', title: 'Send' }, icon('send'));
  sendBtn.addEventListener('click', send);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });

  const composer = el('div', { class: 'chat-composer' }, input, sendBtn);

  async function send() {
    const text = input.value.trim().slice(0, CHAT_MAX);
    if (!text) return;
    input.value = '';
    haptic();
    try {
      sendBtn.setAttribute('disabled', '');
      const m = await api.post('/chat/global', { text });
      appendMsg(m);
      lastTs = m.created_at;
      scrollToBottom();
      api.post('/chat/global/read').catch(() => {});
    } catch (e) {
      toast(e.message, 'error');
      input.value = text;
    } finally {
      sendBtn.removeAttribute('disabled');
    }
  }

  /* ---------- assemble ---------- */
  container.append(
    header,
    el('div', { class: 'center mb-8' }, olderBtn),
    el('div', { style: 'flex:1;display:flex;flex-direction:column;min-height:0' }, scroll),
    composer,
  );

  api.get('/meta').then((m) => {
    CHAT_MAX = m.chat_max_message_length || 2000;
    input.setAttribute('maxlength', String(CHAT_MAX));
  }).catch(() => {});

  scroll.append(el('div', { style: 'display:grid;place-items:center;padding:30px' },
    el('div', { class: 'spinner' })));

  await loadInitial();
  api.post('/chat/global/read').then(() => store.refreshMe()).catch(() => {});
  scrollToBottom();
  pollIv = setInterval(poll, 2500);
}
