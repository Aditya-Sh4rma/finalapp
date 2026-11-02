import { api } from '../api.js?v=20261102a';
import { store } from '../store.js?v=20261102a';
import { navigate } from '../router.js?v=20261102a';
import { haptic } from '../tg.js?v=20261102a';
import { openRelationshipList, formatPercent } from '../social.js?v=20261102a';
import { el, icon, fmt, emptyState, openSheet, toast, artImg } from '../ui.js?v=20261102a';
import { cleanUsername } from '../usernames.js?v=20261102a';

const SHOWCASE_LIMIT = 5;
const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function copyPlayerId(me) {
  const id = String(me.id);
  const done = () => toast('Player ID copied');
  const fallback = () => {
    const ta = el('textarea', { readonly: '', value: id });
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { /* noop */ }
    ta.remove();
    if (ok) done(); else toast('Could not copy ID', 'error');
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(id).then(done, fallback);
  } else {
    fallback();
  }
}

function avatarFallback(name, cls = 'avatar') {
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  return el('span', { class: cls, text: initial });
}

function profileAvatar(profile) {
  const name = profile.name || profile.display_name || profile.first_name
    || cleanUsername(profile.username, profile.id) || '?';
  const url = profile.avatar_url || profile.photo_url;
  if (!url) return avatarFallback(name);
  const img = el('img', {
    class: 'pf-av',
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

function mediaPath(url) {
  return String(url || '').split('?')[0];
}

function figure(value, label, tone = '') {
  return el('span', { class: 'pf-fig' + (tone ? ' ' + tone : '') },
    el('b', { text: value }),
    el('span', { text: label }),
  );
}

function showcaseCard(c) {
  return el('button', {
    class: 'pf-show-card',
    type: 'button',
    'aria-label': `View ${c.name}`,
    style: `--rc:${c.rarity_color || 'var(--stroke-strong)'}`,
    onclick: () => { haptic(); navigate(`/char/${c.id}`); },
  },
    el('span', { class: 'pf-show-art' }, artImg(c, 'pf-show-img')),
    el('span', { class: 'pf-show-name', text: c.name }),
  );
}

function showcaseSkeleton() {
  return el('div', { class: 'pf-show-skel', 'aria-hidden': 'true' },
    Array.from({ length: 3 }, () => el('div', { class: 'skeleton' })),
  );
}

export async function render(container) {
  const cachedMe = store.me;
  const haremPromise = api.get(`/harem?limit=${SHOWCASE_LIMIT}&sort=rarity`)
    .catch(() => null);

  let me = cachedMe;
  if (!me) {
    container.append(el('div', { class: 'skeleton', style: 'height:320px;border-radius:24px' }));
    me = await store.refreshMe();
  }
  container.innerHTML = '';

  if (!me) {
    container.append(emptyState('x', 'Not signed in', 'Please reopen the Mini App.'));
    return;
  }

  let meState = { ...me };
  let pulls = [];
  let characterCount = me.character_count ?? 0;
  let stateVersion = 0;

  let currentName = meState.name || meState.display_name || meState.first_name
    || cleanUsername(meState.username, meState.id) || 'Collector';
  let currentBio = (meState.bio || '').trim();

  const coverArtHost = el('div', { class: 'pf-cover-art-host' });
  const gear = el('button', {
    class: 'pf-gear',
    type: 'button',
    title: 'Settings',
    'aria-label': 'Settings',
    onclick: () => { haptic(); navigate('/settings'); },
  }, icon('settings'));

  const cover = el('div', { class: 'pf-cover' },
    coverArtHost,
    el('div', { class: 'pf-cover-scrim' }),
    gear,
  );

  const avatarWrap = el('button', {
    class: 'pf-av-wrap pf-av-btn',
    type: 'button',
    title: 'Change profile picture',
    'aria-label': 'Change profile picture',
    onclick: () => openEditProfile(),
  });

  const nameEl = el('h1', { class: 'pf-name', text: currentName });
  const bioEl = el('p', { class: 'pf-bio', text: currentBio });
  bioEl.hidden = !currentBio;

  const repStat = el('button', { class: 'pf-social-stat', type: 'button', disabled: '' },
    el('b', { text: formatPercent(meState.reputation_percent) }),
    el('span', { text: 'Reputation' }),
  );
  const followersStat = el('button', {
    class: 'pf-social-stat',
    type: 'button',
    onclick: () => openRelationshipList(meState.id, 'followers'),
  },
    el('b', { text: fmt(meState.followers_count) }),
    el('span', { text: 'Followers' }),
  );
  const followingStat = el('button', {
    class: 'pf-social-stat',
    type: 'button',
    onclick: () => openRelationshipList(meState.id, 'following'),
  },
    el('b', { text: fmt(meState.following_count) }),
    el('span', { text: 'Following' }),
  );
  const socialRow = el('div', { class: 'pf-social' },
    repStat, followersStat, followingStat);

  const showcaseHost = el('div', { class: 'pf-showcase-host' },
    characterCount > 0 ? showcaseSkeleton() : null);

  const charCountEl = el('b', { text: fmt(characterCount) });
  const charFigure = el('span', { class: 'pf-fig' },
    charCountEl,
    el('span', { text: 'characters' }),
  );

  const activity = [
    ['gavel', 'My Auctions', '/auction?tab=mine'],
    ['swap', 'My Trades', '/trades'],
    ['trophy', 'Leaderboard', '/leaderboard'],
  ];

  container.append(
    el('section', { class: 'pf-page' },
      cover,

      el('div', { class: 'pf-identity' },
        avatarWrap,
        el('button', {
          class: 'pf-edit',
          type: 'button',
          onclick: openEditProfile,
        }, icon('edit'), el('span', { text: 'Edit' })),
      ),

      el('div', { class: 'pf-info' },
        nameEl,
        bioEl,
        el('div', { class: 'pf-figures' },
          figure(fmt(meState.coins), 'coins', 'gold'),
          el('span', { class: 'pf-fig-sep' }),
          charFigure,
          el('button', {
            class: 'pf-id',
            type: 'button',
            title: 'Copy player ID',
            'aria-label': 'Copy player ID',
            onclick: () => copyPlayerId(meState),
          }, icon('tag'), el('span', { text: String(meState.id) })),
        ),
        socialRow,
      ),

      showcaseHost,

      el('nav', { class: 'pf-links' },
        activity.map(([ic, label, path]) =>
          el('button', {
            class: 'pf-link',
            type: 'button',
            onclick: () => { haptic(); navigate(path); },
          },
            el('span', { class: 'pf-link-ic' }, icon(ic)),
            el('span', { class: 'pf-link-label', text: label }),
            el('span', { class: 'pf-link-chev' }, icon('chevron')),
          ),
        ),
      ),
    ),
  );

  function renderShowcase() {
    showcaseHost.innerHTML = '';
    if (!pulls.length) return;
    showcaseHost.append(
      el('section', { class: 'pf-collection' },
        el('div', { class: 'pf-col-head' },
          el('div', {},
            el('h2', { text: 'Collection' }),
            el('p', { text: 'Your rarest pulls' }),
          ),
          el('button', {
            class: 'pf-col-all',
            type: 'button',
            onclick: () => { haptic(); navigate('/market?tab=harem'); },
          }, 'View all', icon('chevron')),
        ),
        el('div', { class: 'pf-show' }, pulls.map(showcaseCard)),
      ),
    );
  }

  function setAvatar(profile) {
    avatarWrap.innerHTML = '';
    avatarWrap.append(profileAvatar(profile));
    avatarWrap.append(el('span', { class: 'pf-av-cam' }, icon('camera')));
  }

  function setCover(profile) {
    coverArtHost.innerHTML = '';
    if (!profile.banner_url) return;
    const img = el('img', {
      class: 'pf-cover-art pf-cover-banner',
      src: profile.banner_url,
      alt: '',
      loading: 'eager',
      decoding: 'async',
      fetchpriority: 'high',
      referrerpolicy: 'no-referrer',
    });
    img.addEventListener('error', () => { coverArtHost.innerHTML = ''; });
    coverArtHost.append(img);
  }

  function setSocial(profile) {
    repStat.querySelector('b').textContent = formatPercent(profile.reputation_percent);
    followersStat.querySelector('b').textContent = fmt(profile.followers_count);
    followingStat.querySelector('b').textContent = fmt(profile.following_count);
  }

  function applyProfile(profile) {
    stateVersion += 1;
    const prevName = currentName;
    const prevAvatarPath = mediaPath(meState.avatar_url || meState.photo_url);
    const prevBannerPath = mediaPath(meState.banner_url);
    meState = { ...meState, ...profile };
    currentName = meState.name || meState.display_name || meState.first_name
      || cleanUsername(meState.username, meState.id) || 'Collector';
    currentBio = (meState.bio || '').trim();
    nameEl.textContent = currentName;
    bioEl.textContent = currentBio;
    bioEl.hidden = !currentBio;
    if (profile.character_count !== undefined) {
      characterCount = profile.character_count;
      charCountEl.textContent = fmt(characterCount);
    }
    const nextAvatarPath = mediaPath(meState.avatar_url || meState.photo_url);
    const nextBannerPath = mediaPath(meState.banner_url);
    if (nextAvatarPath !== prevAvatarPath || (!nextAvatarPath && prevName !== currentName)) {
      setAvatar(meState);
    }
    if (nextBannerPath !== prevBannerPath) setCover(meState);
    setSocial(meState);
    if (store.me) Object.assign(store.me, profile);
    store.lastRefresh = Date.now();
    store.emit();
  }

  setAvatar(meState);
  setCover(meState);
  renderShowcase();

  const versionAtStart = stateVersion;
  haremPromise.then((harem) => {
    if (!harem || !container.isConnected) return;
    pulls = ((harem.items) || []).slice(0, SHOWCASE_LIMIT);
    if (harem.stats?.characters !== undefined) {
      characterCount = harem.stats.characters;
      charCountEl.textContent = fmt(characterCount);
    }
    renderShowcase();
  });

  const cacheAge = Date.now() - (store.lastRefresh || 0);
  if (cachedMe && cacheAge > 15000) {
    store.refreshMe().then((fresh) => {
      if (!fresh || !container.isConnected || stateVersion !== versionAtStart) return;
      applyProfile(fresh);
    });
  }

  function mediaControl(kind, label) {
    const isAvatar = kind === 'avatar';
    const thumb = el('div', { class: `pf-media-thumb${isAvatar ? ' round' : ''}` });
    const status = el('span', { class: 'pf-media-status' });
    const changeLabel = el('span', { text: 'Change' });
    const changeBtn = el('button', {
      class: 'pf-media-btn',
      type: 'button',
      'aria-label': `Change ${label.toLowerCase()}`,
    }, icon('camera'), changeLabel);
    const removeBtn = el('button', {
      class: 'pf-media-btn danger',
      type: 'button',
      text: 'Remove',
      'aria-label': `Remove ${label.toLowerCase()}`,
    });
    const input = el('input', {
      type: 'file',
      accept: 'image/jpeg,image/png,image/webp',
      style: 'display:none',
      'aria-label': `Upload ${label.toLowerCase()}`,
    });

    const url = () => isAvatar
      ? (meState.avatar_url || meState.photo_url)
      : meState.banner_url;
    const isCustom = () => isAvatar
      ? !!meState.avatar_is_custom
      : !!meState.banner_is_custom;

    function setChangeState(text, busy = false) {
      changeLabel.textContent = text;
      changeBtn.disabled = busy;
      changeBtn.classList.toggle('is-busy', busy);
    }

    function paint(previewUrl = null) {
      thumb.innerHTML = '';
      const showUrl = previewUrl || url();
      if (showUrl) {
        const img = el('img', {
          src: showUrl,
          alt: '',
          loading: 'eager',
          decoding: 'async',
          referrerpolicy: 'no-referrer',
        });
        img.addEventListener('error', () => {
          thumb.innerHTML = '';
          thumb.append(el('span', { class: 'pf-media-ph' },
            icon(isAvatar ? 'user' : 'image')));
        });
        thumb.append(img);
      } else {
        thumb.append(el('span', { class: 'pf-media-ph' },
          icon(isAvatar ? 'user' : 'image')));
      }
      const custom = isCustom();
      if (isAvatar && !custom && showUrl) {
        status.textContent = 'Telegram photo';
        status.dataset.state = 'telegram';
      } else if (custom) {
        status.textContent = 'Custom image';
        status.dataset.state = 'custom';
      } else {
        status.textContent = 'No image';
        status.dataset.state = 'none';
      }
      removeBtn.hidden = !custom;
    }

    function sync() {
      paint();
      removeBtn.disabled = false;
      setChangeState('Change', false);
    }

    changeBtn.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      input.value = '';
      if (!file) return;
      if (file.type && !MEDIA_TYPES.includes(file.type)) {
        toast('Choose a JPG, PNG or WebP image', 'error');
        return;
      }
      if (file.size > 8 * 1024 * 1024) {
        toast('Image must be 8 MB or smaller', 'error');
        return;
      }
      const localUrl = URL.createObjectURL(file);
      paint(localUrl);
      removeBtn.disabled = true;
      setChangeState('Uploading…', true);
      try {
        const updated = await api.upload(`/me/${kind}`, file, { timeout: 60000 });
        applyProfile(updated);
        sync();
        toast(isAvatar ? 'Profile picture updated' : 'Profile banner updated');
      } catch (e) {
        sync();
        toast(e.message || 'Upload failed', 'error');
      } finally {
        URL.revokeObjectURL(localUrl);
      }
    });

    removeBtn.addEventListener('click', async () => {
      removeBtn.disabled = true;
      setChangeState('Wait…', true);
      try {
        const updated = await api.del(`/me/${kind}`);
        applyProfile(updated);
        sync();
        toast(isAvatar ? 'Profile picture removed' : 'Profile banner removed');
      } catch (e) {
        toast(e.message || 'Could not remove image', 'error');
        sync();
      }
    });

    const row = el('div', { class: 'pf-media-row' },
      thumb,
      el('div', { class: 'pf-media-body' },
        el('b', { text: label }),
        status,
      ),
      el('div', { class: 'pf-media-actions' }, changeBtn, removeBtn),
      input,
    );
    paint();
    row.sync = sync;
    return row;
  }

  function openEditProfile() {
    const nameInput = el('input', {
      id: 'pf-edit-name',
      type: 'text',
      maxlength: '32',
      autocomplete: 'off',
      autocapitalize: 'words',
      enterkeyhint: 'done',
      placeholder: 'Your display name',
    });
    nameInput.value = currentName;

    const bioInput = el('textarea', {
      id: 'pf-edit-bio',
      rows: '4',
      maxlength: '150',
      placeholder: 'Tell people a little about yourself',
    });
    bioInput.value = currentBio;

    const nameCount = el('span', { class: 'pf-field-count', text: `0/${32}` });
    const bioCount = el('span', { class: 'pf-field-count', text: `0/${150}` });
    const closeBtn = el('button', {
      class: 'pf-edit-close',
      type: 'button',
      'aria-label': 'Close editor',
    }, icon('x'));
    const cancelBtn = el('button', { class: 'btn btn-ghost', type: 'button', text: 'Cancel' });
    const saveLabel = el('span', { text: 'Save' });
    const saveBtn = el('button', { class: 'btn btn-primary', type: 'button' },
      icon('check'), saveLabel);

    const setSaving = (busy) => {
      saveBtn.disabled = busy || !nameInput.value.trim();
      saveBtn.classList.toggle('is-busy', busy);
      saveLabel.textContent = busy ? 'Saving…' : 'Save';
    };

    const sync = () => {
      nameCount.textContent = `${nameInput.value.length}/32`;
      bioCount.textContent = `${bioInput.value.length}/150`;
      nameCount.classList.toggle('warn', nameInput.value.length >= 29);
      bioCount.classList.toggle('warn', bioInput.value.length >= 136);
      if (!saveBtn.classList.contains('is-busy')) {
        saveBtn.disabled = !nameInput.value.trim();
      }
    };
    nameInput.addEventListener('input', sync);
    bioInput.addEventListener('input', sync);
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveBtn.click();
      }
    });
    sync();

    const mediaRows = [
      mediaControl('avatar', 'Profile picture'),
      mediaControl('banner', 'Profile banner'),
    ];

    const content = el('div', { class: 'pf-edit-sheet' },
      el('header', { class: 'pf-edit-head' },
        el('div', {},
          el('h2', { class: 'pf-edit-title', text: 'Make it yours' }),
          el('p', { class: 'pf-edit-sub', text: 'Update your photos, name and bio. Changes are visible to everyone.' }),
        ),
        closeBtn,
      ),

      el('div', { class: 'pf-edit-body' },
        el('section', { class: 'pf-edit-sec' },
          el('div', { class: 'pf-edit-sec-head' },
            el('span', { class: 'pf-edit-sec-title', text: 'Photos' }),
            el('span', { class: 'pf-edit-sec-hint', text: 'Tap change to replace' }),
          ),
          el('div', { class: 'pf-media' },
            mediaRows,
            el('p', { class: 'pf-media-note', text: 'JPG, PNG or WebP · up to 8 MB. Images are optimized automatically.' }),
          ),
        ),

        el('section', { class: 'pf-edit-sec' },
          el('div', { class: 'pf-field' },
            el('div', { class: 'pf-field-head' },
              el('label', { class: 'pf-field-label', for: 'pf-edit-name', text: 'Display name' }),
              nameCount,
            ),
            el('div', { class: 'pf-input-shell' },
              el('span', { class: 'pf-input-ic' }, icon('user')),
              nameInput,
            ),
          ),

          el('div', { class: 'pf-field' },
            el('div', { class: 'pf-field-head' },
              el('label', { class: 'pf-field-label', for: 'pf-edit-bio', text: 'Bio' }),
              bioCount,
            ),
            el('div', { class: 'pf-input-shell area' },
              el('span', { class: 'pf-input-ic' }, icon('edit')),
              bioInput,
            ),
          ),

          el('p', { class: 'pf-edit-help' },
            icon('lock'),
            el('span', { text: 'Your name and bio are visible to everyone in the Mini App.' }),
          ),
        ),
      ),

      el('div', { class: 'pf-edit-actions' }, cancelBtn, saveBtn),
    );

    const ov = openSheet(content, { sheetClass: 'pf-edit-sheet-wrap' });
    closeBtn.onclick = () => ov && ov.close();
    cancelBtn.onclick = () => ov && ov.close();
    saveBtn.onclick = async () => {
      const name = nameInput.value.trim().replace(/\s+/g, ' ');
      const nextBio = bioInput.value.trim();
      if (!name) {
        toast('Display name cannot be empty', 'error');
        nameInput.focus();
        return;
      }
      setSaving(true);
      try {
        const updated = await api.post('/me/profile', { display_name: name, bio: nextBio });
        applyProfile(updated);
        mediaRows.forEach((row) => row.sync());
        if (ov) ov.close();
        toast('Profile updated');
      } catch (e) {
        toast(e.message || 'Could not update profile', 'error');
        setSaving(false);
      }
    };
  }
}
