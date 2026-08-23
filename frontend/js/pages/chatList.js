import { api } from '../api.js';
import { el, icon, emptyState, avatarEl, timeAgo } from '../ui.js';
import { navigate, onCleanup } from '../router.js';
import { haptic } from '../tg.js';

const GRADIENTS = [
  'linear-gradient(135deg,#8B5CF6,#EC4899)',
  'linear-gradient(135deg,#5EE7F7,#8B5CF6)',
  'linear-gradient(135deg,#FFD166,#FF5C7A)',
];

export async function render(container) {
  container.append(
    el('div', { class: 'row-between mb-12' },
      el('h2', { class: 'fs-18', text: 'Chats' }),
    ),
    el('div', { class: 'skeleton', style: 'height:64px;border-radius:14px' }),
    el('div', { class: 'skeleton mt-8', style: 'height:64px;border-radius:14px' }),
  );

  const list = el('div', {});
  let pollIv = null;
  onCleanup(() => pollIv && clearInterval(pollIv));

  async function load() {
    try {
      const res = await api.get('/chat/conversations');
      list.innerHTML = '';
      if (!res.items.length) {
        list.append(emptyState('chat', 'No conversations yet',
          'Start a chat from a trade or share your first character card!',
          el('button', { class: 'btn btn-primary mt-16', onclick: () => navigate('/trade/new'), text: 'Find players via Trades' })));
        return;
      }
      res.items.forEach((c, i) => list.append(convRow(c, i)));
    } catch (e) {
      list.innerHTML = '';
      list.append(emptyState('x', 'Failed to load chats', e.message));
    }
  }

  function convRow(c, i) {
    const row = el('div', { class: 'conv-row' });
    row.addEventListener('click', () => { haptic(); navigate(`/chat/${c.id}`); });
    row.append(
      avatarEl(c.peer_name, null, 48),
      (() => {
        const av = row.firstChild;
        if (av && av.style) av.style.background = GRADIENTS[i % GRADIENTS.length];
        return null;
      })(),
      el('div', { class: 'conv-body' },
        el('div', { class: 'conv-name', text: c.peer_name }),
        el('div', { class: 'conv-last', text: c.last_message?.text || (c.last_message?.has_card ? '📄 Character card' : 'Say hi!') }),
      ),
      el('div', { class: 'conv-meta' },
        c.last_message?.created_at ? el('span', { class: 'conv-time', text: timeAgo(c.last_message.created_at) }) : null,
        c.unread ? el('span', { class: 'conv-unread', text: String(c.unread) }) : null,
      ),
    );
    // set gradient bg on the avatar span
    const avEl = row.querySelector('.avatar');
    if (avEl) avEl.style.background = GRADIENTS[i % GRADIENTS.length];
    return row;
  }

  container.innerHTML = '';
  container.append(
    el('div', { class: 'row-between mb-12' },
      el('h2', { class: 'fs-18', text: 'Chats' }),
    ),
  );
  container.append(list);
  await load();
  pollIv = setInterval(load, 6000);
}
