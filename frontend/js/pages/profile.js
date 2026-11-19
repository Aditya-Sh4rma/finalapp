import { api } from '../api.js?v=20261119a';
import { store } from '../store.js?v=20261119a';
import { navigate } from '../router.js?v=20261119a';
import { haptic } from '../tg.js?v=20261119a';
import { openRelationshipList, formatPercent } from '../social.js?v=20261119a';
import { el, icon, fmt, toast, artImg, copyText } from '../ui.js?v=20261119a';
import { badgeEl } from '../badges.js?v=20261119a';
import { buyPremium, openBadgePicker } from '../premium.js?v=20261119a';

const SHOWCASE_LIMIT = 12;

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

function characterCard(card) {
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
  return btn;
}

function skeletonStrip(count = 4) {
  const strip = el('div', { class: 'pr-skel-strip', 'aria-hidden': 'true' });
  for (let i = 0; i < count; i += 1) {
    strip.append(el('div', { class: 'pr-skel pr-skel-card' }));
  }
  return strip;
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
      skeletonStrip()));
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
            text: '50 Stars · Star badge and chat perks',
          }),
        ),
        buyBtn,
      ),
    );
  }
  paintPremium();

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

  const collectionHost = el('div', {});
  collectionHost.append(skeletonStrip());

  root.append(
    banner,
    avatarRow,
    nameEl,
    idBtn,
    bioEl,
    stats,
    premiumHost,
    colHead,
    collectionHost,
  );

  function setFollowers(profile) {
    const count = Number(profile.followers_count);
    if (!Number.isFinite(count)) return;
    followingCount = count;
    followerValue.textContent = statText(count);
    followerLabel.textContent = count === 1 ? 'Follower' : 'Followers';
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
    if (store.me) Object.assign(store.me, profile);
    store.lastRefresh = Date.now();
    store.emit();
  }

  (async () => {
    try {
      const res = await api.get(`/harem?limit=${SHOWCASE_LIMIT}&sort=rarity`);
      if (!root.isConnected) return;
      const items = (res.items || []).slice(0, SHOWCASE_LIMIT);
      const total = Number(res.stats?.characters);
      colCount.textContent = Number.isFinite(total)
        ? `${statText(total)} ${total === 1 ? 'character' : 'characters'}`
        : `${statText(items.length)} characters`;
      collectionHost.innerHTML = '';
      if (!items.length) {
        collectionHost.append(el('p', {
          class: 'pr-empty',
          text: 'No characters yet',
        }));
        return;
      }
      const strip = el('div', { class: 'pr-strip' });
      items.forEach((card) => strip.append(characterCard(card)));
      collectionHost.append(strip);
    } catch (e) {
      if (!root.isConnected) return;
      colCount.textContent = '0 characters';
      collectionHost.innerHTML = '';
      collectionHost.append(el('p', { class: 'pr-empty', text: 'No characters yet' }));
      toast(e.message || 'Could not load collection', 'error');
    }
  })();

  const cacheAge = Date.now() - (store.lastRefresh || 0);
  if (cacheAge > 15000) {
    store.refreshMe().then((fresh) => {
      if (fresh && root.isConnected) applyProfile(fresh);
    }).catch(() => {});
  }
}
