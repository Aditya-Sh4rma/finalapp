import { api } from '../js/api.js';
import { store } from '../js/store.js';
import { el, icon, toast } from '../js/ui.js';
import { navigate, onCleanup } from '../js/router.js';
import { haptic, bindBackButton } from '../js/tg.js';
import { initAudio, unlockAudio, isUnlocked } from './audio.js';

let viewGen = 0;
let creating = false;
let joining = false;

export async function render(container) {
  viewGen++;
  const gen = viewGen;
  container.classList.add('mr-lobby-page');

  const root = el('div', { class: 'mr-root' });
  container.append(root);
  onCleanup(() => { viewGen++; });

  onCleanup(bindBackButton(() => {
    haptic('light');
    navigate('/lounge');
  }));

  const unlockOnFirstTouch = () => {
    initAudio();
    unlockAudio().then((ok) => {
      if (ok) document.removeEventListener('pointerdown', unlockOnFirstTouch, true);
    });
  };
  document.addEventListener('pointerdown', unlockOnFirstTouch, true);
  onCleanup(() => document.removeEventListener('pointerdown', unlockOnFirstTouch, true));

  const statRooms = el('span', { class: 'mr-stat-num', text: '0' });
  const statVibing = el('span', { class: 'mr-stat-num', text: '0' });

  const refreshStats = () => {
    api.get('/music/rooms/stats').then(s => {
      if (!s || viewGen !== gen) return;
      statRooms.textContent = String(s.rooms_live ?? 0);
      statVibing.textContent = String(s.listeners ?? 0);
    }).catch(() => {});
  };
  refreshStats();
  const statsIv = setInterval(refreshStats, 15000);
  onCleanup(() => clearInterval(statsIv));

  async function createRoom(name) {
    if (creating) return;
    creating = true;
    haptic('medium');
    try {
      initAudio();
      await unlockAudio();
      const r = await api.post('/music/rooms', { name }, { timeout: 15000 });
      if (viewGen !== gen) return;
      try { store.refreshMe(); } catch (_) {}
      navigate(`/music/room/${r.room_id}`);
    } catch (e) {
      if (viewGen === gen) toast(e.message, 'error');
    } finally {
      creating = false;
    }
  }

  let nameOverlay = null;

  function closeNameDialog() {
    if (nameOverlay && nameOverlay.parentNode) nameOverlay.remove();
    nameOverlay = null;
  }

  function showNameDialog() {
    if (nameOverlay) return;
    haptic('light');
    const input = el('input', {
      class: 'mr-name-input', type: 'text',
      placeholder: 'Room name (optional)', maxlength: '40',
      autocomplete: 'off',
    });

    const createNow = () => {
      closeNameDialog();
      createRoom(input.value.trim());
    };

    const ov = el('div', { class: 'mr-name-overlay' },
      el('div', { class: 'mr-name-card' },
        el('div', { class: 'mr-name-title', text: 'Create Music Room' }),
        input,
        el('div', { class: 'mr-name-btns' },
          el('button', {
            class: 'mr-name-btn mr-name-btn-primary',
            onclick: createNow,
          }, 'CREATE'),
          el('button', {
            class: 'mr-name-btn',
            onclick: closeNameDialog,
          }, 'CANCEL'))));

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeNameDialog(); }
      if (e.key === 'Enter') { e.preventDefault(); createNow(); }
    });

    ov.addEventListener('pointerdown', (e) => {
      if (e.target === ov) closeNameDialog();
    });

    document.body.append(ov);
    nameOverlay = ov;
    onCleanup(closeNameDialog);
    setTimeout(() => { try { input.focus(); } catch (_) {} }, 150);
  }

  const createBtn = el('button', {
    class: 'mr-create-btn',
    onclick: showNameDialog,
  }, icon('plus'), 'CREATE ROOM');

  const joinInput = el('input', {
    class: 'mr-join-input', type: 'text', maxlength: '5',
    placeholder: 'ROOM CODE', autocomplete: 'off', spellcheck: 'false',
  });
  joinInput.style.textTransform = 'uppercase';

  const joinRoom = async () => {
    if (joining) return;
    const code = joinInput.value.trim().toUpperCase();
    if (!code) { toast('Enter a room code', 'error'); return; }
    joining = true;
    haptic('medium');
    joinBtn.classList.add('busy');
    try {
      initAudio();
      await unlockAudio();
      const r = await api.post('/music/rooms/join', { code }, { timeout: 15000 });
      if (viewGen !== gen) return;
      navigate(`/music/room/${r.room_id}`);
    } catch (e) {
      if (viewGen === gen) toast(e.message, 'error');
    } finally {
      joining = false;
      joinBtn.classList.remove('busy');
    }
  };

  const joinBtn = el('button', {
    class: 'mr-join-btn',
    onclick: joinRoom,
  }, 'JOIN');

  joinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); joinRoom(); }
  });

  const resumeWrap = el('div', { class: 'mr-resume-wrap' });

  function buildResumeCard(room) {
    resumeWrap.innerHTML = '';
    const statusText = room.now_playing
      ? (room.paused ? 'Paused' : room.now_playing)
      : 'Nothing playing';

    resumeWrap.append(el('div', { class: 'mr-resume-card' },
      el('div', { class: 'mr-resume-info' },
        el('div', { class: 'mr-resume-title', text: room.room_name || 'Music Room' }),
        el('div', { class: 'mr-resume-meta' },
          el('span', { class: 'mr-resume-code', text: room.code }),
          el('span', { class: 'mr-resume-sep', text: '·' }),
          el('span', { text: `${room.listeners} listening` }),
          room.is_host ? el('span', { class: 'mr-resume-host', text: 'HOST' }) : null),
        el('div', { class: 'mr-resume-now', text: statusText })),
      el('button', {
        class: 'mr-resume-btn',
        onclick: () => {
          haptic('medium');
          initAudio();
          unlockAudio();
          navigate(`/music/room/${room.room_id}`);
        },
      }, 'JOIN')));
  }

  api.get('/music/rooms/mine').then(r => {
    if (viewGen !== gen || !r || !r.room) return;
    buildResumeCard(r.room);
  }).catch(() => {});

  root.append(
    el('div', { class: 'mr-header' },
      el('button', {
        class: 'mr-hdr-btn', 'aria-label': 'Back',
        onclick: () => { haptic('light'); navigate('/lounge'); },
      }, icon('back')),
      el('div', { class: 'mr-hdr-mid' },
        el('span', { class: 'mr-roomname', text: 'MUSIC ROOM' }))),
    el('div', { class: 'mr-screen' },
      el('div', { class: 'mr-hero' },
        el('div', { class: 'mr-vinyl' },
          el('div', { class: 'mr-vinyl-disc' },
            el('div', { class: 'mr-vinyl-grooves' },
              el('i'), el('i'), el('i'), el('i')),
            el('div', { class: 'mr-vinyl-hub' },
              el('span', { class: 'mr-vinyl-note', text: '♪' })))),
        el('div', { class: 'mr-hero-title', text: 'MUSIC ROOM' }),
        el('div', { class: 'mr-hero-sub', text: 'Listen together · Perfect sync' }),
        el('div', { class: 'mr-stats' },
          el('div', { class: 'mr-stat' },
            el('span', { class: 'mr-live-dot' }),
            el('span', { class: 'mr-stat-label', text: 'ROOMS' }),
            statRooms),
          el('div', { class: 'mr-stat' },
            el('span', { class: 'mr-stat-label', text: 'VIBING' }),
            statVibing))),
      resumeWrap,
      createBtn,
      el('div', { class: 'mr-join-card' },
        el('div', { class: 'mr-join-row' }, joinInput, joinBtn)),
      el('div', { class: 'mr-guide' },
        el('div', { class: 'mr-guide-title', text: 'HOW IT WORKS' }),
        el('div', { class: 'mr-guide-row' },
          el('span', { class: 'mr-g-cmd', text: '/play' }),
          el('span', { text: 'Play or queue audio' })),
        el('div', { class: 'mr-guide-row' },
          el('span', { class: 'mr-g-cmd', text: '/vplay' }),
          el('span', { text: 'Play or queue video' })),
        el('div', { class: 'mr-guide-row' },
          el('span', { class: 'mr-g-cmd', text: '/skip' }),
          el('span', { text: 'Skip current song' })),
        el('div', { class: 'mr-guide-row' },
          el('span', { class: 'mr-g-cmd', text: '/pause' }),
          el('span', { text: 'Pause or resume' })),
        el('div', { class: 'mr-guide-row' },
          el('span', { class: 'mr-g-cmd', text: '/end' }),
          el('span', { text: 'Stop all (host only)' })),
        el('div', { class: 'mr-guide-note',
          text: 'Share your room code with friends and listen together' }))));
}
