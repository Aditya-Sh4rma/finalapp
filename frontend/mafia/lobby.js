import { api } from '../js/api.js?v=20261126ac';
import { store } from '../js/store.js?v=20261126ac';
import { el, icon, fmt, toast } from '../js/ui.js?v=20261126ac';
import { navigate, onCleanup } from '../js/router.js?v=20261126ac';
import { haptic } from '../js/tg.js?v=20261126ac';
import { playTap, toggleMute, isMuted } from './sounds.js?v=20261126ac';

let viewGen = 0;
let creating = false;

export async function render(container) {
  viewGen++;
  const gen = viewGen;
  container.classList.add('mf-page');

  const topbar = document.getElementById('topbar');
  const tabbar = document.getElementById('tabbar');
  if (topbar) topbar.style.display = 'none';
  if (tabbar) tabbar.style.display = 'none';
  
  const restore = () => {
    requestAnimationFrame(() => {
      const tb = document.getElementById('topbar');
      const tbb = document.getElementById('tabbar');
      if (tb) tb.style.display = '';
      if (tbb) tbb.style.display = '';
    });
  };
  onCleanup(restore);

  const root = el('div', { class: 'mf-root' });
  container.append(root);

  let cfg;
  try {
    cfg = await api.get('/mafia/config');
  } catch (e) {
    if (viewGen !== gen) return;
    restore();
    root.append(
      mkHeader(),
      el('div', { class: 'mf-centered' },
        el('p', { class: 'muted', text: e.message }),
        el('button', { class: 'btn btn-primary mt-16', onclick: () => navigate('/spin') }, 'BACK'),
      ),
    );
    return;
  }
  if (viewGen !== gen) return;

  store.refreshMe();

  function mkHeader() {
    const muteBtn = el('button', {
      class: 'mf-hdr-btn mf-mute-btn', 'aria-label': 'Toggle sound',
      onclick: () => {
        toggleMute();
        muteBtn.innerHTML = '';
        muteBtn.append(icon(isMuted() ? 'volumeOff' : 'volumeOn'));
        haptic('light');
      },
    });
    muteBtn.append(icon(isMuted() ? 'volumeOff' : 'volumeOn'));
    return el('div', { class: 'mf-header' },
      el('button', { class: 'mf-hdr-btn', 'aria-label': 'Back',
        onclick: () => navigate('/spin') }, icon('back')),
      el('div', { class: 'mf-hdr-mid' },
        el('span', { class: 'mf-hdr-phase', text: '🎭 MAFIA' })),
      muteBtn,
    );
  }

  const balanceEl = el('span', { class: 'mf-balance-val', text: fmt(cfg.balance ?? 0) });

  const hero = el('div', { class: 'mf-hero' },
    el('div', { class: 'mf-hero-art' },
      el('div', { class: 'mf-hero-silhouette' },
        el('span', { class: 'mf-hero-moon' }, '🌙'),
        el('span', { class: 'mf-hero-town' }, '🏠 🏠 ⛪ 🏠'),
        el('span', { class: 'mf-hero-figure', text: '🕵️' }))),
    el('div', { class: 'mf-hero-title', text: 'MAFIA' }),
    el('div', { class: 'mf-hero-sub', text: 'DECEIVE • DEDUCE • SURVIVE' }),
  );

  const infoCard = el('div', { class: 'mf-card mf-info-card' },
    el('div', { class: 'mf-info-row' },
      el('span', { class: 'mf-info-label', text: 'ENTRY FEE' }),
      el('span', { class: 'mf-info-val' },
        el('span', { class: 'mf-coin' }),
        el('span', { text: fmt(cfg.entry_fee) }))),
    el('div', { class: 'mf-info-row' },
      el('span', { class: 'mf-info-label', text: 'TOWN WIN' }),
      el('span', { class: 'mf-info-val green', text: `+${fmt(cfg.town_reward || 100)}` })),
    el('div', { class: 'mf-info-row' },
      el('span', { class: 'mf-info-label', text: 'MAFIA WIN' }),
      el('span', { class: 'mf-info-val red', text: `+${fmt(cfg.mafia_reward || 120)}` })),
    el('div', { class: 'mf-info-row' },
      el('span', { class: 'mf-info-label', text: 'PLAYERS' }),
      el('span', { class: 'mf-info-val', text: `${cfg.min_players}–${cfg.max_players}` })),
    el('div', { class: 'mf-info-roles' },
      el('span', { text: '🔪 Mafia & 👑 Don' }),
      el('span', { text: '🕵️ Detective' }),
      el('span', { text: '🧑‍⚕️ Doctor' }),
      el('span', { text: '👥 Civilians' })),
  );

  let activeBanner = null;
  if (cfg.active_room) {
    const ar = cfg.active_room;
    activeBanner = el('div', { class: 'mf-active-banner' },
      el('div', { class: 'mf-active-info' },
        el('span', { class: 'mf-active-title' },
          ar.phase === 'lobby' ? '⏳ Room waiting' :
          ar.phase === 'finished' ? '🏁 Game over' : '🎭 Game in progress'),
        el('span', { class: 'mf-active-sub' },
          ar.phase === 'lobby'
            ? `Code ${ar.code} • ${ar.player_count}/${ar.max_players} players`
            : `Day ${ar.day_number || 1} • ${ar.alive_count}/${ar.player_count} alive`)),
      el('button', {
        class: 'btn btn-primary mf-rejoin-btn',
        onclick: () => {
          playTap();
          haptic('medium');
          navigate(`/mafia/room/${ar.room_id}`);
        },
      }, 'REJOIN'),
    );
  }

  const createBtn = el('button', {
    class: 'btn btn-primary mf-create-btn',
    onclick: async () => {
      if (creating) return;
      creating = true;
      playTap();
      haptic('medium');
      try {
        const r = await api.post('/mafia/rooms');
        if (viewGen !== gen) return;
        store.refreshMe();
        navigate(`/mafia/room/${r.room_id}`);
      } catch (e) {
        if (viewGen === gen) toast(e.message, 'error');
      } finally {
        creating = false;
      }
    },
  }, icon('plus'), `CREATE ROOM — ${fmt(cfg.entry_fee)} COINS`);

  const joinInput = el('input', {
    class: 'mf-join-input', type: 'text', maxlength: '5',
    placeholder: 'CODE', autocomplete: 'off', spellcheck: 'false',
  });
  joinInput.style.textTransform = 'uppercase';

  const joinBtn = el('button', {
    class: 'btn btn-ghost mf-join-btn',
    onclick: async () => {
      const code = joinInput.value.trim().toUpperCase();
      if (!code) { toast('Enter a room code', 'error'); return; }
      playTap();
      haptic('medium');
      try {
        const r = await api.post('/mafia/rooms/join', { code });
        if (viewGen !== gen) return;
        store.refreshMe();
        navigate(`/mafia/room/${r.room_id}`);
      } catch (e) {
        if (viewGen === gen) toast(e.message, 'error');
      }
    },
  }, 'JOIN');

  joinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') joinBtn.click();
  });

  const statsEl = el('div', { class: 'mf-stats' },
    el('span', { text: `🏠 ${cfg.stats?.rooms_live ?? 0} live rooms` }),
    el('span', { text: `👥 ${cfg.stats?.players_live ?? 0} players online` }));

  root.append(
    mkHeader(),
    el('div', { class: 'mf-screen mf-lobby-screen' },
      el('div', { class: 'mf-balance-row' },
        el('span', { class: 'mf-balance-label', text: 'BALANCE' }),
        el('span', { class: 'mf-balance' }, balanceEl, el('span', { class: 'mf-coin' }))),
      hero,
      activeBanner,
      infoCard,
      createBtn,
      el('div', { class: 'mf-join-row' }, joinInput, joinBtn),
      statsEl,
    ),
  );
}
