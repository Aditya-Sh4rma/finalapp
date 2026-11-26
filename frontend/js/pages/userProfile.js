import { api } from '../api.js?v=20261126ad';
import { navigate, onCleanup } from '../router.js?v=20261126ad';
import { haptic } from '../tg.js?v=20261126ad';
import { openRelationshipList, formatPercent } from '../social.js?v=20261126ad';
import { el, icon, fmt, toast, artImg, openSheet, copyText } from '../ui.js?v=20261126ad';
import { badgeEl } from '../badges.js?v=20261126ad';
import { openBadgeSheet } from '../premium.js?v=20261126ad';
import { applyProfileTheme } from '../profileTheme.js?v=20261126ad';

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

function initial(name) {
  return (name || '?').trim().charAt(0).toUpperCase() || '?';
}

function goBack() {
  haptic();
  if (history.length > 1) history.back();
  else navigate('/leaderboard');
}

function backButton() {
  return el('button', {
    class: 'pr-circle pr-back',
    type: 'button',
    'aria-label': 'Back',
    onclick: goBack,
  }, icon('back', '', 1.8));
}

function avatarContent(profile, name) {
  const url = profile.avatar_url || profile.photo_url;
  if (!url) return el('span', { text: initial(name) });
  const img = el('img', {
    src: url,
    alt: '',
    loading: 'eager',
    decoding: 'async',
    fetchpriority: 'high',
    referrerpolicy: 'no-referrer',
  });
  img.addEventListener('error', () => {
    img.replaceWith(el('span', { text: initial(name) }));
  });
  return img;
}

function collectionCard(card) {
  const btn = el('button', {
    class: 'pr-card',
    type: 'button',
    'data-card-id': String(card.id),
    'aria-label': `View ${card.name || 'character'}`,
    onclick: () => { haptic(); navigate(`/char/${card.id}`); },
  }, artImg(card, 'pr-card-img'));
  const owned = Number(card.owned);
  if (Number.isFinite(owned) && owned > 0) {
    btn.append(el('span', { class: 'pr-count', text: `x${owned}` }));
  }
  return btn;
}

function confirmSheet({ title, body, action, onConfirm }) {
  const actionBtn = el('button', {
    class: 'pr-sheet-action pr-sheet-danger',
    type: 'button',
    text: action,
  });
  const cancelBtn = el('button', {
    class: 'pr-sheet-action pr-sheet-cancel',
    type: 'button',
    text: 'Cancel',
  });
  const content = el('div', {},
    el('h2', { class: 'pr-sheet-title', text: title }),
    el('p', { class: 'pr-sheet-body', text: body }),
    el('div', { class: 'pr-sheet-actions' }, actionBtn, cancelBtn));
  const ov = openSheet(content, { sheetClass: 'pr-sheet' });
  if (!ov) return;
  cancelBtn.onclick = () => ov.close();
  actionBtn.onclick = () => {
    ov.close();
    onConfirm();
  };
}

function renderSkeleton(container) {
  container.append(
    el('section', { class: 'pr-page', 'aria-busy': 'true' },
      el('div', { class: 'pr-skel pr-skel-banner' }),
      el('div', { class: 'pr-skel-row' },
        el('div', { class: 'pr-skel pr-skel-avatar' }),
        el('div', { style: 'display:flex;gap:8px' },
          el('div', { class: 'pr-skel', style: 'width:104px;height:40px;border-radius:20px' }),
          el('div', { class: 'pr-skel', style: 'width:96px;height:40px;border-radius:20px' }))),
      el('div', { class: 'pr-skel pr-skel-line title' }),
      el('div', { class: 'pr-skel pr-skel-line short' }),
      el('div', { class: 'pr-skel pr-skel-line short' }),
      el('div', { class: 'pr-skel pr-skel-line title', style: 'width:42%;margin-top:26px' }),
      el('div', { class: 'pr-grid', style: 'margin-top:12px' },
        el('div', { class: 'pr-skel', style: 'height:220px' }),
        el('div', { class: 'pr-skel', style: 'height:220px' }))));
}

function renderError(container, retry, back = true) {
  container.innerHTML = '';
  container.append(
    el('section', { class: 'pr-page', style: 'position:relative' },
      back ? backButton() : null,
      el('div', { class: 'pr-error' },
        el('p', { text: "Couldn't load this profile" }),
        el('button', {
          class: 'pr-retry',
          type: 'button',
          onclick: retry,
        }, 'Retry'))));
}

export async function render(container, params) {
  const userId = Number(params.id);
  if (!Number.isInteger(userId)) {
    renderError(container, () => render(container, params), false);
    return;
  }

  renderSkeleton(container);

  let profile;
  try {
    profile = await api.get(`/users/${userId}`);
  } catch (_) {
    renderError(container, () => render(container, params));
    return;
  }

  if (profile.is_self) {
    navigate('/profile');
    return;
  }

  container.innerHTML = '';
  const root = el('section', { class: 'pr-page' });
  container.append(root);

  const state = { ...profile };
  applyProfileTheme(root, state.premium_style);
  const name = state.name || state.display_name || state.first_name
    || `Player ${state.id}`;
  const registered = state.is_registered !== false;

  /* ----- banner ----- */
  const banner = el('div', { class: 'pr-banner' });
  if (state.banner_url) {
    const img = el('img', {
      src: state.banner_url,
      alt: '',
      loading: 'eager',
      decoding: 'async',
      fetchpriority: 'high',
      referrerpolicy: 'no-referrer',
    });
    img.addEventListener('error', () => img.remove());
    banner.append(img);
  }
  banner.append(backButton());

  /* ----- avatar + actions ----- */
  const avatar = el('div', { class: 'pr-avatar' }, avatarContent(state, name));
  const repBtn = el('button', {
    class: 'pr-action pr-rep',
    type: 'button',
    'aria-pressed': String(!!state.rep_given),
  });
  const followBtn = el('button', {
    class: 'pr-action pr-follow',
    type: 'button',
    'aria-pressed': String(!!state.is_following),
  });
  const actions = el('div', { class: 'pr-actions' }, repBtn, followBtn);
  const avatarRow = el('div', { class: 'pr-avatar-row' },
    avatar, registered ? actions : null);

  /* ----- identity ----- */
  const nameSpan = el('span', { text: name });
  const style = state.premium_style;
  if ((style?.premium || style?.staff) && style.name_color) {
    const light = ['ivory', 'soda'].includes(
      document.documentElement.dataset.theme);
    nameSpan.style.color = light
      ? (style.name_color_light || style.name_color)
      : style.name_color;
  }
  const nameEl = el('h1', { class: 'pr-name' },
    nameSpan,
    badgeEl(state.badge, {
      size: 20,
      onClick: state.badge === 'star'
        ? () => { haptic(); openBadgeSheet({ badge: state.badge, name }); }
        : null,
    }),
  );
  const idBtn = el('button', {
    class: 'pr-id',
    type: 'button',
    'aria-label': `Copy ID ${state.id}`,
    onclick: () => { haptic(); copyText(state.id, 'ID copied'); },
  }, el('span', { text: `ID ${state.id}` }), icon('copy', '', 1.8));
  const bio = (state.bio || '').trim();
  const bioEl = el('p', { class: 'pr-bio', text: bio });
  bioEl.hidden = !bio;

  const repValue = el('b', { text: formatPercent(state.reputation_percent) });
  const repStat = el('span', { class: 'pr-stat rep' },
    repValue, el('span', { text: 'Reputation' }));
  const followerValue = el('b', { text: statText(state.followers_count) });
  const followerLabel = el('span', {
    text: Number(state.followers_count) === 1 ? 'Follower' : 'Followers',
  });
  const followersStat = el('button', {
    class: 'pr-stat followers',
    type: 'button',
    disabled: registered ? null : '',
    onclick: registered
      ? () => { haptic(); openRelationshipList(state.id, 'followers'); }
      : null,
  }, followerValue, followerLabel);
  const stats = el('div', { class: 'pr-stats' }, repStat, followersStat);

  /* ----- pinned characters (read-only, sorted to the front) ----- */
  const pinnedCards = Array.isArray(state.pinned_characters)
    ? state.pinned_characters : [];
  const pinnedIds = new Set(pinnedCards.map((card) => Number(card.id)));

  /* ----- collection header ----- */
  const colCount = el('span', { class: 'pr-col-count', text: '…' });
  const colHead = el('div', { class: 'pr-col-head' },
    el('h2', { class: 'pr-col-title' },
      el('span', { text: 'Collection' }), colCount));

  const grid = el('div', { class: 'pr-grid' });
  const loadedItems = [];
  const collectionHost = el('div', {}, grid);
  const sentinel = el('div', { style: 'height:1px' });

  root.append(
    banner,
    avatarRow,
    nameEl,
    idBtn,
    bioEl,
    stats,
    colHead,
    collectionHost,
    sentinel,
  );

  let repBusy = false;
  let followBusy = false;

  /* Both labels live in the same grid cell so switching state never changes
     the button width. Only the active one is rendered. */
  function actionLabel(activeLabel, labels) {
    const box = el('span', { class: 'pr-action-labels' });
    labels.forEach((label) => {
      const active = label === activeLabel;
      box.append(el('span', {
        class: 'pr-action-label' + (active ? ' is-active' : ''),
        'aria-hidden': active ? null : 'true',
        text: label,
      }));
    });
    return box;
  }

  function paintActions() {
    repBtn.classList.toggle('is-on', !!state.rep_given);
    repBtn.setAttribute('aria-pressed', String(!!state.rep_given));
    repBtn.disabled = repBusy || (!state.rep_given && !state.can_give_rep);
    repBtn.innerHTML = '';
    repBtn.append(
      icon(state.rep_given ? 'star-filled' : 'star', '', 1.8),
      actionLabel(state.rep_given ? 'Rep given' : 'Give rep',
        ['Give rep', 'Rep given']));

    followBtn.classList.toggle('is-on', !!state.is_following);
    followBtn.setAttribute('aria-pressed', String(!!state.is_following));
    followBtn.disabled = followBusy
      || (!state.is_following && !state.can_follow);
    followBtn.innerHTML = '';
    followBtn.append(
      icon(state.is_following ? 'check' : 'plus', '', 1.8),
      actionLabel(state.is_following ? 'Following' : 'Follow',
        ['Follow', 'Following']));
  }

  function setFollowers(count) {
    const n = Number(count);
    if (!Number.isFinite(n)) return;
    state.followers_count = n;
    followerValue.textContent = statText(n);
    followerLabel.textContent = n === 1 ? 'Follower' : 'Followers';
  }

  function setReputation(value) {
    state.reputation_percent = value;
    repValue.textContent = formatPercent(value);
    repStat.setAttribute(
      'aria-label', `Reputation ${formatPercent(value)}`);
  }

  async function doFollow() {
    if (followBusy || state.is_following || !state.can_follow) return;
    const previous = state.followers_count;
    followBusy = true;
    state.is_following = true;
    setFollowers(previous + 1);
    paintActions();
    try {
      const res = await api.post(`/users/${state.id}/follow`);
      state.is_following = !!res.following;
      setFollowers(res.followers_count);
      paintActions();
      haptic();
    } catch (e) {
      state.is_following = false;
      setFollowers(previous);
      paintActions();
      toast(e.message || "Couldn't update. Try again.", 'error');
      haptic('error');
    } finally {
      followBusy = false;
      paintActions();
    }
  }

  async function doUnfollow() {
    if (followBusy || !state.is_following) return;
    const previous = state.followers_count;
    followBusy = true;
    state.is_following = false;
    setFollowers(Math.max(0, previous - 1));
    paintActions();
    try {
      const res = await api.del(`/users/${state.id}/follow`);
      state.is_following = !!res.following;
      setFollowers(res.followers_count);
      paintActions();
      haptic();
    } catch (e) {
      state.is_following = true;
      setFollowers(previous);
      paintActions();
      toast(e.message || "Couldn't update. Try again.", 'error');
      haptic('error');
    } finally {
      followBusy = false;
      paintActions();
    }
  }

  async function doGiveRep() {
    if (repBusy || state.rep_given || !state.can_give_rep) return;
    repBusy = true;
    state.rep_given = true;
    paintActions();
    try {
      const res = await api.post(`/users/${state.id}/rep`);
      state.rep_given = true;
      state.can_give_rep = false;
      setReputation(res.reputation_percent);
      paintActions();
      haptic();
      toast(`Rep given to ${name}`);
    } catch (e) {
      state.rep_given = false;
      paintActions();
      toast(e.message || "Couldn't update. Try again.", 'error');
      haptic('error');
    } finally {
      repBusy = false;
      paintActions();
    }
  }

  async function doRemoveRep() {
    if (repBusy || !state.rep_given) return;
    repBusy = true;
    state.rep_given = false;
    paintActions();
    try {
      const res = await api.del(`/users/${state.id}/rep`);
      state.rep_given = false;
      state.can_give_rep = true;
      setReputation(res.reputation_percent);
      paintActions();
      haptic();
      toast('Rep removed');
    } catch (e) {
      state.rep_given = true;
      paintActions();
      toast(e.message || "Couldn't update. Try again.", 'error');
      haptic('error');
    } finally {
      repBusy = false;
      paintActions();
    }
  }

  followBtn.addEventListener('click', () => {
    if (state.is_following) {
      confirmSheet({
        title: `Unfollow ${name}?`,
        body: "You'll stop following this user.",
        action: 'Unfollow',
        onConfirm: doUnfollow,
      });
    } else {
      doFollow();
    }
  });

  repBtn.addEventListener('click', () => {
    if (state.rep_given) {
      confirmSheet({
        title: 'Remove your rep?',
        body: `${name} will lose the rep you gave.`,
        action: 'Remove rep',
        onConfirm: doRemoveRep,
      });
    } else {
      doGiveRep();
    }
  });

  paintActions();

  /* ----- collection (rarest first, silent pagination) ----- */
  let page = 0;
  let loading = false;
  let done = false;
  let totalCount = 0;

  const cardNodes = new Map();

  function gridCard(card) {
    const id = Number(card.id);
    let node = cardNodes.get(id);
    if (!node) {
      node = collectionCard(card);
      cardNodes.set(id, node);
    }
    return node;
  }

  function renderGrid() {
    const frag = document.createDocumentFragment();
    pinnedCards.forEach((card) => frag.append(gridCard(card)));
    loadedItems.forEach((card) => {
      if (pinnedIds.has(Number(card.id))) return;
      frag.append(gridCard(card));
    });
    /* Reuse nodes so scrolling to the next page never destroys decoded
       images or collapses the document height for a frame. */
    grid.replaceChildren(frag);
  }

  function appendItems(items) {
    items.forEach((card) => {
      if (pinnedIds.has(Number(card.id))) return;
      const node = gridCard(card);
      if (!node.isConnected) grid.append(node);
    });
  }

  function showEmpty() {
    grid.innerHTML = '';
    grid.style.display = 'none';
    colCount.textContent = '0 characters';
    collectionHost.append(el('p', {
      class: 'pr-empty is-center',
      text: 'No characters yet',
    }));
  }

  async function loadPage() {
    if (loading || done || !root.isConnected) return;
    loading = true;
    if (page === 0) {
      grid.innerHTML = '';
      grid.append(
        el('div', { class: 'pr-skel', style: 'height:220px' }),
        el('div', { class: 'pr-skel', style: 'height:220px' }));
    }
    try {
      const res = await api.get(`/users/${state.id}/collection`, {
        page: page + 1,
        limit: COLLECTION_PAGE_SIZE,
        sort: 'rarity',
      });
      if (!root.isConnected) return;
      page += 1;
      if (page === 1) {
        loadedItems.length = 0;
        totalCount = Number(res.total) || 0;
        colCount.textContent = `${statText(totalCount)} `
          + (totalCount === 1 ? 'character' : 'characters');
        if (!totalCount) {
          showEmpty();
          done = true;
          return;
        }
      }
      const items = res.items || [];
      items.forEach((item) => loadedItems.push(item));
      if (page === 1) renderGrid();
      else appendItems(items);
      done = !res.has_more;
    } catch (e) {
      if (page === 0) {
        grid.innerHTML = '';
        grid.style.display = 'none';
        colCount.textContent = 'Collection';
        collectionHost.append(el('p', {
          class: 'pr-empty is-center',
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

  loadPage();
  observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) loadPage();
  }, { rootMargin: '320px 0px' });
  observer.observe(sentinel);
  onCleanup(() => observer && observer.disconnect());
}
