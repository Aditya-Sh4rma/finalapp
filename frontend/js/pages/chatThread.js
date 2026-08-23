import { api } from '../api.js';
import { store } from '../store.js';
import { navigate, onCleanup } from '../router.js';
import { el, icon, fmt, toast, openSheet, rarityBadge, fmtTime } from '../ui.js';
import { haptic } from '../tg.js';

export async function render(container, params) {
  const convId = params.convId;
  let lastTs = null;
  let pollIv = null;
  onCleanup(() => pollIv && clearInterval(pollIv));

  const scroll = el('div', { class: 'chat-scroll' });
  const input = el('input', { type: 'text', placeholder: 'Message…', maxlength: '2000' });

  const attachBtn = el('button', { class: 'attach-btn', title: 'Share character' }, icon('image'));
  attachBtn.addEventListener('click', shareCharacter);

  const sendBtn = el('button', { class: 'send-btn' }, icon('send'));
  sendBtn.addEventListener('click', send);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });

  const composer = el('div', { class: 'chat-composer' }, attachBtn, input, sendBtn);

  container.append(
    el('button', { class: 'btn btn-ghost btn-sm mb-8', onclick: () => navigate('/chat') }, icon('back'), 'All chats'),
    el('div', { style: 'flex:1;display:flex;flex-direction:column;min-height:0' },
      scroll,
      composer,
    ),
  );

  async function load(initial = false) {
    try {
      const res = await api.get(`/chat/conversations/${convId}/messages`,
        lastTs && !initial ? { after: lastTs } : undefined);
      if (!res.items.length && initial) {
        scroll.append(el('p', { class: 'center muted fs-13', style: 'margin:auto', text: 'No messages yet. Say hi! 👋' }));
        return;
      }
      res.items.forEach((m) => appendMsg(m));
      if (res.items.length) {
        lastTs = res.items[res.items.length - 1].created_at;
        scrollToBottom();
      }
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  function appendMsg(m) {
    const mine = m.sender_id === store.me?.id;
    const bubble = el('div', { class: `msg-row ${mine ? 'mine' : ''}` });

    if (m.card) {
      bubble.append(el('a', {
        class: 'msg-card',
        href: `#/char/${m.card.character_id}`,
        onclick: (e) => { e.preventDefault(); navigate(`/char/${m.card.character_id}`); },
      },
        el('img', { src: m.card.img_url, loading: 'lazy' }),
        el('div', { class: 'mc-body' },
          el('div', { class: 'mc-nm', text: m.card.name }),
          rarityBadge(rname(m.card.rarity), remoji(m.card.rarity), rcolor(m.card.rarity)),
          el('div', { class: 'fs-10 muted mt-8', text: `ID #${m.card.character_id} · ${fmtTime(m.created_at)}` }),
        ),
      ));
    } else {
      bubble.append(el('div', {},
        el('div', { class: 'msg-bubble', text: m.text }),
        el('div', { class: 'msg-time', style: mine ? 'text-align:right' : '', text: fmtTime(m.created_at) }),
      ));
    }
    // remove placeholder "no messages"
    const ph = scroll.querySelector('p');
    if (ph) ph.remove();
    scroll.append(bubble);
  }

  async function send() {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    haptic();
    try {
      const m = await api.post(`/chat/conversations/${convId}/messages`, { text });
      appendMsg(m);
      lastTs = m.created_at;
      scrollToBottom();
    } catch (e) {
      toast(e.message, 'error');
      input.value = text;
    }
  }

  async function shareCharacter() {
    try {
      const res = await api.get('/harem', { sort: 'value', limit: 60 });
      const grid = el('div', { class: 'char-grid' });
      res.items.forEach((c) => {
        grid.append(el('div', {
          class: 'char-card',
          onclick: async () => {
            ov.close();
            try {
              const m = await api.post(`/chat/conversations/${convId}/messages`, { card_character_id: c.id });
              appendMsg(m);
              lastTs = m.created_at;
              scrollToBottom();
            } catch (e) { toast(e.message, 'error'); }
          },
        },
          el('div', { class: 'char-art rarity-ring', style: `--rc:${c.rarity_color}` },
            el('img', { src: c.img_url, loading: 'lazy' }),
            el('span', { class: 'count-chip', text: `x${c.owned}` })),
          el('div', { class: 'char-info' },
            el('div', { class: 'char-name', text: c.name }),
            el('div', { class: 'char-sub' },
              el('span', { text: `ID #${c.id}` }),
              el('span', { text: `${c.rarity_emoji}` })),
          ),
        ));
      });
      const content = el('div', {},
        el('div', { class: 'sheet-title', text: 'Share a character card' }),
        el('p', { class: 'sheet-sub', text: 'The recipient can tap it to view details.' }),
        grid,
      );
      var ov = openSheet(content);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  function scrollToBottom() {
    requestAnimationFrame(() => { scroll.scrollTop = scroll.scrollHeight; });
  }

  scroll.append(el('div', { class: 'skeleton', style: 'height:40px;width:60%;border-radius:14px' }));
  await load(true);
  scroll.innerHTML = '';
  await load(false).then(() => scrollToBottom());
  pollIv = setInterval(() => load(false), 2500);
}

/* local rarity helpers for cards */
const MAP = {
  1: ['Common', '🔵', '#5B8DEF'],
  2: ['Rare', '🟠', '#FF9E45'],
  3: ['Legendary', '🟡', '#FFD166'],
  4: ['Mythic', '💠', '#5EE7F7'],
  5: ['Astral', '🌌', '#B18CFF'],
  6: ['Seraphic', '🪽', '#FF9ECF'],
};
function rname(r) { return (MAP[r] || MAP[1])[0]; }
function remoji(r) { return (MAP[r] || MAP[1])[1]; }
function rcolor(r) { return (MAP[r] || MAP[1])[2]; }
