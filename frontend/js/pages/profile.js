import { api } from '../api.js?v=20261119b';
import { store } from '../store.js?v=20261119b';
import { navigate, onCleanup } from '../router.js?v=20261119b';
import { haptic } from '../tg.js?v=20261119b';
import { openRelationshipList, formatPercent } from '../social.js?v=20261119b';
import { el, icon, fmt, toast, artImg, copyText, openSheet } from '../ui.js?v=20261119b';
import { badgeEl } from '../badges.js?v=20261119b';
import { buyPremium, openBadgePicker } from '../premium.js?v=20261119b';

const COLLECTION_PAGE_SIZE = 12;

function statText(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  if (n >= 1000000) {
    const v = Math.round((n / 1000000) * 10) / 10;
    return `${String(v).replace(/\.0$/, '')}M`;
  }
  if (n >= 10000) {
    const v = Math.round((n / 1000) * 10) / 10;
    return `${String(v).replace(/\.0$/, '')}K`;
  }
  return fmt(n);
}

function displayName(profile) {
  return profile.name || profile.display_name || profile.first_name
    || `Player ${profile.id}`;
}

function initial(name) {
  return (name || '?').trim().charAt(0).toUpperCase() || '?';
}

function avatarFallback(name) {
  return el('span', { class: 'pr-avatar-fallback', text: initial(name) });
}

function avatarContent(profile) {
  const name = displayName(profile);
  const url = profile.avatar_url || profile.photo_url;
  if (!url) return avatarFallback(name);
  const img = el('img', {
    src: url,
    alt: '',
    loading: 'eager',
    decoding: 'async',
    fetchpriority: 'high',
    referrerpolicy: 'no-referrer',
  });
  img.addEventListener('error', () => img.replaceWith(avatarFallback(name)));
  return img;
}

function characterCard(card, { pinned = false, onTogglePin = null } = {}) {
  const wrap = el('div', { class: 'pr-card-wrap' });
  const btn = el('button', {
    class: 'pr-card',
    type: 'button',
    'aria-label': `View ${card.name || 'character'}`,
    onclick: () => { haptic(); navigate(`/char/${card.id}`); },
  }, artImg(card, 'pr-card-img'));
  const owned = Number(card.owned);
  if (Number.isFinite(owned) && owned > 0) {
    btn.append(el('span', { class: 'pr-count', text: `x${owned}` }));
  }
  wrap.append(btn);

  if (onTogglePin) {
    const pinBtn = el('button', {
      class: 'pr-pin-btn' + (pinned ? ' is-on' : ''),
      type: 'button',
      'data-pin-id': String(card.id),
      'data-pin-name': card.name || 'character',
      'aria-label': `${pinned ? 'Unpin' : 'Pin'} ${card.name || 'character'}`,
      'aria-pressed': String(pinned),
    }, icon('pin', '', 1.7));
    pinBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onTogglePin(card);
    });
    wrap.append(pinBtn);
  }

  if (pinned) {
    wrap.append(el('span', { class: 'pr-pin-tag', text: 'Pinned' }));
  }
  return wrap;
}

function skeletonGrid(count = 4) {
  const grid = el('div', { class: 'pr-grid', 'aria-hidden': 'true' });
  for (let i = 0; i < count; i += 1) {
    grid.append(el('div', {
      class: 'pr-skel',
      style: 'height:220px',
    }));
  }
  return grid;
}

function renderSkeleton(container) {
  container.append(
    el('section', { class: 'pr-page', 'aria-busy': 'true' },
      el('div', { class: 'pr-skel pr-skel-banner' }),
      el('div', { class: 'pr-skel-row' },
        el('div', { class: 'pr-skel pr-skel-avatar' }),
        el('div', { class: 'pr-skel pr-skel-edit' })),
      el('div', { class: 'pr-skel pr-skel-line title' }),
      el('div', { class: 'pr-skel pr-skel-line short' }),
      el('div', { class: 'pr-skel pr-skel-line short' }),
      skeletonGrid()));
}

function renderError(container, retry) {
  container.innerHTML = '';
  container.append(
    el('section', { class: 'pr-page' },
      el('div', { class: 'pr-error' },
        el('p', { text: "Couldn't load this profile" }),
        el('button', {
          class: 'pr-retry',
          type: 'button',
          onclick: retry,
        }, 'Retry'))));
}

export async function render(container) {
  let me = store.me;
  if (!me) {
    renderSkeleton(container);
    try {
      me = await store.refreshMe();
    } catch (_) {
      me = null;
    }
    if (!me) {
      renderError(container, () => render(container));
      return;
    }
  }

  container.innerHTML = '';
  const root = el('section', { class: 'pr-page' });
  container.append(root);

  let state = { ...me };
  let name = displayName(state);
  let bio = (state.bio || '').trim();
  let followingCount = Number(state.followers_count) || 0;

  let pinnedCards = Array.isArray(state.pinned_characters)
    ? state.pinned_characters.slice()
    : [];
  let pinnedIds = new Set(pinnedCards.map((card) => Number(card.id)));
  let canPin = !!state.can_pin_characters;
  let maxPinned = Number(state.max_pinned_characters) || 4;
  let pinBusy = false;

  /* ----- banner ----- */
  const banner = el('div', { class: 'pr-banner' });
  const settingsBtn = el('button', {
    class: 'pr-circle pr-settings',
    type: 'button',
    'aria-label': 'Settings',
    onclick: () => { haptic(); navigate('/settings'); },
  }, icon('settings', '', 1.8));

  function paintBanner(profile) {
    banner.innerHTML = '';
    const url = profile.banner_url;
    if (url) {
      const img = el('img', {
        src: url,
        alt: '',
        loading: 'eager',
        decoding: 'async',
        fetchpriority: 'high',
        referrerpolicy: 'no-referrer',
      });
      img.addEventListener('error', () => img.remove());
      banner.append(img);
    }
    banner.append(settingsBtn);
  }
  paintBanner(state);

  /* ----- avatar row ----- */
  const avatar = el('div', { class: 'pr-avatar' }, avatarContent(state));
  const editBtn = el('button', {
    class: 'pr-edit-btn',
    type: 'button',
    onclick: () => { haptic(); navigate('/profile/edit'); },
  }, 'Edit profile');
  const avatarRow = el('div', { class: 'pr-avatar-row' }, avatar, editBtn);

  /* ----- identity ----- */
  const nameEl = el('h1', { class: 'pr-name' });
  function paintName() {
    nameEl.textContent = '';
    nameEl.append(el('span', { text: name }));
    const badgeNode = badgeEl(state.badge, {
      size: 28,
      onClick: state.available_badges?.length
        ? () => {
            haptic();
            openBadgePicker(state, (fresh) => {
              if (fresh) applyProfile(fresh);
            });
          }
        : null,
    });
    if (badgeNode) nameEl.append(badgeNode);
  }
  paintName();
  const idBtn = el('button', {
    class: 'pr-id',
    type: 'button',
    'aria-label': `Copy ID ${state.id}`,
    onclick: () => { haptic(); copyText(state.id, 'ID copied'); },
  }, el('span', { text: `ID ${state.id}` }), icon('copy', '', 1.8));
  const bioEl = el('p', { class: 'pr-bio', text: bio });
  bioEl.hidden = !bio;

  const repValue = el('b', { text: formatPercent(state.reputation_percent) });
  const repStat = el('span', { class: 'pr-stat rep' },
    repValue, el('span', { text: 'Reputation' }));
  const followerValue = el('b', { text: statText(followingCount) });
  const followerLabel = el('span', {
    text: followingCount === 1 ? 'Follower' : 'Followers',
  });
  const followersStat = el('button', {
    class: 'pr-stat followers',
    type: 'button',
    onclick: () => { haptic(); openRelationshipList(state.id, 'followers'); },
  }, followerValue, followerLabel);
  const stats = el('div', { class: 'pr-stats' }, repStat, followersStat);

  /* ----- Premium card ----- */
  const premiumHost = el('div', { class: 'pr-premium-host' });

  function paintPremium() {
    premiumHost.textContent = '';
    if (state.is_admin) return;

    if (state.is_premium) {
      const until = state.premium_expires_at
        ? new Date(state.premium_expires_at)
        : null;
      const untilText = until && !Number.isNaN(until.getTime())
        ? `Active until ${until.toLocaleDateString()}`
        : 'Premium is active on this account.';
      const changeBtn = el('button', {
        class: 'pr-premium-change',
        type: 'button',
        text: 'Change badge',
        onclick: () => {
          haptic();
          openBadgePicker(state, (fresh) => {
            if (fresh) applyProfile(fresh);
          });
        },
      });
      changeBtn.hidden = !state.available_badges?.length;
      premiumHost.append(
        el('div', { class: 'pr-premium' },
          el('span', { class: 'pr-premium-star' }, badgeEl('star', { size: 28 })),
          el('div', { class: 'pr-premium-copy' },
            el('div', { class: 'pr-premium-title', text: 'Premium active' }),
            el('div', { class: 'pr-premium-sub', text: untilText }),
          ),
          changeBtn,
        ),
      );
      return;
    }

    const buyBtn = el('button', {
      class: 'pr-premium-buy',
      type: 'button',
      text: 'Buy',
    });
    buyBtn.onclick = async () => {
      if (buyBtn.disabled) return;
      haptic();
      buyBtn.disabled = true;
      buyBtn.textContent = 'Opening…';
      const ok = await buyPremium();
      if (root.isConnected) {
        buyBtn.disabled = false;
        buyBtn.textContent = 'Buy';
        if (store.me) applyProfile(store.me);
      }
      if (ok && root.isConnected) paintPremium();
    };
    premiumHost.append(
      el('div', { class: 'pr-premium' },
        el('span', { class: 'pr-premium-star' }, badgeEl('star', { size: 28 })),
        el('div', { class: 'pr-premium-copy' },
          el('div', { class: 'pr-premium-title', text: 'Premium' }),
          el('div', {
            class: 'pr-premium-sub',
            text: '50 Stars · Star badge, pins and chat perks',
          }),
        ),
        buyBtn,
      ),
    );
  }
  paintPremium();

  /* ----- pinned characters ----- */
  const pinnedCount = el('span', { class: 'pr-col-count' });
  const pinnedHead = el('div', { class: 'pr-col-head pr-pinned-head' },
    el('h2', { class: 'pr-col-title' },
      el('span', { text: 'Pinned' }), pinnedCount));
  const pinnedGrid = el('div', { class: 'pr-grid pr-pinned-grid' });
  const pinnedHost = el('div', { class: 'pr-pinned-host' }, pinnedGrid);
  pinnedHead.hidden = true;
  pinnedHost.hidden = true;

  /* ----- collection ----- */
  const colCount = el('span', { class: 'pr-col-count', text: '…' });
  const colHead = el('div', { class: 'pr-col-head' },
    el('h2', { class: 'pr-col-title' },
      el('span', { text: 'Collection' }), colCount),
    el('button', {
      class: 'pr-viewall',
      type: 'button',
      onclick: () => { haptic(); navigate('/market?tab=harem'); },
    }, 'View all'));

  const grid = el('div', { class: 'pr-grid' });
  const collectionHost = el('div', {});
  collectionHost.append(skeletonGrid());
  const sentinel = el('div', { style: 'height:1px' });

  root.append(
    banner,
    avatarRow,
    nameEl,
    idBtn,
    bioEl,
    stats,
    premiumHost,
    pinnedHead,
    pinnedHost,
    colHead,
    collectionHost,
    sentinel,
  );

  function setFollowers(profile) {
    const count = Number(profile.followers_count);
    if (!Number.isFinite(count)) return;
    followingCount = count;
    followerValue.textContent = statText(count);
    followerLabel.textContent = count === 1 ? 'Follower' : 'Followers';
  }

  function syncPinState() {
    canPin = !!state.can_pin_characters;
    const cap = Number(state.max_pinned_characters);
    if (Number.isFinite(cap) && cap > 0) maxPinned = cap;
    if (Array.isArray(state.pinned_characters)) {
      pinnedCards = state.pinned_characters.slice();
    } else if (Array.isArray(state.pinned_character_ids)) {
      const known = new Map(
        pinnedCards.map((card) => [Number(card.id), card]));
      pinnedCards = state.pinned_character_ids
        .map((id) => known.get(Number(id)))
        .filter(Boolean);
    } else {
      return;
    }
    pinnedIds = new Set(pinnedCards.map((card) => Number(card.id)));
  }

  function renderPinned() {
    pinnedGrid.innerHTML = '';
    const visible = canPin ? pinnedCards : [];
    pinnedHead.hidden = !visible.length;
    pinnedHost.hidden = !visible.length;
    if (!visible.length) return;
    pinnedCount.textContent = `${visible.length}/${maxPinned}`;
    visible.forEach((card) => {
      pinnedGrid.append(characterCard(card, {
        pinned: true,
        onTogglePin: togglePin,
      }));
    });
  }

  function refreshPinButtons() {
    root.querySelectorAll('.pr-pin-btn').forEach((btn) => {
      const id = Number(btn.dataset.pinId);
      const on = pinnedIds.has(id);
      const cardName = btn.dataset.pinName || 'character';
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.setAttribute('aria-label', `${on ? 'Unpin' : 'Pin'} ${cardName}`);
    });
  }

  function setPinButtonsBusy(busy) {
    root.querySelectorAll('.pr-pin-btn').forEach((btn) => {
      btn.disabled = busy;
    });
  }

  function openPinUpsell() {
    haptic();
    const buyBtn = el('button', {
      class: 'pr-sheet-action pr-sheet-premium',
      type: 'button',
      text: 'Buy Premium · 50 Stars',
    });
    const content = el('div', {},
      el('h2', {
        class: 'pr-sheet-title',
        text: 'Pin your favorite characters',
      }),
      el('p', {
        class: 'pr-sheet-body',
        text: 'Premium members can pin up to 4 characters at the top of their profile. Admins can do this too.',
      }),
      el('div', { class: 'pr-sheet-actions' }, buyBtn));
    const ov = openSheet(content, { sheetClass: 'pr-sheet' });
    buyBtn.onclick = async () => {
      if (buyBtn.disabled) return;
      haptic();
      buyBtn.disabled = true;
      buyBtn.textContent = 'Opening…';
      ov?.close();
      const ok = await buyPremium();
      if (!root.isConnected) return;
      if (store.me) applyProfile(store.me);
      if (ok) toast('You can now pin characters');
    };
  }

  async function togglePin(card) {
    if (pinBusy) return;
    haptic();
    if (!canPin) {
      openPinUpsell();
      return;
    }

    const id = Number(card.id);
    const currentlyPinned = pinnedIds.has(id);
    if (!currentlyPinned && pinnedCards.length >= maxPinned) {
      toast(`You can pin up to ${maxPinned} characters`);
      return;
    }

    const nextCards = currentlyPinned
      ? pinnedCards.filter((item) => Number(item.id) !== id)
      : [...pinnedCards, card];
    const ids = nextCards.map((item) => Number(item.id));
    pinBusy = true;
    setPinButtonsBusy(true);
    try {
      const res = await api.put('/me/pinned', { character_ids: ids });
      if (!root.isConnected) return;
      if (Array.isArray(res.pinned_characters)) {
        pinnedCards = res.pinned_characters.slice();
      } else {
        pinnedCards = nextCards;
      }
      pinnedIds = new Set(
        Array.isArray(res.pinned_character_ids)
          ? res.pinned_character_ids.map(Number)
          : ids);
      if (res.can_pin_characters !== undefined) {
        canPin = !!res.can_pin_characters;
      }
      const cap = Number(res.max_pinned_characters);
      if (Number.isFinite(cap) && cap > 0) maxPinned = cap;
      if (store.me) {
        store.me.pinned_character_ids = [...pinnedIds];
        store.me.pinned_characters = pinnedCards;
        store.me.can_pin_characters = canPin;
      }
      renderPinned();
      refreshPinButtons();
      toast(currentlyPinned
        ? 'Removed from pinned'
        : 'Pinned to your profile');
      haptic();
    } catch (e) {
      if (!root.isConnected) return;
      if (e.status === 403 && e.code === 'PREMIUM_REQUIRED') {
        canPin = false;
        renderPinned();
        refreshPinButtons();
        openPinUpsell();
      } else if (e.status === 403 && e.code === 'NOT_OWNED') {
        toast('You no longer own that character', 'error');
        haptic('error');
      } else {
        toast(e.message || 'Could not update pins', 'error');
        haptic('error');
      }
    } finally {
      pinBusy = false;
      if (root.isConnected) setPinButtonsBusy(false);
    }
  }

  function applyProfile(profile) {
    state = { ...state, ...profile };
    name = displayName(state);
    bio = (state.bio || '').trim();
    paintName();
    paintPremium();
    bioEl.textContent = bio;
    bioEl.hidden = !bio;
    avatar.innerHTML = '';
    avatar.append(avatarContent(state));
    paintBanner(state);
    repValue.textContent = formatPercent(state.reputation_percent);
    setFollowers(state);
    syncPinState();
    renderPinned();
    refreshPinButtons();
    if (store.me) Object.assign(store.me, profile);
    store.lastRefresh = Date.now();
    store.emit();
  }

  /* ----- collection (rarest first, auto-loads on scroll) ----- */
  let page = 0;
  let loading = false;
  let done = false;

  function showEmptyCollection() {
    grid.innerHTML = '';
    colCount.textContent = '0 characters';
    collectionHost.innerHTML = '';
    collectionHost.append(el('p', {
      class: 'pr-empty',
      text: 'No characters yet',
    }));
  }

  async function loadPage() {
    if (loading || done || !root.isConnected) return;
    loading = true;
    if (page === 0) {
      collectionHost.innerHTML = '';
      collectionHost.append(skeletonGrid(2));
    }
    try {
      const res = await api.get('/harem', {
        page: page + 1,
        limit: COLLECTION_PAGE_SIZE,
        sort: 'rarity',
      });
      if (!root.isConnected) return;
      page += 1;
      if (page === 1) {
        collectionHost.innerHTML = '';
        const total = Number(res.stats?.characters);
        colCount.textContent = Number.isFinite(total)
          ? `${statText(total)} ${total === 1 ? 'character' : 'characters'}`
          : '';
        if (!(res.items || []).length) {
          showEmptyCollection();
          done = true;
          return;
        }
        collectionHost.append(grid);
      }
      (res.items || []).forEach((item) => {
        grid.append(characterCard(item, { onTogglePin: togglePin }));
      });
      refreshPinButtons();
      done = !res.has_more;
    } catch (e) {
      if (!root.isConnected) return;
      if (page === 0) {
        collectionHost.innerHTML = '';
        colCount.textContent = 'Collection';
        collectionHost.append(el('p', {
          class: 'pr-empty',
          text: 'Could not load collection',
        }));
        toast(e.message || 'Could not load collection', 'error');
      }
      done = true;
    } finally {
      loading = false;
      if (!done && root.isConnected) maybeLoadMore();
    }
  }

  let observer = null;
  function maybeLoadMore() {
    if (!observer) return;
    const rect = sentinel.getBoundingClientRect();
    if (rect.top < window.innerHeight + 320) loadPage();
  }

  renderPinned();
  loadPage();
  observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) loadPage();
  }, { rootMargin: '320px 0px' });
  observer.observe(sentinel);
  onCleanup(() => observer && observer.disconnect());

  const cacheAge = Date.now() - (store.lastRefresh || 0);
  if (cacheAge > 15000) {
    store.refreshMe().then((fresh) => {
      if (fresh && root.isConnected) applyProfile(fresh);
    }).catch(() => {});
  }
}
