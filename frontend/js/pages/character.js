import { api } from '../api.js?v=20261118e';
import { store } from '../store.js?v=20261118e';
import { navigate, onCleanup } from '../router.js?v=20261118e';
import { el, icon, fmt, toast, confirmDialog, openSheet, rarityBadge, artImg } from '../ui.js?v=20261118e';
import { haptic } from '../tg.js?v=20261118e';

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
  const owned = c.owned ?? 0;
  const ready = c.available ?? 0;
  const locked = c.locked ?? 0;

  /* Hero — full artwork, tap for a clear full-screen view */
  const heroArt = artImg(c, 'cd-hero-img');
  if (heroArt.tagName === 'IMG') heroArt.loading = 'eager';
  container.append(
    el('div', { class: 'cd-hero' },
      el('button', {
        class: 'back-btn',
        type: 'button',
        'aria-label': 'Back to harem',
        onclick: () => navigate('/market'),
      }, icon('back')),
      el('button', {
        class: 'cd-hero-btn',
        type: 'button',
        'aria-label': `View ${c.name} full size`,
        onclick: () => openImageViewer(c),
      }, heroArt),
    ),
  );

  /* Identity */
  container.append(
    el('section', { class: 'cd-head' },
      el('div', { class: 'cd-name-row' },
        el('h1', { class: 'cd-name', text: c.name }),
        el('span', { class: 'cd-owned-pill', text: `x${owned} owned` }),
      ),
      el('div', { class: 'cd-badges' },
        rarityBadge(c.rarity_name, c.rarity_emoji, c.rarity_color),
        c.event ? el('span', { class: 'event-badge', text: `${c.event} event` }) : null,
      ),
      el('div', { class: 'cd-meta' },
        el('span', { class: 'cd-meta-series', text: c.anime || 'Unknown series' }),
        el('span', { class: 'cd-meta-dot', text: '·' }),
        el('span', { text: `ID #${c.id}` }),
      ),
    ),
  );

  /* Collection summary */
  const statTiles = [
    el('div', { class: 'cd-stat' },
      el('b', { text: fmt(owned) }),
      el('span', { text: 'Owned' }),
    ),
    el('div', { class: 'cd-stat' + (ready < 1 ? ' is-zero' : '') },
      el('b', { text: fmt(ready) }),
      el('span', { text: 'Ready' }),
    ),
  ];
  if (locked > 0) {
    statTiles.push(el('div', { class: 'cd-stat is-locked' },
      el('b', { text: fmt(locked) }),
      el('span', { text: 'Locked' }),
    ));
  }

  container.append(
    el('div', { class: `cd-stats${statTiles.length === 2 ? ' two' : ''}` }, statTiles),
  );

  if (locked > 0) {
    container.append(
      el('div', { class: 'cd-locked-note' },
        el('span', { class: 'cd-locked-ic' }, icon('lock')),
        el('div', {},
          el('b', { text: `${locked} ${locked === 1 ? 'copy' : 'copies'} locked` }),
          el('span', { text: 'Reserved for an auction or trade. It comes back automatically when that ends.' }),
        ),
      ),
    );
  }

  /* Actions — one clear primary action, quiet secondary controls */
  const favLabel = el('span', { text: c.favorited ? 'Favorited' : 'Favorite' });
  const favBtn = el('button', {
    class: `cd-action ${c.favorited ? 'is-active' : ''}`,
    onclick: async () => {
      haptic();
      try {
        const res = await api.post(`/harem/${c.id}/favorite`);
        c.favorited = res.favorited;
        favBtn.classList.toggle('is-active', res.favorited);
        favLabel.textContent = res.favorited ? 'Favorited' : 'Favorite';
        toast(res.favorited ? 'Added to favorites' : 'Removed from favorites');
      } catch (e) { toast(e.message, 'error'); }
    },
  }, icon('heart'), favLabel);

  const sellBtn = el('button', {
    class: 'cd-action-primary',
    onclick: () => { haptic(); sellSheet(c); },
  }, icon('coins'), 'Sell a copy');

  const aucBtn = el('button', {
    class: 'cd-action',
    onclick: () => {
      haptic();
      if (c.available < 1) return toast('No unlocked copies available', 'error');
      navigate(`/create-auction?char=${c.id}`);
    },
  }, icon('gavel'), 'Auction');

  const tradeBtn = el('button', {
    class: 'cd-action',
    onclick: () => {
      haptic();
      if (c.available < 1) return toast('No unlocked copies available', 'error');
      navigate(`/trades/new?char=${c.id}`);
    },
  }, icon('swap'), 'Trade');

  const disabled = c.available < 1;
  if (disabled) {
    [sellBtn, aucBtn, tradeBtn].forEach((b) => {
      b.setAttribute('disabled', '');
    });
  }

  container.append(
    el('div', { class: 'cd-actions' },
      sellBtn,
      el('div', { class: 'cd-action-row' }, favBtn, aucBtn, tradeBtn),
    ),
  );

  /* Back to harem (keep the market Harem/Auction toggle visible) */
  container.append(
    el('button', { class: 'cd-back-link', onclick: () => navigate('/market') },
      icon('back'), 'Back to Harem',
    ),
  );
}

function emptyStateBox(title, sub) {
  return el('div', { class: 'empty-state mt-20' },
    el('div', { class: 'es-icon' }, icon('search')),
    el('h3', { text: title }),
    el('p', { text: sub || '' }),
  );
}

function renderPublicView(container, c) {
  const heroArt = artImg(c, 'cd-hero-img');
  if (heroArt.tagName === 'IMG') heroArt.loading = 'eager';
  container.append(
    el('div', { class: 'cd-hero' },
      el('button', {
        class: 'back-btn',
        type: 'button',
        'aria-label': 'Back',
        onclick: () => navigate('/market'),
      }, icon('back')),
      el('button', {
        class: 'cd-hero-btn',
        type: 'button',
        'aria-label': `View ${c.name} full size`,
        onclick: () => openImageViewer(c),
      }, heroArt),
    ),
    el('section', { class: 'cd-head' },
      el('h1', { class: 'cd-name', text: c.name }),
      el('div', { class: 'cd-badges' },
        rarityBadge(c.rarity_name, c.rarity_emoji, c.rarity_color),
      ),
      el('div', { class: 'cd-meta' },
        el('span', { class: 'cd-meta-series', text: c.anime || 'Unknown series' }),
        el('span', { class: 'cd-meta-dot', text: '·' }),
        el('span', { text: `ID #${c.id}` }),
      ),
    ),
    emptyStateBox("You don't own this character yet",
      `${c.name} (#${c.id}) · ${c.anime}. Catch it in the bot, spin for it, or win it at auction!`),
    el('button', { class: 'btn btn-primary btn-block', onclick: () => navigate('/spin') }, icon('zap'), 'Try your luck'),
  );
}

/* ---------- Full-screen artwork ---------- */
function fullImageSrc(c) {
  const ver = window.__IMG_VER || '1';
  if (c?.id != null) return `/api/v1/characters/${c.id}/image${ver ? '?v=' + ver : ''}`;
  return c?.img_url || '';
}

function openImageViewer(c) {
  const src = fullImageSrc(c);
  if (!src) return;
  const root = document.getElementById('overlay-root') || document.body;
  const img = el('img', {
    class: 'cd-lightbox-img',
    src,
    alt: c.name || '',
    referrerpolicy: 'no-referrer',
  });
  const overlay = el('div', {
    class: 'cd-lightbox',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': c.name || 'Character artwork',
  },
    el('button', { class: 'cd-lightbox-close', type: 'button', 'aria-label': 'Close image' }, icon('x')),
    img,
  );

  const prevOverflow = document.body.style.overflow;
  const close = () => {
    document.removeEventListener('keydown', onKey);
    document.body.style.overflow = prevOverflow;
    overlay.remove();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target === img || e.target.closest('.cd-lightbox-close')) close();
  });
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', onKey);
  root.append(overlay);
}

/* ---------- Sell sheet ---------- */
function sellSheet(c) {
  let qty = 1;
  const totalEl = el('b', { class: 'gold fs-18', text: fmt(c.value) });

  const qtyVal = el('span', { class: 'qty-val', text: String(qty) });
  const content = el('div', {},
    el('div', { class: 'sheet-title', text: `Sell ${c.name}` }),
    el('p', { class: 'sheet-sub', text: `You have ${c.available} available to sell. You get ${fmt(c.value)} coins for each.` }),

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
