import { api } from '../api.js?v=20261126d';
import { store } from '../store.js?v=20261126d';
import { navigate } from '../router.js?v=20261126d';
import { el, icon, fmt, toast, confirmDialog, emptyState, timeAgo, artImg, rarityGem } from '../ui.js?v=20261126d';
import { coin } from '../coin.js?v=20261126d';
import { haptic } from '../tg.js?v=20261126d';

const STATUS = {
  pending: { label: 'Pending', cls: 'st-active' },
  completed: { label: 'Completed', cls: 'st-sold' },
  declined: { label: 'Declined', cls: 'st-cancelled' },
  cancelled: { label: 'Cancelled', cls: 'st-cancelled' },
  expired: { label: 'Expired', cls: 'st-ended_unsold' },
  settlement_failed: { label: 'Needs review', cls: 'st-cancelled' },
};

export async function render(container, params, query = {}) {
  const embedded = !!query.embedded;
  let box = 'incoming';

  const tabs = el('div', { class: 'pill-tabs tr-tabs' });
  [['incoming', 'Incoming'], ['outgoing', 'Outgoing']].forEach(([v, label]) => {
    tabs.append(el('button', {
      class: `pill-tab${v === box ? ' active' : ''}`,
      type: 'button',
      text: label,
      onclick: (e) => {
        haptic('light');
        box = v;
        tabs.querySelectorAll('.pill-tab').forEach((t) => t.classList.remove('active'));
        e.currentTarget.classList.add('active');
        load();
      },
    }));
  });

  const newBtn = el('button', {
    class: 'tr-new',
    type: 'button',
    'aria-label': 'New trade',
    onclick: () => { haptic('light'); navigate('/trades/new'); },
  }, icon('plus', '', 2), el('span', { text: 'New' }));

  if (!embedded) {
    container.append(
      el('header', { class: 'tr-page-head' },
        el('div', { class: 'tr-page-copy' },
          el('h1', { class: 'tr-page-title', text: 'Trades' }),
          el('p', { class: 'tr-page-sub', text: 'Character and coin swaps.' })),
        newBtn),
    );
  }

  container.append(el('div', { class: 'tr-toolbar' }, tabs, embedded ? newBtn : null));

  const list = el('div', { class: 'tr-list' });
  container.append(list);

  async function load() {
    list.innerHTML = '';
    list.append(el('div', { class: 'tr-skel' },
      el('div', { class: 'skeleton', style: 'height:16px;width:38%;border-radius:7px' }),
      el('div', { class: 'skeleton', style: 'height:70px;border-radius:12px' }),
      el('div', { class: 'skeleton', style: 'height:38px;border-radius:12px' })));
    try {
      const res = await api.get('/trades', { box, limit: 30 });
      list.innerHTML = '';
      if (!res.items.length) {
        list.append(emptyState('swap',
          box === 'incoming' ? 'No incoming trades' : 'No outgoing trades',
          box === 'incoming'
            ? 'When someone offers you a trade it will appear here.'
            : 'Propose a trade to swap characters or coins with other players.',
          el('button', {
            class: 'btn btn-primary mt-16', type: 'button',
            onclick: () => navigate('/trades/new'), text: 'New Trade',
          })));
        return;
      }
      res.items.forEach((t) => list.append(tradeCard(t)));
    } catch (e) {
      list.innerHTML = '';
      list.append(emptyState('x', 'Failed to load trades', e.message,
        el('button', {
          class: 'btn btn-ghost mt-16', type: 'button', text: 'Try again',
          onclick: load,
        })));
    }
  }

  function sideItems(items, coins) {
    const wrap = el('div', { class: 'tr-items' });
    if (coins > 0) {
      wrap.append(el('div', { class: 'tr-item tr-item-coins' },
        coin(15),
        el('span', { class: 'tr-item-copy' },
          el('b', { text: fmt(coins) }),
          el('small', { text: 'coins' })),
      ));
    }
    items.forEach((it) => {
      const c = it.character;
      wrap.append(
        el('div', { class: 'tr-item' },
          c ? artImg(c, 'tr-item-art') : el('span', { class: 'tr-item-art tr-item-art-empty' }, icon('gem')),
          el('span', { class: 'tr-item-copy' },
            el('b', { text: c ? c.name : `#${it.character_id}` }),
            el('small', {},
              c ? rarityGem(c.rarity_color, 6) : null,
              el('span', { text: `${c?.rarity_name || 'Character'} · ×${it.quantity}` }))),
        ),
      );
    });
    if (!items.length && !coins) {
      wrap.append(el('span', { class: 'tr-empty-side', text: 'Nothing' }));
    }
    return wrap;
  }

  function tradeCard(t) {
    const isMine = t.initiator_id === store.me?.id;
    const status = STATUS[t.status] || { label: (t.status || '').toUpperCase(), cls: '' };
    const card = el('article', { class: 'tr-card' });

    card.append(
      el('div', { class: 'tr-card-head' },
        el('div', { class: 'tr-card-title' },
          el('b', { text: `Trade #${t.id}` }),
          el('span', { text: timeAgo(t.created_at) })),
        el('span', { class: `status-pill ${status.cls}`, text: status.label })),
    );

    if (t.status === 'pending') {
      card.append(el('p', { class: 'tr-card-note' },
        isMine
          ? `Waiting for ${t.partner_name || 'your partner'} to respond`
          : `${t.initiator_name || 'Someone'} wants to trade with you`));
    }

    card.append(
      el('div', { class: 'tr-sides' },
        el('div', { class: 'tr-side' },
          el('span', { class: 'tr-side-label', text: isMine ? 'You give' : 'They give' }),
          sideItems(t.offered, t.offered_coins)),
        el('span', { class: 'tr-swap' }, icon('swap', '', 1.8)),
        el('div', { class: 'tr-side' },
          el('span', { class: 'tr-side-label', text: isMine ? 'You get' : 'You give' }),
          sideItems(t.requested, t.requested_coins)),
      ),
    );

    if (t.status === 'pending' && t.expires_at) {
      const date = new Date(t.expires_at);
      if (!Number.isNaN(date.getTime())) {
        card.append(el('p', { class: 'tr-expiry', text: `Expires ${date.toLocaleString()}` }));
      }
    }

    if (t.status === 'pending') {
      const row = el('div', { class: 'tr-actions' });
      if (!isMine) {
        const accept = el('button', {
          class: 'btn btn-primary btn-sm grow',
          type: 'button',
          onclick: () => act(t, 'accept', row),
        }, icon('check'), 'Accept');
        const decline = el('button', {
          class: 'btn btn-ghost btn-sm',
          type: 'button',
          onclick: () => act(t, 'decline', row),
        }, 'Decline');
        row.append(accept, decline);
      } else {
        row.append(el('button', {
          class: 'btn btn-ghost btn-sm btn-block',
          type: 'button',
          onclick: () => act(t, 'cancel', row),
        }, icon('x'), 'Cancel offer'));
      }
      card.append(row);
    }

    return card;
  }

  async function act(t, action, row) {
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

    const buttons = row.querySelectorAll('button');
    buttons.forEach((b) => { b.disabled = true; });
    try {
      haptic(action === 'accept' ? 'success' : 'light');
      await api.post(`/trades/${t.id}/${action}`);
      toast(action === 'accept' ? 'Trade accepted' : `Trade ${action}d`,
        action === 'accept' ? 'success' : '');
      store.refreshMe();
      await load();
    } catch (e) {
      toast(e.message || 'Could not update this trade', 'error');
      buttons.forEach((b) => { b.disabled = false; });
      await load();
    }
  }

  function describeSide(items, coins) {
    const parts = [];
    if (coins > 0) parts.push(`${fmt(coins)} coins`);
    items.forEach((it) => {
      const c = it.character;
      parts.push(`${it.quantity}× ${c ? c.name : '#' + it.character_id}`);
    });
    return parts.join(', ') || 'nothing';
  }

  await load();
}
