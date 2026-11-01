import { api } from '../api.js?v=20261031d';
import { navigate } from '../router.js?v=20261031d';
import { haptic } from '../tg.js?v=20261031d';
import { openRelationshipList, formatPercent } from '../social.js?v=20261031d';
import { el, icon, fmt, emptyState, toast, charCard, skeletonGrid } from '../ui.js?v=20261031d';

function initials(name) {
  return (name || '?').trim().charAt(0).toUpperCase() || '?';
}

function percentText(value) {
  return `Reputation: ${formatPercent(value)}`;
}

const COLLECTION_PAGE_SIZE = 12;

function publicCollectionCard(card) {
  const node = charCard(card, {
    count: card.owned,
    onClick: () => {
      haptic();
      navigate(`/char/${card.id}`);
    },
  });
  node.classList.add('up-col-card');
  return node;
}

function mountPublicCollection(host, userId) {
  const subtitle = el('p', { class: 'up-col-sub', text: 'Loading collection…' });
  const bodyHost = el('div', { class: 'up-col-body' });
  const grid = el('div', { class: 'up-col-grid' });
  const moreLabel = el('span', { text: 'Load more' });
  const moreBtn = el('button', {
    class: 'up-col-more',
    type: 'button',
    hidden: true,
  }, icon('chevron'), moreLabel);
  const foot = el('div', { class: 'up-col-foot' }, moreBtn);

  host.append(
    el('section', { class: 'up-collection' },
      el('div', { class: 'up-col-head' },
        el('div', {},
          el('h2', { text: 'Collection' }),
          subtitle,
        ),
      ),
      bodyHost,
      foot,
    ),
  );
  bodyHost.append(skeletonGrid(4));

  let page = 0;
  let busy = false;
  let finished = false;

  function emptyCollection() {
    return el('div', { class: 'up-col-empty' },
      el('span', { class: 'up-col-empty-ic' }, icon('grid')),
      el('p', { text: 'No characters yet.' }),
    );
  }

  function errorCollection(message) {
    return el('div', { class: 'up-col-error' },
      el('span', { class: 'up-col-error-ic' }, icon('x')),
      el('p', { text: message || 'Please try again.' }),
      el('button', {
        class: 'btn btn-ghost btn-sm',
        type: 'button',
        onclick: () => {
          bodyHost.innerHTML = '';
          bodyHost.append(skeletonGrid(4));
          load();
        },
      }, 'Retry'),
    );
  }

  async function load() {
    if (busy || finished) return;
    busy = true;
    moreBtn.disabled = true;
    moreLabel.textContent = 'Loading…';
    try {
      const res = await api.get(`/users/${userId}/collection`, {
        page: page + 1,
        limit: COLLECTION_PAGE_SIZE,
      });
      if (!host.isConnected) return;
      page += 1;
      if (!grid.parentNode) {
        bodyHost.innerHTML = '';
        bodyHost.append(grid);
      }
      (res.items || []).forEach((item) => grid.append(publicCollectionCard(item)));

      const total = Number(res.total) || 0;
      const copies = Number(res.stats && res.stats.copies) || 0;
      subtitle.textContent = total
        ? `${fmt(total)} character${total === 1 ? '' : 's'} · ${fmt(copies)} ${copies === 1 ? 'copy' : 'copies'}`
        : 'No characters yet';
      if (!total) {
        bodyHost.innerHTML = '';
        bodyHost.append(emptyCollection());
      }
      finished = !res.has_more;
      moreBtn.hidden = finished || !total;
    } catch (e) {
      if (!host.isConnected) return;
      if (!grid.parentNode) {
        bodyHost.innerHTML = '';
        bodyHost.append(errorCollection(e.message));
      } else {
        toast(e.message || 'Could not load collection', 'error');
      }
    } finally {
      busy = false;
      moreBtn.disabled = false;
      moreLabel.textContent = 'Load more';
    }
  }

  moreBtn.addEventListener('click', () => {
    haptic();
    load();
  });
  load();
}

export async function render(container, params) {
  const userId = Number(params.id);
  container.append(el('div', { class: 'skeleton', style: 'height:360px;border-radius:24px' }));
  if (!Number.isInteger(userId)) {
    container.innerHTML = '';
    container.append(emptyState('x', 'Profile not found', 'That player does not exist.'));
    return;
  }

  let profile;
  try {
    profile = await api.get(`/users/${userId}`);
  } catch (e) {
    container.innerHTML = '';
    container.append(
      el('button', {
        class: 'btn btn-ghost btn-sm mb-12',
        type: 'button',
        onclick: () => history.back(),
      }, icon('back'), 'Back'),
      emptyState('x', e.status === 404 ? 'Profile not found' : 'Could not load profile', e.message),
    );
    return;
  }

  if (profile.is_self) {
    navigate('/profile');
    return;
  }

  container.innerHTML = '';
  let state = profile;
  const isRegistered = state.is_registered !== false;

  const coverHost = el('div', { class: 'pf-cover-art-host' });
  if (state.banner_url) {
    coverHost.append(el('img', {
      class: 'pf-cover-art',
      src: state.banner_url,
      alt: '',
      loading: 'eager',
      decoding: 'async',
      fetchpriority: 'high',
      referrerpolicy: 'no-referrer',
    }));
  } else if (isRegistered) {
    coverHost.append(el('div', { class: 'up-cover-fallback' },
      el('span', { class: 'up-cover-glyph', text: initials(state.name) }),
      el('span', { class: 'up-cover-word', text: 'Waifu Realm' }),
    ));
  }

  const backBtn = el('button', {
    class: 'up-back',
    type: 'button',
    'aria-label': 'Back',
    onclick: () => {
      haptic();
      if (history.length > 1) history.back();
      else navigate('/leaderboard');
    },
  }, icon('back'));

  const avatar = el('span', { class: 'pf-av-wrap up-avatar' });
  const paintAvatar = () => {
    avatar.innerHTML = '';
    const avatarUrl = state.avatar_url || state.photo_url;
    if (avatarUrl) {
      const img = el('img', {
        class: 'pf-av',
        src: avatarUrl,
        alt: '',
        loading: 'eager',
        decoding: 'async',
        fetchpriority: 'high',
        referrerpolicy: 'no-referrer',
      });
      img.addEventListener('error', () => {
        img.replaceWith(el('span', { class: 'avatar', text: initials(state.name) }));
      });
      avatar.append(img);
    } else {
      avatar.append(el('span', {
        class: 'avatar' + (isRegistered ? '' : ' up-avatar-blank'),
        text: isRegistered ? initials(state.name) : '',
        'aria-hidden': isRegistered ? null : 'true',
      }));
    }
  };

  const nameEl = el('h1', { class: 'pf-name', text: state.name || 'Player' });
  const handleEl = state.username
    ? el('p', { class: 'up-handle', text: `@${state.username}` })
    : null;
  const bioEl = el('p', { class: 'pf-bio', text: state.bio || '' });
  bioEl.hidden = !state.bio;

  const repLine = el('div', { class: 'up-rep-line', text: percentText(state.reputation_percent) });
  const repFill = el('i', { style: `width:${Math.max(0, Math.min(100, Number(state.reputation_percent) || 0))}%` });
  const repCard = el('div', { class: 'up-rep' },
    el('div', { class: 'up-rep-head' },
      el('span', { class: 'up-rep-ic' }, icon('star')),
      repLine,
    ),
    el('div', { class: 'up-rep-bar' }, repFill),
  );

  const followersStat = el('button', {
    class: 'pf-social-stat',
    type: 'button',
    disabled: isRegistered ? null : '',
    onclick: isRegistered ? () => openRelationshipList(state.id, 'followers') : null,
  },
    el('b', { text: fmt(state.followers_count) }),
    el('span', { text: 'Followers' }),
  );
  const followingStat = el('button', {
    class: 'pf-social-stat',
    type: 'button',
    disabled: isRegistered ? null : '',
    onclick: isRegistered ? () => openRelationshipList(state.id, 'following') : null,
  },
    el('b', { text: fmt(state.following_count) }),
    el('span', { text: 'Following' }),
  );

  const followBtn = el('button', {
    class: 'btn up-action up-follow',
    type: 'button',
  });
  const repBtn = el('button', {
    class: 'btn up-action up-rep-btn',
    type: 'button',
  });

  function paintActions() {
    followBtn.classList.toggle('is-following', !!state.is_following);
    followBtn.disabled = !state.can_follow && !state.is_following;
    followBtn.innerHTML = '';
    followBtn.append(
      icon(state.is_following ? 'check' : 'plus'),
      el('span', { text: state.is_following ? 'Following' : 'Follow' }),
    );

    repBtn.classList.toggle('is-given', !!state.rep_given);
    repBtn.disabled = !!state.rep_given || !state.can_give_rep;
    repBtn.innerHTML = '';
    repBtn.append(
      icon(state.rep_given ? 'check' : 'star'),
      el('span', { text: state.rep_given ? 'Rep Given' : 'Give Rep' }),
    );
  }

  followBtn.addEventListener('click', async () => {
    if (!state.can_follow && !state.is_following) return;
    const wasFollowing = state.is_following;
    followBtn.disabled = true;
    try {
      const res = wasFollowing
        ? await api.del(`/users/${state.id}/follow`)
        : await api.post(`/users/${state.id}/follow`);
      state.is_following = !!res.following;
      state.followers_count = res.followers_count;
      state.following_count = res.following_count;
      followersStat.querySelector('b').textContent = fmt(state.followers_count);
      followingStat.querySelector('b').textContent = fmt(state.following_count);
      paintActions();
      haptic();
      toast(state.is_following ? 'Following' : 'Unfollowed');
    } catch (e) {
      paintActions();
      toast(e.message || 'Could not update follow', 'error');
    }
  });

  repBtn.addEventListener('click', async () => {
    if (state.rep_given || !state.can_give_rep) return;
    repBtn.disabled = true;
    try {
      const res = await api.post(`/users/${state.id}/rep`);
      state.rep_given = true;
      state.can_give_rep = false;
      state.reputation_percent = res.reputation_percent;
      const pct = Math.max(0, Math.min(100, Number(res.reputation_percent) || 0));
      repLine.textContent = percentText(pct);
      repFill.style.width = `${pct}%`;
      paintActions();
      haptic();
      toast(res.already_given ? 'Rep already given' : 'Rep given');
    } catch (e) {
      paintActions();
      toast(e.message || 'Could not give Rep', 'error');
    }
  });

  const actions = el('div', { class: 'up-actions' },
    isRegistered ? followBtn : null,
    isRegistered ? repBtn : null,
  );
  if (!isRegistered) {
    actions.append(el('p', { class: 'up-note', text: 'This player has not opened the Mini App yet.' }));
  }

  const collectionHost = el('div', { class: 'up-collection-host' });

  container.append(
    el('section', { class: 'pf-page up-page' + (isRegistered ? '' : ' up-bot') },
      el('div', { class: 'pf-cover' + (isRegistered ? '' : ' up-cover-blank') },
        coverHost,
        el('div', { class: 'pf-cover-scrim' }),
        backBtn,
      ),
      el('div', { class: 'pf-identity' },
        avatar,
        el('span', { class: 'up-id-badge', text: `#${state.id}` }),
      ),
      el('div', { class: 'pf-info' },
        nameEl,
        handleEl,
        bioEl,
        isRegistered ? repCard : null,
        el('div', { class: 'pf-social two' }, followersStat, followingStat),
        actions,
      ),
      collectionHost,
    ),
  );

  paintAvatar();
  paintActions();
  mountPublicCollection(collectionHost, state.id);
}
