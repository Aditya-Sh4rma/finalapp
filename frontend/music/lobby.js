import { api } from '../js/api.js?v=20261207a';
import { store } from '../js/store.js?v=20261207a';
import { el, icon, toast, openSheet } from '../js/ui.js?v=20261207a';
import { navigate, onCleanup } from '../js/router.js?v=20261207a';
import { haptic } from '../js/tg.js?v=20261207a';
import { mountCommunityDrawer } from '../js/community.js?v=20261207a';
import { initAudio, unlockAudio } from './audio.js?v=20261207a';

let viewGen = 0;
let creating = false;
let joining = false;

const COMMANDS = [
  ['/play', 'Play or queue audio', ''],
  ['/vplay', 'Play or queue video', ''],
  ['/skip', 'Skip current song', 'Host only'],
  ['/pause', 'Pause or resume playback', 'Host only'],
  ['/end', 'Stop the room playback', 'Host only'],
];

export async function render(container) {
  viewGen++;
  const gen = viewGen;
  container.classList.add('mr-lobby-page');

  const root = el('div', { class: 'mr-root' });
  container.append(root);
  onCleanup(() => { viewGen++; });

  const unlockOnFirstTouch = () => {
    initAudio();
    unlockAudio().then((ok) => {
      if (ok) document.removeEventListener('pointerdown', unlockOnFirstTouch, true);
    });
  };
  document.addEventListener('pointerdown', unlockOnFirstTouch, true);
  onCleanup(() => document.removeEventListener('pointerdown', unlockOnFirstTouch, true));

  const menuBtn = el('button', {
    class: 'gc-menu-btn',
    type: 'button',
    'aria-label': 'Open community menu',
  }, icon('menu'));

  const moreBtn = el('button', {
    class: 'gc-menu-btn',
    type: 'button',
    'aria-label': 'More music room options',
    'aria-haspopup': 'dialog',
  }, icon('ellipsis'));

  mountCommunityDrawer({ menuBtn });

  /* ---------- Your active room ---------- */
  const resumeWrap = el('div', { class: 'mrl-active-slot' });
  let resumeSig = '';

  function rejoinRoom(room) {
    haptic('medium');
    initAudio();
    unlockAudio();
    navigate(`/music/room/${room.room_id}`);
  }

  function buildResumeCard(room) {
    const now = (room.now_playing || '').trim();
    const name = el('div', { class: 'mrl-active-name', text: room.room_name || 'Music Room' });
    const info = el('div', { class: 'mrl-active-info' },
      el('div', { class: 'mrl-active-title-row' },
        name,
        el('span', { class: 'mrl-live-badge' },
          el('span', { class: 'mrl-live-dot', 'aria-hidden': 'true' }),
          'LIVE')),
      el('div', {
        class: 'mrl-active-now',
        text: now
          ? `${room.paused ? 'Paused' : 'Currently playing'}: ${now}`
          : 'Nothing playing',
      }));

    const rejoin = el('button', {
      class: 'mrl-rejoin',
      type: 'button',
      onclick: () => rejoinRoom(room),
    }, 'Rejoin');

    resumeWrap.innerHTML = '';
    resumeWrap.append(el('section', {
      class: 'mrl-active-card',
      'aria-label': 'Your active room',
    }, info, rejoin));
  }

  async function loadMine(force = false) {
    try {
      const r = await api.get('/music/rooms/mine');
      if (viewGen !== gen) return;
      const room = r && r.room;
      if (!room) {
        if (resumeWrap.childNodes.length) resumeWrap.innerHTML = '';
        resumeSig = '';
        return;
      }
      const sig = [
        room.room_id, room.room_name, room.paused, room.now_playing || '',
      ].join('|');
      if (!force && sig === resumeSig) return;
      resumeSig = sig;
      buildResumeCard(room);
    } catch (_) { /* keep the last known room on a transient network error */ }
  }

  loadMine();
  const resumeIv = setInterval(loadMine, 5000);
  onCleanup(() => clearInterval(resumeIv));

  /* ---------- Create room ---------- */
  const createLabel = el('span', { text: 'Create Room' });
  const createBtn = el('button', {
    class: 'mr-create-btn',
    type: 'button',
    onclick: () => showNameDialog(),
  }, icon('plus'), createLabel);

  function createRoom(name) {
    if (creating) return;
    creating = true;
    createBtn.disabled = true;
    createBtn.setAttribute('aria-busy', 'true');
    createLabel.textContent = 'Creating…';
    haptic('medium');
    initAudio();
    unlockAudio();
    api.post('/music/rooms', { name }, { timeout: 15000 }).then((r) => {
      if (viewGen !== gen) return;
      try { store.refreshMe(); } catch (_) {}
      navigate(`/music/room/${r.room_id}`);
    }).catch((e) => {
      if (viewGen === gen) toast(e.message, 'error');
    }).finally(() => {
      creating = false;
      createBtn.disabled = false;
      createBtn.setAttribute('aria-busy', 'false');
      createLabel.textContent = 'Create Room';
    });
  }

  let nameOverlay = null;

  function closeNameDialog() {
    if (nameOverlay && nameOverlay.parentNode) nameOverlay.remove();
    nameOverlay = null;
  }
  onCleanup(closeNameDialog);

  function showNameDialog() {
    if (nameOverlay) return;
    haptic('light');
    const titleId = 'mr-create-title';
    const input = el('input', {
      class: 'mr-name-input',
      type: 'text',
      placeholder: 'Room name (optional)',
      maxlength: '40',
      autocomplete: 'off',
      'aria-label': 'Room name (optional)',
    });

    const createNow = () => {
      closeNameDialog();
      createRoom(input.value.trim());
    };

    const ov = el('div', { class: 'mr-name-overlay' },
      el('div', {
        class: 'mr-name-card',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
      },
        el('h2', { class: 'mr-name-title', id: titleId, text: 'Create a room' }),
        el('p', {
          class: 'mr-name-sub',
          text: 'Name your room, or leave it blank and we will pick one.',
        }),
        input,
        el('div', { class: 'mr-name-btns' },
          el('button', {
            class: 'mr-name-btn mr-name-btn-ghost',
            type: 'button',
            onclick: closeNameDialog,
          }, 'Cancel'),
          el('button', {
            class: 'mr-name-btn mr-name-btn-primary',
            type: 'button',
            onclick: createNow,
          }, 'Create'))));

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeNameDialog(); }
      if (e.key === 'Enter') { e.preventDefault(); createNow(); }
    });

    ov.addEventListener('pointerdown', (e) => {
      if (e.target === ov) closeNameDialog();
    });

    document.body.append(ov);
    nameOverlay = ov;
    setTimeout(() => { try { input.focus(); } catch (_) {} }, 150);
  }

  /* ---------- Join with code ---------- */
  const joinInput = el('input', {
    class: 'mr-join-input',
    id: 'mrl-join-code',
    type: 'text',
    maxlength: '6',
    placeholder: 'Enter room code',
    autocomplete: 'off',
    autocapitalize: 'characters',
    spellcheck: 'false',
    enterkeyhint: 'go',
    'aria-label': 'Room code',
    'aria-invalid': 'false',
  });

  const joinLabel = el('span', { text: 'Join' });
  const joinBtn = el('button', {
    class: 'mr-join-btn',
    type: 'button',
    onclick: () => joinRoom(),
  }, joinLabel);

  const joinError = el('p', {
    class: 'mrl-join-error',
    role: 'alert',
    hidden: true,
  });

  function clearJoinError() {
    joinError.hidden = true;
    joinError.textContent = '';
    joinInput.classList.remove('is-invalid');
    joinInput.setAttribute('aria-invalid', 'false');
  }

  function showJoinError(message) {
    joinError.textContent = message;
    joinError.hidden = false;
    joinInput.classList.add('is-invalid');
    joinInput.setAttribute('aria-invalid', 'true');
    haptic('error');
  }

  function setJoining(busy) {
    joining = busy;
    joinBtn.disabled = busy;
    joinInput.disabled = busy;
    joinBtn.classList.toggle('busy', busy);
    joinBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
    joinLabel.textContent = busy ? 'Joining…' : 'Join';
  }

  async function joinRoom() {
    if (joining) return;
    const code = joinInput.value.trim().toUpperCase();
    if (!code) {
      showJoinError('Enter a room code.');
      try { joinInput.focus(); } catch (_) {}
      return;
    }
    clearJoinError();
    setJoining(true);
    haptic('medium');
    initAudio();
    unlockAudio();
    try {
      const r = await api.post('/music/rooms/join', { code }, { timeout: 15000 });
      if (viewGen !== gen) return;
      navigate(`/music/room/${r.room_id}`);
    } catch (e) {
      if (viewGen === gen) showJoinError(e.message || 'Could not join that room.');
    } finally {
      if (viewGen === gen) setJoining(false);
      else joining = false;
    }
  }

  joinInput.addEventListener('input', () => {
    const clean = joinInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (joinInput.value !== clean) joinInput.value = clean;
    if (!joinError.hidden) clearJoinError();
  });

  joinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); joinRoom(); }
  });

  /* ---------- More menu and sheets ---------- */
  function sheetHead(title) {
    return el('div', { class: 'mr-sheet-head' },
      el('h2', { class: 'mr-sheet-title', text: title }));
  }

  function openCommandsSheet() {
    const list = el('div', { class: 'mr-cmd-list' });
    for (const [cmd, desc, note] of COMMANDS) {
      list.append(el('div', { class: 'mr-cmd-row' },
        el('code', { class: 'mr-cmd-code', text: cmd }),
        el('span', { class: 'mr-cmd-desc' },
          desc,
          note ? el('span', { class: 'mr-cmd-note', text: note }) : null)));
    }
    openSheet(el('div', { class: 'mr-sheet-body' },
      sheetHead('Commands'),
      el('p', {
        class: 'mr-sheet-sub',
        text: 'Type these in the room chat while music is playing.',
      }),
      list), { sheetClass: 'mr-sheet' });
  }

  function openHowSheet() {
    const steps = [
      ['Create or join', 'Create a room, or enter a room code to join a friend.'],
      ['Share the code', 'Send the room code to anyone you want to listen with.'],
      ['Start the music', 'Inside the room, type /play and a song name in chat.'],
    ];
    const list = el('ol', { class: 'mr-how-list' });
    steps.forEach(([title, text], i) => {
      list.append(el('li', { class: 'mr-how-step' },
        el('span', { class: 'mr-how-num', text: String(i + 1) }),
        el('div', { class: 'mr-how-copy' },
          el('h3', { text: title }),
          el('p', { text }))));
    });
    openSheet(el('div', { class: 'mr-sheet-body' },
      sheetHead('How It Works'),
      list,
      el('p', {
        class: 'mr-sheet-note',
        text: 'The host controls playback. Anyone in the room can queue a song.',
      })), { sheetClass: 'mr-sheet' });
  }

  async function refreshRoomInfo() {
    haptic('light');
    await loadMine(true);
    toast('Music room refreshed');
  }

  function openMoreMenu() {
    haptic('light');
    const content = el('div', { class: 'mr-menu-sheet' },
      el('div', { class: 'mr-sheet-head' },
        el('h2', { class: 'mr-sheet-title', text: 'Music Room' })));
    const ov = openSheet(content, { sheetClass: 'mr-sheet mr-menu-pop' });
    if (!ov) return;

    const rows = [
      ['terminal', 'Commands', openCommandsSheet],
      ['info', 'How It Works', openHowSheet],
      ['refresh-cw', 'Refresh', refreshRoomInfo],
    ];
    for (const [iconName, label, action] of rows) {
      const row = el('button', {
        class: 'mr-menu-row',
        type: 'button',
        onclick: () => {
          haptic('light');
          ov.close();
          action();
        },
      }, icon(iconName), el('span', { text: label }));
      content.append(row);
    }
  }

  moreBtn.addEventListener('click', openMoreMenu);
  onCleanup(() => moreBtn.removeEventListener('click', openMoreMenu));

  /* ---------- Layout ---------- */
  root.append(
    el('header', { class: 'mrl-head' },
      menuBtn,
      el('h1', { class: 'mrl-head-title', text: 'Music Room' }),
      moreBtn),
    el('div', { class: 'mrl-scroll' },
      el('section', { class: 'mrl-intro' },
        el('h2', { class: 'mrl-intro-title', text: 'Music Room' }),
        el('p', {
          class: 'mrl-intro-sub',
          text: 'Listen to music together with your friends.',
        })),
      resumeWrap,
      createBtn,
      el('section', { class: 'mrl-join' },
        el('label', {
          class: 'mrl-join-label',
          for: 'mrl-join-code',
          text: 'Join with code',
        }),
        el('div', { class: 'mrl-join-row' },
          joinInput,
          joinBtn),
        joinError)));
}
