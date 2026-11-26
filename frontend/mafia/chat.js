import { el } from '../js/ui.js?v=20261126ad';
import { haptic } from '../js/tg.js?v=20261126ad';
import { playChatPop, playTap } from './sounds.js?v=20261126ad';

export function createChatPanel({ onSend, getChannels, getHeight }) {
  let active = 'day';
  let open = false;
  let unread = { day: 0, mafia: 0, ghost: 0 };
  let lastCounts = { day: 0, mafia: 0, ghost: 0 };

  const panel = el('div', { class: 'mf-chat' });
  const header = el('div', { class: 'mf-chat-head' });
  const tabsEl = el('div', { class: 'mf-chat-tabs' });
  const listEl = el('div', { class: 'mf-chat-list' });
  const inputRow = el('div', { class: 'mf-chat-input-row' });
  const input = el('input', {
    class: 'mf-chat-input',
    type: 'text',
    maxlength: '200',
    placeholder: 'Type a message...',
    autocomplete: 'off',
  });
  const sendBtn = el('button', { class: 'mf-chat-send', 'aria-label': 'Send' }, '➤');

  header.append(tabsEl);
  panel.append(header, listEl, inputRow);

  function channels() {
    return getChannels ? getChannels() : { day: true, mafia: false, ghost: false };
  }

  function renderTabs() {
    tabsEl.innerHTML = '';
    const avail = channels();

    const defs = [
      ['day', '☀️ Day'],
      ['mafia', '🔪 Mafia'],
      ['ghost', '👻 Ghost'],
    ];
    for (const [key, label] of defs) {
      if (!avail[key]) continue;
      const locked = key === 'day' && !avail.dayOpen;
      const tab = el('button', {
        class: 'mf-chat-tab' + (active === key ? ' active' : '') + (locked ? ' locked' : ''),
        onclick: () => {
          if (locked) return;
          playTap();
          active = key;
          unread[key] = 0;
          renderTabs();
          renderList();
        },
      },
        el('span', { text: label }),
        unread[key] > 0 && active !== key
          ? el('span', { class: 'mf-chat-badge', text: unread[key] > 9 ? '9+' : String(unread[key]) })
          : null,
        locked ? el('span', { class: 'mf-chat-lock', text: '🔒' }) : null,
      );
      tabsEl.append(tab);
    }

    const closeBtn = el('button', {
      class: 'mf-chat-close',
      'aria-label': 'Hide chat',
      onclick: () => {
        playTap();
        setOpen(false);
      },
    }, '▼');
    tabsEl.append(closeBtn);
  }

  function renderList() {
    const msgs = (state.messages[active] || []);
    listEl.innerHTML = '';
    if (!msgs.length) {
      listEl.append(el('div', { class: 'mf-chat-empty',
        text: active === 'mafia' ? 'Plot in silence... 🤫'
          : active === 'ghost' ? 'The dead whisper here... 👻'
          : 'Discuss and find the mafia! 💬' }));
    }
    for (const m of msgs.slice(-60)) {
      const mine = m.uid === state.myId;
      listEl.append(el('div', { class: `mf-msg${mine ? ' mine' : ''}` },
        el('span', { class: 'mf-msg-name', text: m.name }),
        el('span', { class: 'mf-msg-text', text: m.text }),
      ));
    }
    listEl.scrollTop = listEl.scrollHeight;
  }

  function renderInput() {
    inputRow.innerHTML = '';
    const avail = channels();
    const locked = active === 'day' && !avail.dayOpen;
    if (locked) {
      inputRow.append(el('div', { class: 'mf-chat-locked-note',
        text: 'Day chat opens during the day ☀️' }));
      return;
    }
    inputRow.append(input, sendBtn);
  }

  function send() {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    haptic('light');
    onSend(text, active);
  }
  sendBtn.addEventListener('click', send);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') send();
  });

  function setOpen(v) {
    open = v;
    panel.classList.toggle('mf-chat-open', open);
    if (open) {
      unread[active] = 0;
      renderTabs();
      renderList();
      renderInput();
      setTimeout(() => input.focus(), 250);
    }
  }

  function toggle() {
    setOpen(!open);
  }

  const state = {
    myId: null,
    messages: { day: [], mafia: [], ghost: [] },
  };

  function update(chatData, myId, availability) {
    state.myId = myId;
    const prev = state.messages;
    state.messages = {
      day: chatData.day || [],
      mafia: chatData.mafia || [],
      ghost: chatData.ghost || [],
    };
    state.avail = availability;
    getChannels = () => availability;

    for (const key of ['day', 'mafia', 'ghost']) {
      const now = state.messages[key].length;
      if (now > (prev[key]?.length || 0) && (!open || active !== key)) {
        unread[key] += now - (prev[key]?.length || 0);
        const latest = state.messages[key][state.messages[key].length - 1];
        if (latest && latest.uid !== myId) playChatPop();
      }
    }

    if (!(active in availability)) {
      const first = Object.keys(availability).find(k => availability[k] && k !== 'dayOpen');
      if (first) active = first;
    }

    if (open) {
      renderTabs();
      renderList();
      renderInput();
    } else {
      renderTabs();
    }
  }

  renderTabs();
  renderList();
  renderInput();

  return {
    el: panel,
    update,
    setOpen,
    toggle,
    get open() { return open; },
    get active() { return active; },
    get unreadTotal() {
      return (unread.day || 0) + (unread.mafia || 0) + (unread.ghost || 0);
    },
  };
}
