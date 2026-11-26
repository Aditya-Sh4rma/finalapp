import { coin } from '../coin.js?v=20261126ae';
import { api } from '../api.js?v=20261126ae';
import { store } from '../store.js?v=20261126ae';
import { navigate } from '../router.js?v=20261126ae';
import { el, icon, fmt, toast, confirmDialog, openSheet } from '../ui.js?v=20261126ae';
import { haptic } from '../tg.js?v=20261126ae';
import { openUserSearch } from '../userDirectory.js?v=20261126ae';
import {
  copiesLabel,
  lockedCopiesMessage,
  normalizeSeries,
  rarityColorFor,
} from '../characterDetailMeta.js?v=20261126ae';

const P_FAVORITE = '<path d="M19.5 12.572l-7.5 7.428l-7.5 -7.428a5 5 0 1 1 7.5 -6.566a5 5 0 1 1 7.5 6.572"/>';
const P_SELL = '<circle cx="7.5" cy="7.5" r="1"/><path d="M3 6v5.172a2 2 0 0 0 .586 1.414l7.71 7.71a2.41 2.41 0 0 0 3.408 0l5.592 -5.592a2.41 2.41 0 0 0 0 -3.408l-7.71 -7.71a2 2 0 0 0 -1.414 -.586h-5.172a3 3 0 0 0 -3 3z"/>';
const P_AUCTION = '<rect x="9.5" y="5" width="11" height="6" rx="1.8" transform="rotate(45 15 8)"/><path d="M12.4 10.6L4.6 18.4"/><path d="M3.5 21h9"/>';
const P_TRADE = '<path d="M7 10h14l-4 -4"/><path d="M17 14h-14l4 4"/>';

export async function render(container, params) {
  const charId = parseInt(params.id, 10);
  container.innerHTML = '';
  const page = el('section', { class: 'chd-page' });
  const content = el('div', { class: 'chd-content' });
  page.append(buildHeader(), content);
  container.append(page);

  if (!Number.isInteger(charId)) {
    renderError(content, () => render(container, params));
    return;
  }

  async function load() {
    renderSkeleton(content);
    try {
      const c = await api.get(`/harem/${charId}`);
      if (!page.isConnected) return;
      content.replaceChildren(buildHero(c), buildSheet(c));
    } catch (_) {
      if (!page.isConnected) return;
      renderError(content, load);
    }
  }

  await load();
}

function buildHeader() {
  const searchBtn = el('button', {
    class: 'chd-icon-btn',
    type: 'button',
    'aria-label': 'Search players',
    onclick: () => { haptic('light'); openUserSearch(); },
  }, icon('search', '', 1.9));

  const coinBtn = el('button', {
    class: 'chd-coin',
    type: 'button',
    'aria-label': 'Coins',
    onclick: () => { haptic('light'); navigate('/transactions'); },
  }, coin(17), el('span', { text: fmt(store.coins) }));

  const bellBtn = el('button', {
    class: 'chd-icon-btn',
    type: 'button',
    'aria-label': 'Notifications',
    onclick: () => { haptic('light'); navigate('/notifications'); },
  }, icon('bell', '', 1.9));
  const unread = Number(store.me?.unread_notifications) || 0;
  if (unread > 0) {
    bellBtn.append(el('span', {
      class: 'chd-bell-dot',
      text: unread > 99 ? '99+' : String(unread),
    }));
  }

  return el('header', { class: 'chd-header' },
    el('h1', { class: 'chd-header-title', text: 'Waifu Realm' }),
    searchBtn,
    coinBtn,
    bellBtn,
  );
}

function renderSkeleton(content) {
  content.replaceChildren(
    el('div', { class: 'chd-hero chd-hero-skel' }),
    el('section', { class: 'chd-sheet chd-sheet-skel' },
      el('div', { class: 'chd-skel-line chd-skel-name' }),
      el('div', { class: 'chd-skel-line chd-skel-series' }),
      el('div', { class: 'chd-skel-actions' },
        ...Array.from({ length: 4 }, () => el('span', { class: 'chd-skel-circle' }))),
    ),
  );
}

function renderError(content, retry) {
  content.replaceChildren(
    el('div', { class: 'chd-error' },
      el('button', {
        class: 'chd-error-back',
        type: 'button',
        'aria-label': 'Back',
        onclick: goBack,
      }, icon('back', '', 2)),
      el('p', { class: 'chd-error-text', text: "Couldn't load this character." }),
      el('button', {
        class: 'chd-retry',
        type: 'button',
        text: 'Try again',
        onclick: () => retry(),
      }),
    ),
  );
}

function buildHero(c) {
  const owned = Number(c.owned) || 0;
  const ver = window.__IMG_VER || '1';
  const src = `/api/v1/characters/${c.id}/image?v=${encodeURIComponent(ver)}&w=1200&fmt=webp`;
  const img = el('img', {
    class: 'chd-hero-img',
    src,
    alt: c.name || 'Character artwork',
    loading: 'eager',
    decoding: 'async',
    fetchpriority: 'high',
    referrerpolicy: 'no-referrer',
  });
  const caption = el('span', {
    class: 'chd-img-error',
    text: "Couldn't load image",
    hidden: true,
  });
  img.addEventListener('load', () => img.classList.add('is-loaded'));
  img.addEventListener('error', () => {
    img.hidden = true;
    caption.hidden = false;
  });

  const hero = el('div', { class: 'chd-hero' }, img, caption);
  const toggler = el('button', {
    class: 'chd-art-toggle',
    type: 'button',
    'aria-label': 'Hide details',
    'aria-expanded': 'true',
  });
  hero.append(toggler);
  hero.append(el('button', {
    class: 'chd-glass chd-back',
    type: 'button',
    'aria-label': 'Back',
    onclick: () => { haptic('light'); goBack(); },
  }, icon('back', '', 2)));
  if (owned > 0) {
    hero.append(el('span', {
      class: 'chd-copies',
      role: 'status',
      'aria-label': `Copies owned: ${fmt(owned)}`,
      text: copiesLabel(owned),
    }));
  }
  function toggleDetails() {
    const page = hero.closest('.chd-page');
    const sheet = page && page.querySelector('.chd-sheet');
    if (!sheet) return;
    const collapsed = page.classList.toggle('is-artwork');
    toggler.setAttribute('aria-expanded', String(!collapsed));
    toggler.setAttribute('aria-label', collapsed ? 'Show details' : 'Hide details');
    sheet.inert = collapsed;
    sheet.setAttribute('aria-hidden', String(collapsed));
    haptic('light');
  }
  toggler.addEventListener('click', toggleDetails);
  return hero;
}

function buildSheet(c) {
  const owned = Number(c.owned) || 0;
  const theme = document.documentElement.dataset.theme || 'sakura';
  const rarityColor = rarityColorFor(c.rarity, theme, c.rarity_color);
  const series = normalizeSeries(c.anime) || 'Unknown series';

  const nameRow = el('div', { class: 'chd-name-row' },
    el('h2', { class: 'chd-name', text: c.name || 'Unknown' }),
    el('span', { class: 'chd-id', text: `#${c.id}` }),
  );
  const seriesLine = el('div', { class: 'chd-series', text: series });
  const rarityLine = el('div', { class: 'chd-rarity' },
    el('span', {
      class: 'chd-rarity-dot',
      style: `background:${rarityColor}`,
      'aria-hidden': 'true',
    }),
    el('span', { text: c.rarity_name || 'Unknown' }),
  );
  rarityLine.style.color = rarityColor;

  return el('section', { class: 'chd-sheet' },
    nameRow,
    seriesLine,
    rarityLine,
    buildActions(c, owned),
  );
}

function buildActions(c, owned) {
  let actionBusy = false;

  async function guardFreeCopy(open) {
    if (actionBusy) return;
    actionBusy = true;
    haptic('light');
    try {
      const fresh = await api.get(`/harem/${c.id}`);
      Object.assign(c, fresh);
      if (Number(c.available) < 1) {
        haptic('error');
        toast(lockedCopiesMessage(c.locked || 0));
        return;
      }
      open();
    } catch (_) {
      toast("Couldn't check copies. Try again.", 'error');
    } finally {
      actionBusy = false;
    }
  }

  const favorite = favoriteAction(c);
  const row = el('div', { class: 'chd-actions' + (owned > 0 ? '' : ' single') }, favorite);
  if (owned > 0) {
    row.append(
      plainAction('Sell', 'Sell at a fixed price', P_SELL,
        () => guardFreeCopy(() => sellSheet(c))),
      plainAction('Auction', 'Auction', P_AUCTION,
        () => guardFreeCopy(() => navigate(`/create-auction?char=${c.id}`))),
      plainAction('Trade', 'Trade', P_TRADE,
        () => guardFreeCopy(() => navigate(`/trades/new?char=${c.id}`))),
    );
  }
  return row;
}

function actionIcon(path, filled = false) {
  const node = el('span', { class: 'chd-action-icon' });
  node.innerHTML = `<svg viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  return node;
}

function actionButton(label, aria, iconNode, onClick) {
  const circle = el('span', { class: 'chd-action-circle' }, iconNode);
  const btn = el('button', {
    class: 'chd-action',
    type: 'button',
    'aria-label': aria,
    onclick: onClick,
  }, circle, el('span', { class: 'chd-action-label', text: label }));
  return { btn, circle };
}

function plainAction(label, aria, path, onClick) {
  return actionButton(label, aria, actionIcon(path), () => {
    haptic('light');
    onClick();
  }).btn;
}

function favoriteAction(c) {
  let favorited = !!c.favorited;
  let busy = false;

  const iconNode = actionIcon(P_FAVORITE, favorited);
  const { btn, circle } = actionButton('Favorite', 'Favorite', iconNode, () => {});
  btn.setAttribute('aria-pressed', String(favorited));
  btn.classList.toggle('is-active', favorited);

  function paint() {
    circle.replaceChildren(actionIcon(P_FAVORITE, favorited));
    btn.classList.toggle('is-active', favorited);
    btn.setAttribute('aria-pressed', String(favorited));
  }

  btn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    haptic('light');
    const previous = favorited;
    favorited = !previous;
    c.favorited = favorited;
    paint();
    try {
      const res = await api.post(`/harem/${c.id}/favorite`);
      favorited = !!res.favorited;
      c.favorited = favorited;
      paint();
    } catch (_) {
      favorited = previous;
      c.favorited = previous;
      paint();
      haptic('error');
      toast("Couldn't update. Try again.", 'error');
    } finally {
      busy = false;
    }
  });

  return btn;
}

function goBack() {
  haptic('light');
  /* The Harem restores its saved scroll position when re-entered. */
  navigate('/market');
}

/* ---------- Existing fixed-price sell flow ---------- */
function sellSheet(c) {
  let qty = 1;
  const totalEl = el('b', { text: fmt(c.value) });
  const qtyVal = el('span', { class: 'qty-val', text: String(qty) });
  const breakdown = el('small', { text: `1 × ${fmt(c.value)} coins` });

  const content = el('div', { class: 'sell-sheet' },
    el('div', { class: 'sheet-title', text: `Sell ${c.name}` }),
    el('p', {
      class: 'sheet-sub',
      text: 'Choose how many spare copies to sell at the fixed value.',
    }),

    el('div', { class: 'sell-summary' },
      el('div', { class: 'sell-summary-col' },
        el('span', { class: 'sell-k', text: 'Available' }),
        el('b', { class: 'sell-v', text: `${fmt(c.available)} ${c.available === 1 ? 'copy' : 'copies'}` })),
      el('span', { class: 'sell-summary-sep' }),
      el('div', { class: 'sell-summary-col' },
        el('span', { class: 'sell-k', text: 'Value each' }),
        el('b', { class: 'sell-v' }, coin(15), fmt(c.value)))),

    el('div', { class: 'form-label', text: 'Quantity' }),
    el('div', { class: 'qty-picker' },
      el('button', {
        class: 'qty-btn',
        type: 'button',
        onclick: () => { qty = Math.max(1, qty - 1); sync(); },
        text: '−',
      }),
      qtyVal,
      el('button', {
        class: 'qty-btn',
        type: 'button',
        onclick: () => { qty = Math.min(c.available, qty + 1); sync(); },
        text: '+',
      }),
      el('span', { class: 'grow' }),
      el('button', {
        class: 'sell-max',
        type: 'button',
        text: 'Max',
        onclick: () => { qty = c.available; sync(); },
      })),

    el('div', { class: 'sell-receive' },
      el('div', { class: 'sell-receive-copy' },
        el('span', { text: 'You receive' }),
        breakdown),
      el('span', { class: 'sell-total' }, coin(22), totalEl)),

    el('p', { class: 'sell-note', text: 'Sold copies leave your harem immediately.' }),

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
    breakdown.textContent = `${qty} × ${fmt(c.value)} coins`;
  }

  const ov = openSheet(content);
}
