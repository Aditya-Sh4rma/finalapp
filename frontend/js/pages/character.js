import { api } from '../api.js';
import { store } from '../store.js';
import { navigate, onCleanup } from '../router.js';
import { el, icon, fmt, toast, confirmDialog, openSheet, rarityBadge } from '../ui.js';
import { haptic } from '../tg.js';

export async function render(container, params) {
  const charId = parseInt(params.id, 10);
  container.append(el('div', { class: 'skeleton', style: 'aspect-ratio:3/3.4;border-radius:22px' }));

  let data;
  try {
    data = await api.get(`/harem/${charId}`);
  } catch (e) {
    container.innerHTML = '';
    // Maybe the player doesn't own it — show global character info instead.
    try {
      const pub = await api.get(`/characters/${charId}`);
      if (pub.character) {
        renderPublicView(container, pub.character);
        return;
      }
    } catch (_) {}
    container.append(emptyStateBox('Character not found', e.message));
    return;
  }

  container.innerHTML = '';
  const c = data;

  /* Hero */
  const hero = el('div', { class: 'char-hero' },
    el('button', { class: 'back-btn', onclick: () => history.back() }, icon('back')),
    el('img', { src: c.img_url, alt: c.name }),
    el('div', { class: 'hero-fade' }),
    el('div', { class: 'hero-body' },
      el('h1', { text: c.name }),
      el('div', { class: 'hero-tags' },
        rarityBadge(c.rarity_name, c.rarity_emoji, c.rarity_color),
        c.event ? el('span', { class: 'event-badge', text: `🎉 ${c.event} event` }) : null,
        el('span', { class: 'chip', style: 'padding:2px 8px;font-size:10.5px', text: `ID #${c.id}` }),
      ),
    ),
  );
  container.append(hero);

  /* Stats grid */
  container.append(
    el('div', { class: 'detail-grid' },
      cell('Anime', c.anime || '—'),
      cell('Owned', `x${c.owned}`),
      cell('Available', `${c.available}${c.locked ? ` (${c.locked} locked)` : ''}`),
      cell('Sell value', `${fmt(c.value)} / copy`),
    ),
  );

  if (c.locked > 0) {
    container.append(
      el('div', { class: 'card mt-12', style: 'border-color:rgba(255,209,102,.3);display:flex;gap:10px;align-items:center' },
        icon('clock'),
        el('span', { class: 'fs-13 muted', text: `${c.locked} cop${c.locked > 1 ? 'ies are' : 'y is'} committed to an auction/trade and can't be sold.` }),
      ),
    );
  }

  /* Actions */
  const favBtn = el('button', {
    class: `action-btn ${c.favorited ? 'faved' : ''}`,
    onclick: async () => {
      haptic();
      try {
        const res = await api.post(`/harem/${c.id}/favorite`);
        c.favorited = res.favorited;
        favBtn.classList.toggle('faved', res.favorited);
        toast(res.favorited ? 'Added to favorites ❤️' : 'Removed from favorites');
      } catch (e) { toast(e.message, 'error'); }
    },
  }, icon('heart'), 'Favorite');

  const sellBtn = el('button', {
    class: 'action-btn accent',
    onclick: () => { haptic(); sellSheet(c); },
  }, icon('coins'), 'Sell');

  const aucBtn = el('button', {
    class: 'action-btn',
    onclick: () => {
      haptic();
      if (c.available < 1) return toast('No unlocked copies available', 'error');
      navigate(`/create-auction?char=${c.id}`);
    },
  }, icon('gavel'), 'Auction');

  const tradeBtn = el('button', {
    class: 'action-btn',
    onclick: () => {
      haptic();
      if (c.available < 1) return toast('No unlocked copies available', 'error');
      navigate(`/trade/new?char=${c.id}`);
    },
  }, icon('swap'), 'Trade');

  const disabled = c.available < 1;
  [sellBtn, aucBtn, tradeBtn].forEach((b) => b.setAttribute('disabled', disabled ? '' : 'false'));
  if (disabled) [sellBtn, aucBtn, tradeBtn].forEach((b) => b.removeAttribute('onclick'));

  container.append(el('div', { class: 'action-row' }, favBtn, sellBtn, aucBtn, tradeBtn));

  /* Back to harem */
  container.append(
    el('button', { class: 'btn btn-ghost btn-block mt-16', onclick: () => navigate('/harem') },
      icon('crown'), 'Open Harem',
    ),
  );

  function cell(k, v) {
    return el('div', { class: 'dg-cell' },
      el('div', { class: 'k', text: k }),
      el('div', { class: 'v', text: v }),
    );
  }
}

function emptyStateBox(title, sub) {
  return el('div', { class: 'empty-state mt-20' },
    el('div', { class: 'es-icon' }, icon('search')),
    el('h3', { text: title }),
    el('p', { text: sub || '' }),
  );
}

function renderPublicView(container, c) {
  container.append(
    el('button', { class: 'btn btn-ghost btn-sm mb-12', onclick: () => history.back() }, icon('back'), 'Back'),
    el('div', { class: 'char-hero' },
      el('img', { src: c.img_url, alt: c.name }),
      el('div', { class: 'hero-fade' }),
      el('div', { class: 'hero-body' },
        el('h1', { text: c.name }),
        el('div', { class: 'hero-tags' },
          rarityBadge(c.rarity_name, c.rarity_emoji, c.rarity_color),
          el('span', { class: 'chip', style: 'padding:2px 8px;font-size:10.5px', text: `ID #${c.id}` }),
        ),
      ),
    ),
    emptyStateBox("You don't own this character yet",
      `${c.name} (#${c.id}) · ${c.anime}. Catch it in the bot, spin for it, or win it at auction!`),
    el('button', { class: 'btn btn-primary btn-block', onclick: () => navigate('/spin') }, icon('zap'), 'Try your luck'),
  );
}

/* ---------- Sell sheet ---------- */
function sellSheet(c) {
  let qty = 1;
  const totalEl = el('b', { class: 'gold fs-18', text: fmt(c.value) });

  const qtyVal = el('span', { class: 'qty-val', text: String(qty) });
  const content = el('div', {},
    el('div', { class: 'sheet-title', text: `Sell ${c.name}` }),
    el('p', { class: 'sheet-sub', text: `You have ${c.available} unlocked cop${c.available > 1 ? 'ies' : 'y'}. The system pays a fixed value per copy.` }),

    el('div', { class: 'form-label', text: 'Quantity' }),
    el('div', { class: 'qty-picker' },
      el('button', {
        class: 'qty-btn',
        onclick: () => { qty = Math.max(1, qty - 1); sync(); },
        text: '−',
      }),
      qtyVal,
      el('button', {
        class: 'qty-btn',
        onclick: () => { qty = Math.min(c.available, qty + 1); sync(); },
        text: '+',
      }),
      el('span', { class: 'grow' }),
      el('span', { class: 'muted fs-13', text: `max ${c.available}` }),
    ),

    el('div', { class: 'form-label', text: 'You receive' }),
    el('div', { class: 'row-between card card-2' },
      el('span', { class: 'fs-14 muted fw-700', text: `${qty} × ${fmt(c.value)} coins` }),
      totalEl,
    ),

    el('button', {
      class: 'btn btn-gold btn-block mt-16',
      onclick: async (e) => {
        haptic();
        e.currentTarget.setAttribute('disabled', '');
        try {
          const ok = await confirmDialog({
            title: 'Confirm sale',
            body: `Sell <b>${qty}×</b> <b>${c.name}</b> for <b>${fmt(c.value * qty)} coins</b>? This cannot be undone.`,
            confirmText: `Sell for ${fmt(c.value * qty)}`,
            danger: true,
          });
          if (!ok) return;
          const res = await api.post(`/harem/${c.id}/sell`, { quantity: qty });
          toast(`Sold! +${fmt(res.total_coins)} coins`, 'success');
          store.refreshMe();
          ov.close();
          navigate('/transactions');
        } catch (err) {
          toast(err.message, 'error');
          e.currentTarget.removeAttribute('disabled');
        }
      },
    }, 'Confirm Sale'),
  );

  function sync() {
    qtyVal.textContent = String(qty);
    totalEl.textContent = fmt(c.value * qty);
  }

  const ov = openSheet(content);
}
