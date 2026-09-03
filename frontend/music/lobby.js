import { api } from '../js/api.js';
import { store } from '../js/store.js';
import { el, icon, toast } from '../js/ui.js';
import { navigate, onCleanup } from '../js/router.js';
import { haptic, bindBackButton } from '../js/tg.js';
import { initAudio, unlockAudio } from './audio.js';

let viewGen = 0;
let creating = false;

export async function render(container) {
  viewGen++;
  const gen = viewGen;
  container.classList.add('mr-lobby-page');

  const root = el('div', { class: 'mr-root' });
  container.append(root);
  onCleanup(() => { viewGen++; });

    /* Android hardware back — music lobby se lounge wapas */
  onCleanup(bindBackButton(() => {
    haptic('light');
    navigate('/lounge');
  }));

  /* ================= STATS (live) ================= */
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

  /* ================= FLOATING NOTES (background) ================= */
  const notes = el('div', { class: 'mr-notes' });
  ['♪', '♫', '♩', '♬', '♪', '♫'].forEach((n, i) => {
    notes.append(el('span', {
      text: n,
      style: `left:${8 + i * 15}%;animation-delay:${i * 1.1}s`,
    }));
  });

  /* ================= CREATE ROOM ================= */
  async function createRoom(name) {
    if (creating) return;
    creating = true;
    haptic('medium');
    try {
      initAudio();
      await unlockAudio();
      const r = await api.post('/music/rooms', { name }, { timeout: 15000 });
      if (viewGen !== gen) return;
      store.refreshMe();
      navigate(`/music/room/${r.room_id}`);
    } catch (e) {
      if (viewGen === gen) toast(e.message, 'error');
    } finally {
      creating = false;
    }
  }

  function showNameDialog() {
    haptic('light');
    const input = el('input', {
      class: 'mr-name-input', type: 'text',
      placeholder: 'Room name (optional)', maxlength: '40',
      autocomplete: 'off',
    });

    const createNow = () => {
      ov.remove();
      createRoom(input.value.trim());
    };

    /* FIX: purane lobby me yahan guard tha hi nahi — double Enter
       se do room create ho sakte the. Ab guard createRoom ke andar
       'creating' flag sambhal leta hai. */
    const ov = el('div', { class: 'mr-name-overlay' },
      el('div', { class: 'mr-name-card' },
        el('div', { class: 'mr-name-glow' }, icon('gem')),
        el('div', { class: 'mr-name-title', text: 'Create Music Room' }),
        el('div', { class: 'mr-name-sub', text: 'Invite friends, vibe together' }),
        input,
        el('div', { class: 'mr-name-btns' },
          el('button', {
            class: 'btn btn-primary grow',
            onclick: createNow,
          }, 'CREATE'),
          el('button', {
            class: 'btn btn-ghost grow',
            onclick: () => ov.remove(),
          }, 'CANCEL'))));

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); createNow(); }
    });

    document.body.append(ov);
    setTimeout(() => input.focus(), 150);
  }

  const createBtn = el('button', {
    class: 'mr-create-btn',
    onclick: showNameDialog,
  }, icon('plus'), 'CREATE ROOM');

  /* ================= JOIN ROOM ================= */
  const joinInput = el('input', {
    class: 'mr-join-input', type: 'text', maxlength: '6',
    placeholder: 'ROOM CODE', autocomplete: 'off', spellcheck: 'false',
  });
  joinInput.style.textTransform = 'uppercase';

  const joinBtn = el('button', {
    class: 'mr-join-btn',
    onclick: async () => {
      const code = joinInput.value.trim().toUpperCase();
      if (!code) { toast('Enter a room code', 'error'); return; }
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
        joinBtn.classList.remove('busy');
      }
    },
  }, 'JOIN');

  joinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') joinBtn.click();
  });

  root.append(
    el('div', { class: 'mr-header' },
      el('button', { class: 'mr-hdr-btn', 'aria-label': 'Back',
        onclick: () => navigate('/lounge') }, icon('back')),
      el('div', { class: 'mr-hdr-mid' },
        el('span', { class: 'mr-roomname', text: 'MUSIC ROOM' }))),
    el('div', { class: 'mr-screen' },
      notes,
      el('div', { class: 'mr-hero' },
        el('div', { class: 'mr-vinyl' },
          el('div', { class: 'mr-vinyl-ring r1' }),
          el('div', { class: 'mr-vinyl-ring r2' }),
          el('div', { class: 'mr-vinyl-disc' },
            el('div', { class: 'mr-vinyl-grooves' },
              el('i'), el('i'), el('i'), el('i')),
            el('div', { class: 'mr-vinyl-hub' },
              el('span', { class: 'mr-vinyl-note', text: '♪' }))),
          el('div', { class: 'mr-vinyl-tonearm' })),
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
