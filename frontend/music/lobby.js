import { api } from '../js/api.js?v=20261209a';
import { store } from '../js/store.js?v=20261209a';
import { el, icon, toast, copyText } from '../js/ui.js?v=20261209a';
import { navigate, onCleanup } from '../js/router.js?v=20261209a';
import { haptic } from '../js/tg.js?v=20261209a';
import { mountCommunityDrawer } from '../js/community.js?v=20261209a';
import { initAudio, unlockAudio } from './audio.js?v=20261209a';

let viewGen = 0;
let creating = false;
let joining = false;

const COMMANDS = [
  ['/play ', 'Play or queue a song'],
  ['/vplay ', 'Stream a music video'],
  ['/skip', 'Skip to the next track'],
  ['/pause', 'Pause or resume'],
  ['/end', 'Stop & clear the queue'],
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

  /* Keep the shared three-line hamburger / Community drawer on the top left. */
  const menuBtn = el('button', {
    class: 'gc-menu-btn',
    type: 'button',
    'aria-label': 'Open community menu',
  }, icon('menu'));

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
  const createTitle = el('span', { class: 'mrl-create-title', text: 'Create a room' });
  const createSub = el('span', {
    class: 'mrl-create-sub',
    text: 'Start a private session & share the code',
  });
  const createBtn = el('button', {
    class: 'mrl-create-card',
    type: 'button',
    onclick: () => showNameDialog(),
  },
    el('span', { class: 'mrl-create-copy' }, createTitle, createSub),
    el('span', { class: 'mrl-create-plus', 'aria-hidden': 'true' },
      icon('plus', '', 2.1)));

  function createRoom(name) {
    if (creating) return;
    creating = true;
    createBtn.disabled = true;
    createBtn.setAttribute('aria-busy', 'true');
    createTitle.textContent = 'Creating…';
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
      createTitle.textContent = 'Create a room';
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
      placeholder: 'e.g. Late Night Phonk',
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
    class: 'mrl-join-input',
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
    class: 'mrl-join-btn',
    type: 'button',
    onclick: () => joinRoom(),
  }, joinLabel);

  const joinCapsule = el('div', { class: 'mrl-join-capsule' }, joinInput, joinBtn);

  const joinError = el('p', {
    class: 'mrl-join-error',
    role: 'alert',
    hidden: true,
  });

  function updateJoinVisual() {
    const value = joinInput.value.trim();
    joinCapsule.classList.toggle('has-value', value.length > 0);
    joinBtn.classList.toggle('is-ready', value.length >= 5);
  }

  function clearJoinError() {
    joinError.hidden = true;
    joinError.textContent = '';
    joinCapsule.classList.remove('is-invalid', 'shake');
    joinInput.setAttribute('aria-invalid', 'false');
  }

  function showJoinError(message) {
    joinError.textContent = message;
    joinError.hidden = false;
    joinCapsule.classList.add('is-invalid');
    joinInput.setAttribute('aria-invalid', 'true');
    joinCapsule.classList.remove('shake');
    void joinCapsule.offsetWidth;
    joinCapsule.classList.add('shake');
    haptic('error');
  }

  function setJoining(busy) {
    joining = busy;
    joinBtn.disabled = busy;
    joinInput.disabled = busy;
    joinBtn.classList.toggle('busy', busy);
    joinBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
    joinLabel.textContent = busy ? 'Joining…' : 'Join';
    if (!busy) updateJoinVisual();
  }

  async function joinRoom() {
    if (joining) return;
    const code = joinInput.value.trim().toUpperCase();
    if (!code) {
      showJoinError('Enter a room code to join.');
      try { joinInput.focus(); } catch (_) {}
      return;
    }
    if (code.length < 5) {
      showJoinError('Room codes are 5–6 characters.');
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
    updateJoinVisual();
    if (!joinError.hidden) clearJoinError();
  });

  joinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); joinRoom(); }
  });

  /* ---------- Commands card ---------- */
  function commandRow(cmd, desc) {
    return el('button', {
      class: 'mrl-cmd-row',
      type: 'button',
      'data-cmd': cmd,
      onclick: () => {
        haptic('light');
        copyText(cmd, `Copied "${cmd}"`);
      },
    },
      el('code', { class: 'mrl-cmd-code', text: cmd.trim() }),
      el('span', { class: 'mrl-cmd-desc', text: desc }));
  }

  const commandsCard = el('section', {
    class: 'mrl-commands',
    'aria-label': 'Room commands',
  },
    el('div', { class: 'mrl-commands-head' },
      el('span', { class: 'mrl-commands-title', text: 'Commands' }),
      el('span', { class: 'mrl-commands-note', text: 'Open to everyone' })),
    el('div', { class: 'mrl-cmd-rows' },
      ...COMMANDS.map(([cmd, desc]) => commandRow(cmd, desc))));

  /* ---------- Layout ---------- */
  root.append(
    el('header', { class: 'mrl-head' }, menuBtn),
    el('div', { class: 'mrl-scroll' },
      el('section', { class: 'mrl-hero' },
        el('h1', { class: 'mrl-hero-title', text: 'Music Room' }),
        el('p', {
          class: 'mrl-hero-sub',
          text: 'Private rooms to listen together in sync.',
        })),
      resumeWrap,
      createBtn,
      el('section', { class: 'mrl-join' },
        el('label', {
          class: 'mrl-join-label',
          for: 'mrl-join-code',
          text: 'Join with code',
        }),
        joinCapsule,
        joinError),
      commandsCard));

  updateJoinVisual();
}
