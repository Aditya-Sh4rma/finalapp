import { api } from '../api.js';
import { store } from '../store.js';
import { navigate, onCleanup } from '../router.js';
import {
  el, icon, fmt, toast, openSheet, rarityBadge, fmtTime,
  artImg, buildCharArt, avatarEl,
} from '../ui.js';
import { haptic } from '../tg.js';

/* rarity helpers for embedded cards */
const RMAP = {
  1: ['Common', '🔵', '#5B8DEF'],
  2: ['Rare', '🟠', '#FF9E45'],
  3: ['Legendary', '🟡', '#FFD166'],
  4: ['Mythic', '💠', '#5EE7F7'],
  5: ['Astral', '🌌', '#B18CFF'],
  6: ['Seraphic', '🪽', '#FF9ECF'],
};
const rname = (r) => (RMAP[r] || RMAP[1])[0];
const remoji = (r) => (RMAP[r] || RMAP[1])[1];
const rcolor = (r) => (RMAP[r] || RMAP[1])[2];

export async function render(container, params) {
  const convId = params.convId;
  let lastTs = null;
  let pollIv = null;
  let PEER_ID = null;
  let CHAT_MAX = 2000;
  const msgNodes = new Map(); // msg id -> dom node

  onCleanup(() => pollIv && clearInterval(pollIv));

  /* ---------- chrome ---------- */
  const scroll = el('div', { class: 'chat-scroll' });
  const input = el('input', { type: 'text', placeholder: 'Message…', maxlength: String(CHAT_MAX) });

  const tradeBtn = el('button', { class: 'attach-btn', title: 'Send trade offer', style: 'color:#B18CFF' },
    icon('swap'));
  const attachBtn = el('button', { class: 'attach-btn', title: 'Share character' }, icon('image'));
  const sendBtn = el('button', { class: 'send-btn' }, icon('send'));

  tradeBtn.addEventListener('click', () => { haptic(); openTradeSheet(); });
  attachBtn.addEventListener('click', shareCharacter);
  sendBtn.addEventListener('click', send);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });

  const composer = el('div', { class: 'chat-composer' }, tradeBtn, attachBtn, input, sendBtn);

  container.append(
    el('button', { class: 'btn btn-ghost btn-sm mb-8', onclick: () => navigate('/chat') }, icon('back'), 'All chats'),
    el('div', { style: 'flex:1;display:flex;flex-direction:column;min-height:0' }, scroll, composer),
  );

  api.get('/meta').then((m) => {
    CHAT_MAX = m.chat_max_message_length || 2000;
    input.setAttribute('maxlength', String(CHAT_MAX));
  }).catch(() => {});

  api.get('/chat/conversations').then((res) => {
    const mine = res.items.find((c) => c.id === convId);
    if (mine) PEER_ID = mine.peer_id;
  }).catch(() => {});

  /* ---------- messaging ---------- */
  async function load(initial = false) {
    try {
      const q = (!initial && lastTs) ? { after: lastTs } : undefined;
      const res = await api.get(`/chat/conversations/${convId}/messages`, q);
      if (initial) {
        scroll.innerHTML = '';
        if (!res.items.length) {
          scroll.append(el('p', {
            class: 'center muted fs-13',
            style: 'margin:auto',
            text: 'No messages yet — say hi! 👋 (or tap ⇄ to propose a trade)',
          }));
          return;
        }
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
    if (msgNodes.has(m.id)) return;
    const ph = scroll.querySelector('p.center');
    if (ph) ph.remove();

    const node = m.trade ? tradeBubble(m) : textOrCardBubble(m);
    msgNodes.set(m.id, node);
    scroll.append(node);
  }

  function textOrCardBubble(m) {
    const mine = m.sender_id === store.me?.id;
    const bubble = el('div', { class: `msg-row ${mine ? 'mine' : ''}` });

    if (m.card) {
      bubble.append(el('a', {
        class: 'msg-card',
        href: `#/char/${m.card.character_id}`,
        onclick: (e) => { e.preventDefault(); navigate(`/char/${m.card.character_id}`); },
      },
        artImg({ ...m.card, rarity_color: rcolor(m.card.rarity) }),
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
    return bubble;
  }

  function tradeBubble(m) {
    const t = m.trade;
    const mine = m.sender_id === store.me?.id;
    const iAmInitiator = t.initiator_id === store.me?.id;

    const wrap = el('div', { class: `msg-row ${mine ? 'mine' : ''}` });
    const card = el('div', { class: 'trade-chat-card' });

    const redraw = () => {
      card.innerHTML = '';
      card.append(
        el('div', { class: 'row-between' },
          el('span', { class: 'fw-800 fs-13', text: `🤝 Trade #${t.trade_id}` }),
          statusPill(t.status),
        ),
        sideRow('From', t.offered, t.offered_coins),
        sideRow('For', t.requested, t.requested_coins),
        actions(),
      );
    };

    function statusPill(s) {
      const cls = { pending: 'st-active', completed: 'st-sold', declined: 'st-cancelled',
                    cancelled: 'st-cancelled', expired: 'st-ended_unsold' }[s] || '';
      return el('span', { class: `status-pill ${cls}`, 'data-status': s,
                           text: (s || '').toUpperCase() });
    }

    function sideRow(label, items, coins) {
      const box = el('div', { class: 'tcc-side' },
        el('div', { class: 'side-label', text: label }));
      items.forEach((it) => {
        const chd = it.character ? { ...it.character, rarity_color: rcolor(it.character.rarity) } : null;
        box.append(el('div', { class: 'titem' },
          chd ? artImg(chd, '', 'width:24px;height:30px;border-radius:6px;object-fit:cover') : null,
          el('span', { html: `${chd ? chd.name : '#' + it.character_id} <b class="cyan-text">×${it.quantity}</b>` }),
        ));
      });
      if (coins > 0) box.append(el('span', { class: 'coin-offer', text: `${fmt(coins)} coins` }));
      return box;
    }

    function actions() {
      if (t.status !== 'pending') return el('p', { class: 'muted fs-11 center mt-8', text: `Trade ${t.status}.` });
      const row = el('div', { class: 'row mt-8' });
      const act = async (action) => {
        try {
          haptic(action === 'accept' ? 'success' : 'light');
          await api.post(`/trades/${t.trade_id}/${action}`);
          t.status = action === 'accept' ? 'completed'
            : action === 'decline' ? 'declined' : 'cancelled';
          toast(`Trade ${t.status}`, action === 'accept' ? 'success' : '');
          store.refreshMe();
          redraw();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
      if (iAmInitiator) {
        row.append(el('button', {
          class: 'btn btn-danger grow btn-sm', onclick: () => act('cancel'),
        }, icon('x'), 'Cancel Offer'));
      } else {
        row.append(
          el('button', { class: 'btn btn-success grow btn-sm', onclick: () => act('accept') },
            icon('check'), 'Accept'),
          el('button', { class: 'btn btn-danger btn-sm', onclick: () => act('decline') },
            icon('x'), 'Decline'),
        );
      }
      return row;
    }

    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      navigate('/trades');
    });
    redraw();
    wrap.append(card);
    return wrap;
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

  function scrollToBottom() {
    requestAnimationFrame(() => { scroll.scrollTop = scroll.scrollHeight; });
  }

  /* ---------- share character card ---------- */
  async function shareCharacter() {
    try {
      const res = await api.get('/harem', { sort: 'value', limit: 60 });
      const grid = el('div', { class: 'char-grid' });
      res.items.forEach((c) => {
        const art = buildCharArt(c);
        art.append(el('span', { class: 'count-chip', text: `x${c.owned}` }));
        grid.append(el('div', {
          class: 'char-card',
          onclick: async () => {
            ov.close();
            try {
              const m = await api.post(`/chat/conversations/${convId}/messages`,
                { card_character_id: c.id });
              appendMsg(m);
              lastTs = m.created_at;
              scrollToBottom();
            } catch (e) { toast(e.message, 'error'); }
          },
        }, art,
          el('div', { class: 'char-info' },
            el('div', { class: 'char-name', text: c.name }),
            el('div', { class: 'char-sub' },
              el('span', { text: `ID #${c.id}` }),
              el('span', { text: `${c.rarity_emoji}` })),
          ),
        ));
      });
      const ov = openSheet(el('div', {},
        el('div', { class: 'sheet-title', text: 'Share a character card' }),
        el('p', { class: 'sheet-sub', text: 'The recipient can tap it to view details.' }),
        grid,
      ));
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  /* ---------- trade-from-chat ---------- */
  async function pickOffered(onPick, excludeList) {
    try {
      const res = await api.get('/harem', { sort: 'value', limit: 60 });
      renderPickSheet(res.items.filter((c) => c.available > 0), onPick, excludeList,
        (c) => c.available - countPicked(excludeList, c.id));
    } catch (e) { toast(e.message, 'error'); }
  }

  function countPicked(list, cid) {
    return (list || []).filter((p) => p.character_id === cid)
      .reduce((s, p) => s + p.quantity, 0);
  }

  function renderPickSheet(items, onPick, excludeList, leftFn) {
    const grid = el('div', { class: 'char-grid' });
    if (!items.length) {
      grid.append(el('p', { class: 'muted center', text: 'Nothing available' }));
    }
    items.forEach((c) => {
      const left = Math.max(0, leftFn(c));
      const art = buildCharArt(c);
      art.append(el('span', { class: 'count-chip', text: `x${left}` }));
      grid.append(el('div', {
        class: 'char-card',
        style: left === 0 ? 'opacity:.4;pointer-events:none' : '',
        onclick: () => { ov.close(); onPick(c); },
      }, art,
        el('div', { class: 'char-info' },
          el('div', { class: 'char-name', text: c.name }),
          el('div', { class: 'char-sub' },
            el('span', { text: `ID #${c.id}` }),
            el('span', { text: `${c.rarity_emoji} ${c.rarity_name}` })),
        ),
      ));
    });
    var ov = openSheet(el('div', {},
      el('div', { class: 'sheet-title', text: 'Pick a character' }),
      grid,
    ));
  }

  function pickRequested(onPick, excludeList) {
    const searchBar = el('div', { class: 'search-bar mb-12' }, icon('search'),
      el('input', { placeholder: 'Search name or exact ID…' }));
    const grid = el('div', { class: 'char-grid' });
    const inp = searchBar.querySelector('input');
    let deb;
    inp.addEventListener('input', () => {
      clearTimeout(deb);
      deb = setTimeout(async () => {
        const q = inp.value.trim();
        if (!q) { grid.innerHTML = ''; return; }
        try {
          const res = await api.get('/characters', { q, limit: 24 });
          grid.innerHTML = '';
          res.items.forEach((c) => {
            const extra = countPicked(excludeList, c.id);
            const art = buildCharArt(c);
            grid.append(el('div', {
              class: 'char-card',
              onclick: () => { ov.close(); onPick({ ...c, available: 99 - extra }); },
            }, art,
              el('div', { class: 'char-info' },
                el('div', { class: 'char-name', text: c.name }),
                el('div', { class: 'char-sub' },
                  el('span', { text: `ID #${c.id}` }),
                  el('span', { text: `${c.rarity_emoji} ${c.rarity_name}` })),
              ),
            ));
          });
        } catch (e) { toast(e.message, 'error'); }
      }, 300);
    });
    var ov = openSheet(el('div', {},
      el('div', { class: 'sheet-title', text: 'Request a character' }),
      el('p', { class: 'sheet-sub', text: 'Availability is verified when they accept.' }),
      searchBar, grid,
    ));
  }

  function openTradeSheet() {
    if (PEER_ID == null) return toast('Loading chat info… try again in a second', 'error');

    const offered = [];
    const wanted = [];
    let offeredCoins = 0;
    let wantedCoins = 0;

    const peerName = (PEER_ID && PEER_ID) || '';
    const offerSlot = el('div', { class: 'picked-items' });
    const wantSlot = el('div', { class: 'picked-items' });

    const offerCoinsInput = el('input', { type: 'number', min: '0', placeholder: '0', inputmode: 'numeric' });
    const wantCoinsInput = el('input', { type: 'number', min: '0', placeholder: '0', inputmode: 'numeric' });
    offerCoinsInput.addEventListener('input', () => { offeredCoins = parseInt(offerCoinsInput.value, 10) || 0; });
    wantCoinsInput.addEventListener('input', () => { wantedCoins = parseInt(wantCoinsInput.value, 10) || 0; });

    const slotRow = (p, onRemove) => {
      const c = p.character;
      return el('div', { class: 'pick-slot' },
        c ? artImg({ ...c, rarity_color: rcolor(c.rarity) }, '',
          'width:26px;height:34px;border-radius:7px;object-fit:cover') : null,
        el('span', { class: 'grow', html: `${c ? c.name : '#' + p.character_id} <b class="cyan-text">×${p.quantity}</b>` }),
        el('span', { class: 'rm', onclick: onRemove }, icon('x')),
      );
    };

    function redrawSlots() {
      offerSlot.innerHTML = '';
      offered.forEach((p, i) =>
        offerSlot.append(slotRow(p, () => { offered.splice(i, 1); redrawSlots(); })));
      if (!offered.length) offerSlot.append(el('span', { class: 'muted fs-12', text: 'Nothing yet.' }));
      wantSlot.innerHTML = '';
      wanted.forEach((p, i) =>
        wantSlot.append(slotRow(p, () => { wanted.splice(i, 1); redrawSlots(); })));
      if (!wanted.length) wantSlot.append(el('span', { class: 'muted fs-12', text: 'What do you want back?' }));
    }

    const addOfferBtn = el('button', { class: 'btn btn-ghost btn-sm' }, icon('plus'), 'Your character');
    addOfferBtn.addEventListener('click', () => pickOffered((c) => {
      const entry = offered.find((p) => p.character_id === c.id);
      if (entry) {
        if (entry.quantity >= c.available) return toast(`Only ${c.available} available`, 'error');
        entry.quantity += 1;
      } else {
        offered.push({ character_id: c.id, quantity: 1, character: c });
      }
      redrawSlots();
    }, offered));

    const addWantBtn = el('button', { class: 'btn btn-ghost btn-sm' }, icon('plus'), 'Their character');
    addWantBtn.addEventListener('click', () => pickRequested((c) => {
      const entry = wanted.find((p) => p.character_id === c.id);
      if (entry) entry.quantity += 1;
      else wanted.push({ character_id: c.id, quantity: 1, character: c });
      redrawSlots();
    }, wanted));

    const sendTradeBtn = el('button', {
      class: 'btn btn-primary btn-block mt-16',
      onclick: async () => {
        if (!offered.length && offeredCoins <= 0) return toast('You must offer something', 'error');
        if (!wanted.length && wantedCoins <= 0) return toast('You must request something', 'error');
        try {
          haptic('success');
          sendTradeBtn.setAttribute('disabled', '');
          const tr = await api.post('/trades', {
            partner_id: Number(PEER_ID),
            offered: offered.map((p) => ({ character_id: p.character_id, quantity: p.quantity })),
            requested: wanted.map((p) => ({ character_id: p.character_id, quantity: p.quantity })),
            offered_coins: offeredCoins,
            requested_coins: wantedCoins,
          });
          const m = await api.post(`/chat/conversations/${convId}/messages`, { trade_id: tr.id });
          appendMsg(m);
          lastTs = m.created_at;
          scrollToBottom();
          toast('Trade offer sent ✈️', 'success');
          ov.close();
        } catch (e) {
          toast(e.message, 'error');
          sendTradeBtn.removeAttribute('disabled');
        }
      },
    }, icon('swap'), 'Send Trade Offer');

    const ov = openSheet(el('div', {},
      el('div', { class: 'sheet-title', text: 'Propose a Trade' }),
      el('p', { class: 'sheet-sub', text: 'Offer is locked & escrowed until they respond. You stay in this chat.' }),

      el('div', { class: 'form-label', text: 'You give' }),
      offerSlot, addOfferBtn,
      (() => {
        const w = el('div', { class: 'input-affix mt-8', style: 'max-width:220px' }, offerCoinsInput);
        w.append(el('span', { class: 'affix', text: 'coins' }));
        return w;
      })(),

      el('div', { class: 'form-label mt-16', text: 'You want' }),
      wantSlot, addWantBtn,
      (() => {
        const w = el('div', { class: 'input-affix mt-8', style: 'max-width:220px' }, wantCoinsInput);
        w.append(el('span', { class: 'affix', text: 'coins' }));
        return w;
      })(),

      sendTradeBtn,
    ));

    redrawSlots();
  }

  /* ---------- boot ---------- */
  const skel = el('div', { class: 'skeleton', style: 'height:40px;width:60%;border-radius:14px' });
  scroll.append(skel);
  await load(true);
  skel.remove();
  scrollToBottom();
  pollIv = setInterval(() => load(false), 2500);
}
