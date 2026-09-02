import { api } from '../js/api.js';
import { store } from '../js/store.js';
import { el, icon, toast } from '../js/ui.js';
import { navigate, onCleanup } from '../router.js';
import { haptic } from '../tg.js';

let viewGen = 0;
let creating = false;

export async function render(container) {
  viewGen++;
  const gen = viewGen;
  container.classList.add('mr-lobby-page');

  const root = el('div', { class: 'mr-root' });
  container.append(root);
  onCleanup(() => { viewGen++; });

  /* ---- stats ---- */
  const statsEl = el('div', { class: 'mr-stats' },
    el('span', { text: 'Music Rooms' }));
  const refreshStats = () => {
    api.get('/music/rooms/stats').then(s => {
      if (!s || viewGen !== gen) return;
      statsEl.innerHTML = '';
      statsEl.append(
        el('span', { text: `${s.rooms_live ?? 0} rooms` }),
        el('span', { text: `${s.listeners ?? 0} vibing` }));
    }).catch(() => {});
  };
  refreshStats();
  const statsIv = setInterval(refreshStats, 15000);
  onCleanup(() => clearInterval(statsIv));

  /* ---- hero ---- */
  const eq = el('div', { class: 'mr-hero-eq' });
  for (let i = 0; i < 7; i++) {
    eq.append(el('i', { style: `animation-delay:${i * 0.13}s` }));
  }

  const hero = el('div', { class: 'mr-hero' },
    el('div', { class: 'mr-hero-disc' },
      el('div', { class: 'mr-disc-inner' }, eq),
      el('div', { class: 'mr-disc-dot' })),
    el('div', { class: 'mr-hero-title', text: 'MUSIC ROOM' }),
    el('div', { class: 'mr-hero-sub', text: 'Listen together - Perfect sync' }),
    statsEl);

  /* ---- create with name dialog ---- */
  async function createRoom(name) {
    if (creating) return;
    creating = true;
    haptic('medium');
    try {
      const r = await api.post('/music/rooms',
        { name }, { timeout: 15000 });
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

    const ov = el('div', { class: 'mr-name-overlay' },
      el('div', { class: 'mr-name-card' },
        el('div', { class: 'mr-name-title', text: 'Create Music Room' }),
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

  /* ---- join ---- */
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

  /* ---- guide ---- */
  const guide = el('div', { class: 'mr-guide' },
    el('div', { class: 'mr-guide-title', text: 'HOW IT WORKS' }),
    el('div', { class: 'mr-guide-row' },
      el('span', { class: 'mr-g-cmd', text: '/play song' }),
      el('span', { text: 'Play or queue audio' })),
    el('div', { class: 'mr-guide-row' },
      el('span', { class: 'mr-g-cmd', text: '/vplay song' }),
      el('span', text: 'Play or queue video' })),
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
      text: 'Share your room code with friends and listen together' }));

  root.append(
    el('div', { class: 'mr-header' },
      el('button', { class: 'mr-hdr-btn', 'aria-label': 'Back',
        onclick: () => navigate('/lounge') }, icon('back')),
      el('div', { class: 'mr-hdr-mid' },
        el('span', { class: 'mr-roomname', text: 'MUSIC ROOM' })),
    el('div', { class: 'mr-screen' },
      hero,
      createBtn,
      el('div', { class: 'mr-join-row' }, joinInput, joinBtn),
      guide));
}
