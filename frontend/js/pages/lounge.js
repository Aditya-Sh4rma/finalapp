import { api } from '../api.js';
import { store } from '../store.js';
import { el, icon } from '../ui.js';
import { navigate } from '../router.js';
import { haptic } from '../tg.js';

export async function render(container) {
  container.classList.add('lg-page');
  container.append(el('div', { class: 'skeleton', style: 'height:200px;border-radius:24px' }));
  await store.refreshMe();
  container.innerHTML = '';

  container.append(
    el('div', { class: 'spk-head' },
      el('div', { class: 'spk-head-title' },
        el('span', { class: 'spk-kicker', text: 'HANGOUT' }),
        el('span', { class: 'spk-name', text: 'Lounge' })),
    ),
  );

  const musicMeta = el('div', { class: 'lg-card-meta' });
  api.get('/music/rooms/stats').then(s => {
    if (!s || !musicMeta.isConnected) return;
    musicMeta.append(
      el('span', { class: 'lg-coin-dot' }),
      el('span', { text: `${s.rooms_live ?? 0} rooms live` }),
      s.listeners ? el('span', { text: `• ${s.listeners} vibing` }) : null,
    );
  }).catch(() => {
    if (musicMeta.isConnected) {
      musicMeta.append(el('span', { text: 'Listen together in sync' }));
    }
  });

  container.append(musicRoomCard(musicMeta), chatCard());
}

function musicRoomCard(metaEl) {
  const notes = el('div', { class: 'lg-note-fx' });
  for (let i = 0; i < 3; i++) {
    notes.append(el('i', {
      class: `lg-note n${i + 1}`,
      style: `animation-delay:${i * 1.1}s`,
    }));
  }

  const eq = el('div', { class: 'lg-eq' });
  for (let i = 0; i < 5; i++) {
    eq.append(el('i', { style: `animation-delay:${i * 0.15}s` }));
  }

  return el('button', {
    class: 'lg-card lg-music',
    'aria-label': 'Open Music Room',
    onclick: () => {
      haptic('medium');
      navigate('/music');
    },
  },
    notes,
    el('div', { class: 'lg-card-art' },
      el('div', { class: 'lg-disc' },
        el('div', { class: 'lg-disc-inner' }, eq),
        el('div', { class: 'lg-disc-dot' })),
      el('div', { class: 'lg-wave' },
        ...[0, 1, 2, 3, 4, 5, 6].map(i =>
          el('i', { style: `animation-delay:${i * 0.12}s` }))),
    ),
    el('div', { class: 'lg-card-body' },
      el('div', { class: 'lg-card-kicker' }, 'LISTEN TOGETHER'),
      el('div', { class: 'lg-card-title', text: 'MUSIC ROOM' }),
      el('div', { class: 'lg-card-sub' }, 'Play • Queue • Vibe in sync'),
      metaEl,
    ),
    el('div', { class: 'lg-card-chev', 'aria-hidden': 'true' }, '›'),
  );
}

function chatCard() {
  const onlineEl = el('div', { class: 'lg-card-meta' });

  api.get('/chat/global/presence').then(s => {
    if (!s || !onlineEl.isConnected) return;
    onlineEl.append(
      el('span', { class: 'lg-online-dot' }),
      el('span', { class: 'lg-online', text: `${s.online ?? 0} online now` }),
    );
  }).catch(() => {
    if (onlineEl.isConnected) {
      onlineEl.append(el('span', { text: 'Chat with everyone' }));
    }
  });

  const bubbles = el('div', { class: 'lg-chat-fx' },
    el('i', { class: 'lg-bub b1' }),
    el('i', { class: 'lg-bub b2' }),
    el('i', { class: 'lg-bub b3' }));

  return el('button', {
    class: 'lg-card lg-chat',
    'aria-label': 'Open Global Chat',
    onclick: () => {
      haptic('medium');
      navigate('/chat');
    },
  },
    bubbles,
    el('div', { class: 'lg-card-art' },
      el('div', { class: 'lg-chat-orb' },
        el('div', { class: 'lg-chat-typing' },
          el('i'), el('i'), el('i'))),
    ),
    el('div', { class: 'lg-card-body' },
      el('div', { class: 'lg-card-kicker' }, 'COMMUNITY'),
      el('div', { class: 'lg-card-title', text: 'GLOBAL CHAT' }),
      el('div', { class: 'lg-card-sub' }, 'Talk • Reply • Stickers'),
      onlineEl,
    ),
    el('div', { class: 'lg-card-chev', 'aria-hidden': 'true' }, '›'),
  );
}
