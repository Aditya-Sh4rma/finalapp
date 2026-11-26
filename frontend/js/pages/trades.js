import { api } from '../api.js?v=20261125x';
import { store } from '../store.js?v=20261125x';
import { navigate } from '../router.js?v=20261125x';
import { el, icon, fmt, toast, confirmDialog, emptyState, timeAgo, artImg, rarityGem } from '../ui.js?v=20261125x';
import { haptic } from '../tg.js?v=20261125x';

export async function render(container) {
  let box = 'incoming';

  const tabs = el('div', { class: 'pill-tabs' });
  [['incoming', 'Incoming'], ['outgoing', 'Outgoing']].forEach(([v, label]) => {
    tabs.append(el('button', {
      class: `pill-tab${v === box ? ' active' : ''}`,
      text: label,
      onclick: (e) => {
        haptic();
        box = v;
        tabs.querySelectorAll('.pill-tab').forEach((t) => t.classList.remove('active'));
        e.currentTarget.classList.add('active');
        load();
      },
    }));
  });

  const newBtn = el('button', { class: 'btn btn-primary btn-sm' }, icon('plus'), 'New Trade');
  newBtn.addEventListener('click', () => navigate('/trades/new'));

  container.append(
    el('div', { class: 'row-between mb-12' },
      el('h2', { class: 'fs-18', text: 'Trades' }),
      newBtn,
    ),
    tabs,
  );

  const list = el('div', { class: 'col', style: 'gap:12px' });
  container.append(list);

  const fab = el('button', { class: 'fab', title: 'New trade' }, icon('plus'));
  fab.addEventListener('click', () => { haptic(); navigate('/trades/new'); });
  container.append(fab);
  import('../router.js?v=20261125x').then(({ onCleanup }) => onCleanup(() => fab.remove()));

  async function load() {
    list.innerHTML = '';
    list.append(el('div', { class: 'skeleton', style: 'height:170px;border-radius:18px' }));
    try {
      const res = await api.get('/trades', { box, limit: 30 });
      list.innerHTML = '';
      if (!res.items.length) {
        list.style.display = 'block';
        list.append(emptyState('swap',
          box === 'incoming' ? 'No incoming trades' : 'No outgoing trades',
          box === 'incoming'
            ? 'When someone offers you a trade it will appear here.'
            : 'Propose a trade to swap characters or coins with other players.',
          el('button', { class: 'btn btn-primary mt-16', onclick: () => navigate('/trades/new'), text: 'New Trade' })));
        return;
      }
      res.items.forEach((t) => list.append(tradeCard(t)));
    } catch (e) {
      list.innerHTML = '';
      list.append(emptyState('x', 'Failed to load trades', e.message));
    }
  }

  function tradeCard(t) {
    const isIncoming = t.partner_id === store.me?.id; // I'm initiator → outgoing
    const isMine = t.initiator_id === store.me?.id;
    const statusColors = {
      pending: 'st-active', completed: 'st-sold', declined: 'st-cancelled',
      cancelled: 'st-cancelled', expired: 'st-ended_unsold',
    };

    const card = el('div', { class: 'trade-card' });

    /* header */
    card.append(
      el('div', { class: 'row-between' },
        el('div', {},
          el('b', { class: 'fs-14', text: `Trade #${t.id}` }),
          el('p', { class: 'muted fs-11 mt-8', text: timeAgo(t.created_at) }),
        ),
        el('span', { class: `status-pill ${statusColors[t.status] || ''}`, text: (t.status || '').toUpperCase() }),
      ),
    );

    if (t.status === 'pending') {
      card.append(el('p', { class: 'fs-13 fw-700 mt-8', text: isMine
        ? `Waiting for ${t.partner_name} to respond`
        : `${t.initiator_name} wants to trade with you` }));
    }

    /* sides */
    const offeredSide = sideList(t.offered, t.offered_coins);
    const requestedSide = sideList(t.requested, t.requested_coins);

    card.append(
      el('div', { class: 'trade-sides' },
        el('div', { class: 'trade-side' },
          el('div', { class: 'side-label', text: isMine ? 'You give' : `${t.initiator_name} gives` }),
          offeredSide,
        ),
        el('div', { class: 'trade-arrow' }, icon('swap')),
        el('div', { class: 'trade-side' },
          el('div', { class: 'side-label', text: isMine ? 'You get' : `${t.partner_name} gives` }),
          requestedSide,
        ),
      ),
    );

    if (t.expires_at && t.status === 'pending') {
      card.append(el('p', { class: 'muted fs-11 mt-8', text: `Expires ${new Date(t.expires_at).toLocaleString()}` }));
    }

    /* actions */
    if (t.status === 'pending') {
      const row = el('div', { class: 'row mt-12' });
      if (!isMine) {
        row.append(
          el('button', { class: 'btn btn-success grow btn-sm', onclick: () => act(t, 'accept') }, icon('check'), 'Accept'),
          el('button', { class: 'btn btn-danger btn-sm', onclick: () => act(t, 'decline') }, icon('x'), 'Decline'),
        );
      } else {
        row.append(el('button', { class: 'btn btn-danger btn-block btn-sm', onclick: () => act(t, 'cancel') }, icon('x'), 'Cancel Offer'));
      }
      card.append(row);
    }

    return card;
  }

  function sideList(items, coins) {
    const wrap = el('div', {});
    if (coins > 0) wrap.append(el('span', { class: 'coin-offer', text: `${fmt(coins)} coins` }));
    items.forEach((it) => {
      const c = it.character;
      wrap.append(
        el('div', { class: 'titem' },
          c ? artImg(c, '', 'width:30px;height:38px;border-radius:8px;object-fit:cover') : null,
          el('span', {},
            el('span', {}, c ? c.name : `#${it.character_id}`),
            el('b', { class: 'cyan-text', text: ` ×${it.quantity}` }),
            c ? el('span', { class: 'muted fs-10 titem-rarity' },
              el('br'),
              rarityGem(c.rarity_color, 6),
              el('span', { text: c.rarity_name }),
            ) : null,
          ),
        ),
      );
    });
    return wrap;
  }

  async function act(t, action) {
    const confirms = {
      accept: {
        title: 'Accept trade?',
        body: `You will receive <b>${describeSide(t.offered, t.offered_coins)}</b><br>and give <b>${describeSide(t.requested, t.requested_coins)}</b>.`,
        confirmText: 'Accept Trade',
      },
      decline: { title: 'Decline trade?', body: `Trade #${t.id} will be closed.`, confirmText: 'Decline', danger: true },
      cancel: { title: 'Cancel offer?', body: 'Your locked copies and escrowed coins will be returned.', confirmText: 'Cancel Offer', danger: true },
    };
    const ok = await confirmDialog(confirms[action]);
    if (!ok) return;
    try {
      haptic(action === 'accept' ? 'success' : 'light');
      await api.post(`/trades/${t.id}/${action}`);
      toast(`Trade ${action === 'accept' ? 'accepted' : action + 'd'}`, action === 'accept' ? 'success' : '');
      store.refreshMe();
      load();
    } catch (e) {
      toast(e.message, 'error');
      load();
    }
  }

  function describeSide(items, coins) {
    const parts = [];
    if (coins > 0) parts.push(`${fmt(coins)} coins`);
    items.forEach((it) => {
      const c = it.character;
      parts.push(`${it.quantity}× ${c ? c.name : '#' + it.character_id}`);
    });
    return parts.join(', ');
  }

  await load();
}
