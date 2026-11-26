import { api } from './api.js?v=20261126af';
import { el, icon, openSheet, toast, avatarEl } from './ui.js?v=20261126af';
import { haptic } from './tg.js?v=20261126af';
import { idText } from './usernames.js?v=20261126af';

const MAX_INVITES = 20;

function playerName(u) {
  return u.name || u.display_name || u.first_name || `Player ${u.id}`;
}

function closeButton() {
  return el('button', {
    class: 'rm-modal-close',
    type: 'button',
    'aria-label': 'Close',
  }, icon('x'));
}

export function createInvitePicker({ onChange = null } = {}) {
  const selected = new Map();
  const chips = el('div', { class: 'rm-invite-chips', hidden: true });
  const results = el('div', { class: 'rm-invite-results' });
  const input = el('input', {
    type: 'search',
    placeholder: 'Search friends…',
    autocomplete: 'off',
    autocapitalize: 'none',
    spellcheck: 'false',
    'aria-label': 'Search friends to invite',
  });
  const clearBtn = el('button', {
    class: 'rm-invite-clear', type: 'button', 'aria-label': 'Clear search', hidden: true,
  }, icon('x'));
  const searchWrap = el('div', { class: 'rm-invite-search' },
    icon('search'), input, clearBtn);
  let seq = 0;
  let timer = null;

  function paintChips() {
    chips.innerHTML = '';
    chips.hidden = selected.size === 0;
    for (const player of selected.values()) {
      chips.append(el('span', { class: 'rm-chip' },
        el('span', { class: 'rm-chip-name', text: player.name }),
        el('button', {
          class: 'rm-chip-x',
          type: 'button',
          'aria-label': `Remove ${player.name}`,
          onclick() {
            selected.delete(player.id);
            paintChips();
          },
        }, icon('x'))));
    }
    onChange?.(selected.size);
  }

  function addPlayer(u) {
    if (selected.size >= MAX_INVITES) {
      toast(`You can invite up to ${MAX_INVITES} friends`, 'error');
      return;
    }
    selected.set(u.id, { id: u.id, name: playerName(u) });
    paintChips();
    input.value = '';
    clearBtn.hidden = true;
    showHint();
    haptic('light');
    setTimeout(() => input.focus(), 30);
  }

  const hint = el('div', { class: 'rm-invite-hint' },
    el('span', { class: 'rm-invite-hint-title', text: 'Find your friends' }),
    el('span', { class: 'rm-invite-hint-sub', text: 'Search by name or @username' }));

  function showHint() {
    results.replaceChildren(hint);
  }
  showHint();

  function renderResults(items) {
    results.innerHTML = '';
    const fresh = items.filter((u) => !selected.has(u.id));
    if (!fresh.length) {
      results.append(el('div', { class: 'rm-invite-note', text: 'No players found' }));
      return;
    }
    for (const u of fresh.slice(0, 8)) {
      const username = String(u.username || '').replace(/^@/, '');
      results.append(el('button', {
        class: 'rm-invite-result',
        type: 'button',
        onclick: () => addPlayer(u),
      },
        avatarEl(playerName(u), u.photo_url || null, 36),
        el('span', { class: 'rm-invite-result-main' },
          el('span', { class: 'rm-invite-result-name', text: playerName(u) }),
          el('span', { class: 'rm-invite-result-id',
            text: username ? `@${username}` : idText(u.id) })),
        el('span', { class: 'rm-invite-add', 'aria-hidden': 'true' }, icon('plus'))));
    }
  }

  async function search() {
    clearBtn.hidden = !input.value;
    const q = input.value.trim();
    if (q.length < 2) {
      showHint();
      return;
    }
    const mine = ++seq;
    results.innerHTML = '';
    results.append(el('div', { class: 'rm-invite-note', text: 'Searching…' }));
    try {
      const res = await api.get('/users/search', { q, limit: 8 });
      if (mine !== seq) return;
      renderResults(res.items || []);
    } catch (e) {
      if (mine !== seq) return;
      results.innerHTML = '';
      results.append(el('div', { class: 'rm-invite-note', text: e.message || 'Search failed' }));
    }
  }

  input.addEventListener('input', () => {
    clearBtn.hidden = !input.value;
    clearTimeout(timer);
    timer = setTimeout(search, 260);
  });

  clearBtn.addEventListener('click', () => {
    input.value = '';
    clearBtn.hidden = true;
    clearTimeout(timer);
    showHint();
    input.focus();
  });

  return {
    node: el('div', { class: 'rm-invite-picker' }, chips, searchWrap, results),
    ids: () => [...selected.keys()],
    count: () => selected.size,
    clear() {
      selected.clear();
      paintChips();
      input.value = '';
      clearBtn.hidden = true;
      showHint();
    },
    focus() {
      setTimeout(() => input.focus(), 80);
    },
  };
}

export function openCreateRoom({ onCreated = null } = {}) {
  const nameInput = el('input', {
    class: 'rm-field-input',
    type: 'text',
    maxlength: '40',
    placeholder: 'e.g. Late Night',
    autocomplete: 'off',
    'aria-label': 'Room name',
  });
  const picker = createInvitePicker();
  const errorEl = el('div', { class: 'rm-modal-error', role: 'alert', hidden: true });
  const submitLabel = el('span', { text: 'Create Room' });
  const submitBtn = el('button', {
    class: 'rm-modal-primary',
    type: 'button',
  }, icon('plus-circle'), submitLabel);

  const closeBtn = closeButton();
  const content = el('div', { class: 'rm-modal' },
    el('div', { class: 'rm-modal-head' },
      el('h2', { class: 'rm-modal-title', text: 'Create Music Room' }),
      closeBtn),
    el('label', { class: 'rm-field-label', text: 'Room name' }),
    el('div', { class: 'rm-field' }, nameInput),
    el('p', {
      class: 'rm-private-hint',
      text: 'Only people with the room code or an invite can join.',
    }),
    el('span', { class: 'rm-field-label', text: 'Invite friends' }),
    picker.node,
    errorEl,
    submitBtn,
  );

  const ov = openSheet(content, { sheetClass: 'rm-modal-sheet' });
  if (!ov) return;
  /* Music room pages are fixed at z-index 100 and mount after #overlay-root,
     so lift this sheet above them. */
  ov.style.zIndex = '150';
  closeBtn.onclick = () => ov.close();
  setTimeout(() => nameInput.focus(), 260);

  let busy = false;
  submitBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    errorEl.hidden = true;
    submitBtn.disabled = true;
    submitBtn.classList.add('is-busy');
    submitLabel.textContent = 'Creating…';
    haptic('medium');
    try {
      const res = await api.post('/music/rooms', {
        name: nameInput.value.trim(),
        invite_ids: picker.ids(),
      }, { timeout: 15000 });
      haptic('success');
      ov.close();
      if (onCreated) onCreated(res);
    } catch (e) {
      errorEl.textContent = e.message || 'Could not create room';
      errorEl.hidden = false;
      haptic('error');
    } finally {
      busy = false;
      submitBtn.disabled = false;
      submitBtn.classList.remove('is-busy');
      submitLabel.textContent = 'Create Room';
    }
  });
}

export function openInviteSheet({ roomId, roomName = 'Music Room', onSent = null } = {}) {
  if (!roomId) return;
  let submitBtn = null;
  const picker = createInvitePicker({
    onChange: (n) => {
      if (!submitBtn) return;
      submitBtn.disabled = n === 0;
      submitBtn.classList.toggle('is-empty', n === 0);
    },
  });
  const errorEl = el('div', { class: 'rm-modal-error', role: 'alert', hidden: true });
  const submitLabel = el('span', { text: 'Send invites' });
  submitBtn = el('button', { class: 'rm-modal-primary', type: 'button' },
    icon('user-plus'), submitLabel);
  submitBtn.disabled = picker.count() === 0;
  submitBtn.classList.toggle('is-empty', picker.count() === 0);
  const closeBtn = closeButton();

  const content = el('div', { class: 'rm-modal' },
    el('div', { class: 'rm-modal-head' },
      el('div', { class: 'rm-modal-heading' },
        el('span', { class: 'rm-modal-icon' }, icon('user-plus')),
        el('div', {},
          el('h2', { class: 'rm-modal-title', text: 'Invite friends' }),
          el('p', { class: 'rm-modal-sub', text: roomName }))),
      closeBtn),
    picker.node,
    errorEl,
    submitBtn,
  );

  const ov = openSheet(content, { sheetClass: 'rm-modal-sheet' });
  if (!ov) return;
  /* Above the fixed music room page (z-index 100). */
  ov.style.zIndex = '150';
  closeBtn.onclick = () => ov.close();
  picker.focus();

  let busy = false;
  submitBtn.addEventListener('click', async () => {
    if (busy) return;
    const ids = picker.ids();
    if (!ids.length) {
      errorEl.textContent = 'Choose at least one friend';
      errorEl.hidden = false;
      return;
    }
    busy = true;
    errorEl.hidden = true;
    submitBtn.disabled = true;
    submitBtn.classList.add('is-busy');
    submitLabel.textContent = 'Sending…';
    haptic('medium');
    try {
      const res = await api.post(`/music/rooms/${roomId}/invite`,
        { user_ids: ids }, { timeout: 15000 });
      haptic('success');
      const count = res.count || ids.length;
      toast(count === 1 ? 'Invite sent' : `${count} invites sent`);
      ov.close();
      if (onSent) setTimeout(() => onSent(res), 220);
    } catch (e) {
      errorEl.textContent = e.message || 'Could not send invites';
      errorEl.hidden = false;
      haptic('error');
    } finally {
      busy = false;
      submitBtn.disabled = picker.count() === 0;
      submitBtn.classList.remove('is-busy');
      submitLabel.textContent = 'Send invites';
    }
  });
}

export function openJoinRoom({ onJoined = null } = {}) {
  const codeInput = el('input', {
    class: 'rm-field-input rm-code-input',
    type: 'text',
    maxlength: '6',
    placeholder: 'ABC12',
    autocomplete: 'off',
    autocapitalize: 'characters',
    spellcheck: 'false',
    'aria-label': 'Room code',
  });
  const errorEl = el('div', { class: 'rm-modal-error', role: 'alert', hidden: true });
  const submitLabel = el('span', { text: 'Join Room' });
  const submitBtn = el('button', {
    class: 'rm-modal-primary',
    type: 'button',
  }, icon('key-round'), submitLabel);
  const closeBtn = closeButton();

  const content = el('div', { class: 'rm-modal' },
    el('div', { class: 'rm-modal-head' },
      el('div', {},
        el('h2', { class: 'rm-modal-title', text: 'Join a room' }),
        el('p', { class: 'rm-modal-sub', text: 'Enter the code shared by the host.' })),
      closeBtn),
    el('span', { class: 'rm-field-label', text: 'Room code' }),
    el('div', { class: 'rm-field' }, codeInput),
    errorEl,
    submitBtn,
  );

  const ov = openSheet(content, { sheetClass: 'rm-modal-sheet' });
  if (!ov) return;
  /* Above the fixed music room page (z-index 100). */
  ov.style.zIndex = '150';
  closeBtn.onclick = () => ov.close();
  setTimeout(() => codeInput.focus(), 260);

  codeInput.addEventListener('input', () => {
    const upper = codeInput.value.toUpperCase();
    if (codeInput.value !== upper) codeInput.value = upper;
  });

  let busy = false;
  async function submit() {
    if (busy) return;
    const code = codeInput.value.trim().toUpperCase();
    if (!code) {
      errorEl.textContent = 'Enter a room code';
      errorEl.hidden = false;
      codeInput.focus();
      return;
    }
    busy = true;
    errorEl.hidden = true;
    submitBtn.disabled = true;
    submitBtn.classList.add('is-busy');
    submitLabel.textContent = 'Joining…';
    haptic('medium');
    try {
      const res = await api.post('/music/rooms/join', { code }, { timeout: 15000 });
      haptic('success');
      ov.close();
      if (onJoined) onJoined(res);
    } catch (e) {
      errorEl.textContent = e.message || 'Could not join room';
      errorEl.hidden = false;
      haptic('error');
    } finally {
      busy = false;
      submitBtn.disabled = false;
      submitBtn.classList.remove('is-busy');
      submitLabel.textContent = 'Join Room';
    }
  }

  submitBtn.addEventListener('click', submit);
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
  });
}
