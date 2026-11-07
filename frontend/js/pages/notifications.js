import { api } from '../api.js?v=20261102c';
import { el, icon, emptyState, timeAgo } from '../ui.js?v=20261102c';
import { navigate } from '../router.js?v=20261102c';
import { store } from '../store.js?v=20261102c';
import { haptic } from '../tg.js?v=20261102c';

/* mid-tone palette: legible on dark AND light themes */
const TYPE_META = {
  auction_outbid: { ic: 'gavel', color: '#F43F5E' },
  auction_won: { ic: 'trophy', color: '#B8860B' },
  auction_sold: { ic: 'coins', color: '#22A06B' },
  auction_ended: { ic: 'clock', color: '#9691AE' },
  buy_now: { ic: 'zap', color: '#0899B8' },
  trade_request: { ic: 'swap', color: '#7C5CD6' },
  trade_accepted: { ic: 'check', color: '#22A06B' },
  trade_declined: { ic: 'x', color: '#F43F5E' },
  trade_cancelled: { ic: 'x', color: '#9691AE' },
  new_message: { ic: 'chat', color: '#0899B8' },
  music_invite: { ic: 'music-2', color: '#7C5CD6' },
};

function routeFor(n) {
  const d = n.data || {};
  if (n.type === 'new_message' && d.conversation_id) return `/chat/${d.conversation_id}`;
  if (n.type === 'music_invite' && d.room_id) return `/music/room/${d.room_id}`;
  if (n.type === 'trade_request' && d.trade_id) return '/trades';
  if ((n.type || '').startsWith('trade_')) return '/trades';
  if ((n.type || '').startsWith('auction') || n.type === 'buy_now') {
    return d.auction_id ? `/auction/${d.auction_id}` : '/auction';
  }
  return null;
}

export async function render(container) {
  container.append(
    el('div', { class: 'row-between mb-12' },
      el('h2', { class: 'fs-18', text: 'Notifications' }),
      el('button', {
        class: 'btn btn-ghost btn-sm',
        onclick: async () => {
          try {
            await api.post('/notifications/read-all');
            store.refreshMe();
            reload();
          } catch (e) {}
        },
      }, icon('check'), 'Mark all read'),
    ),
    el('div', { class: 'skeleton', style: 'height:66px;border-radius:14px' }),
    el('div', { class: 'skeleton mt-8', style: 'height:66px;border-radius:14px' }),
  );

  const list = el('div', {});

  async function load() {
    let res;
    try {
      res = await api.get('/notifications', { limit: 50 });
    } catch (e) {
      container.innerHTML = '';
      container.append(emptyState('x', 'Failed to load notifications', e.message));
      return;
    }
    container.innerHTML = '';
    list.innerHTML = '';   // rebuild from scratch: never accumulate old rows
    container.append(
      el('div', { class: 'row-between mb-12' },
        el('h2', { class: 'fs-18', text: 'Notifications' }),
        el('button', {
          class: 'btn btn-ghost btn-sm',
          onclick: async () => {
            try {
              await api.post('/notifications/read-all');
              store.refreshMe();
              load();
            } catch (e) {}
          },
        }, icon('check'), 'Mark all read'),
      ),
    );
    if (!res.items.length) {
      container.append(emptyState('bell', 'All caught up!',
        "You're all caught up. Bids, trades and messages will show up here."));
      return;
    }
    res.items.forEach((n) => list.append(notifRow(n)));
    container.append(list);
  }

  function reload() { load(); }

  function notifRow(n) {
    const meta = TYPE_META[n.type] || { ic: 'bell', color: '#9691AE' };
    const route = routeFor(n);
    const row = el('div', { class: 'notif-row' });

    row.append(
      el('div', { class: 'notif-ic', style: `color:${meta.color};border-color:${meta.color}33;background:${meta.color}14` },
        icon(meta.ic)),
      el('div', { class: 'grow' },
        el('h4', { text: n.title || '' }),
        n.body ? el('p', { text: n.body }) : null,
        el('div', { class: 'notif-time', text: timeAgo(n.created_at) }),
      ),
    );
    // NB: never pass `null` to the raw DOM append() below — ParentNode.append
    // stringifies it into visible "null" text (el() filters, append() doesn't).
    if (!n.read) row.append(el('span', { class: 'unread-ind' }));

    if (route) {
      row.style.cursor = 'pointer';
      row.addEventListener('click', async () => {
        haptic();
        try { await api.post(`/notifications/${n.id}/read`); } catch (_) {}
        navigate(route);
      });
    }
    return row;
  }

  await load();
}
