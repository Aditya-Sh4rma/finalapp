import { api } from '../api.js?v=20261126aa';
import { store } from '../store.js?v=20261126aa';
import { navigate, onCleanup } from '../router.js?v=20261126aa';
import { haptic } from '../tg.js?v=20261126aa';
import { el, icon, toast, openSheet } from '../ui.js?v=20261126aa';
import { badgeEl, badgeLabel } from '../badges.js?v=20261126aa';
import { openBadgePicker } from '../premium.js?v=20261126aa';

const NAME_MAX = 32;
const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function titleCase(value) {
  if (!value) return '';
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function initial(name) {
  return (name || '?').trim().charAt(0).toUpperCase() || '?';
}

function renderSkeleton(container) {
  container.append(
    el('section', { class: 'pr-page pr-edit', 'aria-busy': 'true' },
      el('div', { class: 'pr-edit-bar' },
        el('div', { style: 'width:44px;height:44px' }),
        el('div', { class: 'pr-skel', style: 'width:110px;height:20px;margin:0 auto' }),
        el('div', { class: 'pr-skel', style: 'width:56px;height:20px;margin-left:auto' })),
      el('div', { class: 'pr-skel', style: 'height:140px;border-radius:16px;margin:8px 16px 0' }),
      el('div', { class: 'pr-skel pr-skel-avatar', style: 'margin:-40px 0 0 32px' }),
      el('div', { class: 'pr-skel pr-skel-line short', style: 'margin-top:20px' }),
      el('div', { class: 'pr-skel', style: 'height:52px;border-radius:14px;margin:22px 16px 0' }),
      el('div', { class: 'pr-skel', style: 'height:128px;border-radius:14px;margin:18px 16px 0' })));
}

function renderLoading(container) {
  container.innerHTML = '';
  container.append(
    el('section', {
      class: 'pr-edit-loading',
      role: 'status',
      'aria-label': 'Loading edit profile',
    },
      el('span', { class: 'pr-edit-loader', 'aria-hidden': 'true' })));
}

function renderError(container) {
  container.innerHTML = '';
  container.append(
    el('section', { class: 'pr-page pr-edit' },
      el('div', { class: 'pr-edit-bar' },
        el('button', {
          class: 'pr-edit-back',
          type: 'button',
          'aria-label': 'Back',
          onclick: () => navigate('/profile'),
        }, icon('back', '', 1.8)),
        el('h1', { class: 'pr-edit-title', text: 'Edit profile' })),
      el('div', { class: 'pr-error' },
        el('p', { text: "Couldn't load this profile" }),
        el('button', {
          class: 'pr-retry',
          type: 'button',
          onclick: () => render(container),
        }, 'Retry'))));
}

function preloadImage(url) {
  if (!url) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = finish;
    img.onerror = finish;
    img.src = url;
    if (img.decode) img.decode().then(finish).catch(finish);
    setTimeout(finish, 4000);
  });
}

export async function render(container) {
  renderLoading(container);
  /* Premium can be granted while the app is open. Always reconcile before
     deciding whether the Customize rows are locked. */
  let me = null;
  try { me = await store.refreshMe(); } catch (_) { me = null; }
  me = me || store.me;
  if (!me) {
    renderError(container);
    return;
  }

  /* Build the whole screen off-DOM. The loader stays until the profile,
     palette and first avatar/banner paint are all ready. */
  const root = el('section', { class: 'pr-page pr-edit' });

  let state = { ...me };
  const nameOf = (profile) => profile.name || profile.display_name
    || profile.first_name || `Player ${profile.id}`;
  const initialName = (state.display_name || state.name
    || state.first_name || '').slice(0, NAME_MAX);
  /* /me carries the server's effective limit, so Premium bios get 300
     characters without a second local constant. */
  const BIO_MAX = Math.max(150, Number(state.bio_limit) || 150);
  const initialBio = (state.bio || '').slice(0, BIO_MAX);

  let bannerUrl = state.banner_url || '';
  let avatarUrl = state.avatar_url || state.photo_url || '';

  /* ----- top bar ----- */
  const saveLabel = el('span', { text: 'Save' });
  const saveBtn = el('button', {
    class: 'pr-save',
    type: 'button',
    disabled: '',
  });
  saveBtn.append(saveLabel);
  const backBtn = el('button', {
    class: 'pr-edit-back',
    type: 'button',
    'aria-label': 'Back',
  }, icon('back', '', 1.8));
  root.append(
    el('header', { class: 'pr-edit-bar' },
      backBtn,
      el('h1', { class: 'pr-edit-title', text: 'Edit profile' }),
      saveBtn));

  /* ----- banner ----- */
  const bannerBox = el('div', {
    class: 'pr-edit-banner',
    role: 'button',
    tabindex: '0',
    'aria-label': 'Change banner',
  });
  const bannerEditBtn = el('button', {
    class: 'pr-banner-edit',
    type: 'button',
    'aria-label': 'Change banner',
  }, icon('image', '', 1.8));
  const bannerWrap = el('div', { class: 'pr-edit-banner-wrap' },
    bannerBox, bannerEditBtn);

  function paintBanner() {
    bannerBox.innerHTML = '';
    if (!bannerUrl) return;
    const img = el('img', {
      src: bannerUrl,
      alt: '',
      loading: 'eager',
      decoding: 'async',
      referrerpolicy: 'no-referrer',
    });
    img.addEventListener('error', () => {
      bannerUrl = '';
      img.remove();
    });
    bannerBox.append(img);
  }
  paintBanner();

  /* ----- avatar ----- */
  const avatarBtn = el('button', {
    class: 'pr-edit-avatar',
    type: 'button',
    'aria-label': 'Change profile photo',
  });
  const avatarRow = el('div', { class: 'pr-edit-avatar-row' }, avatarBtn);

  function paintAvatar() {
    avatarBtn.innerHTML = '';
    if (avatarUrl) {
      const img = el('img', {
        src: avatarUrl,
        alt: '',
        loading: 'eager',
        decoding: 'async',
        referrerpolicy: 'no-referrer',
      });
      img.addEventListener('error', () => {
        avatarUrl = '';
        paintAvatar();
      });
      avatarBtn.append(img);
    } else {
      avatarBtn.append(el('span', { text: initial(nameInput.value || initialName) }));
    }
    avatarBtn.append(el('span', { class: 'pr-edit-avatar-ov' },
      icon('camera', '', 1.8)));
  }

  root.append(
    bannerWrap,
    avatarRow,
    el('p', {
      class: 'pr-edit-hint',
      text: 'Tap the photo or banner to change it.',
    }));

  /* ----- fields ----- */
  const nameInput = el('input', {
    class: 'pr-input',
    type: 'text',
    maxlength: String(NAME_MAX),
    autocomplete: 'off',
    autocapitalize: 'words',
    enterkeyhint: 'done',
    'aria-label': 'Display name',
  });
  nameInput.value = initialName;
  const nameCounter = el('span', {
    class: 'pr-counter',
    text: `${nameInput.value.length}/${NAME_MAX}`,
  });
  const nameField = el('div', { class: 'pr-field' },
    el('div', { class: 'pr-field-head' },
      el('label', { class: 'pr-field-label', text: 'Display name' }),
      nameCounter),
    nameInput);

  const bioInput = el('textarea', {
    class: 'pr-textarea',
    maxlength: String(BIO_MAX),
    'aria-label': 'Bio',
  });
  bioInput.value = initialBio;
  const bioCounter = el('span', {
    class: 'pr-counter',
    text: `${bioInput.value.length}/${BIO_MAX}`,
  });
  const bioField = el('div', { class: 'pr-field' },
    el('div', { class: 'pr-field-head' },
      el('label', { class: 'pr-field-label', text: 'Bio' }),
      bioCounter),
    bioInput);

  /* ----- premium style: badge, name color, bubble, profile theme ----- */
  const cachedStyle = state.premium_style || {};
  const cachedUnlocked = !!(
    cachedStyle.premium || cachedStyle.staff
    || state.is_premium || state.is_staff
  );
  let premiumInfo = null;
  if (cachedUnlocked) {
    try { premiumInfo = await api.get('/chat/premium'); } catch (_) {}
  }
  if (premiumInfo?.style) state.premium_style = premiumInfo.style;
  const styleInfo = state.premium_style || {};
  const isStaff = !!(premiumInfo?.is_staff || state.is_staff);
  const styleUnlocked = premiumInfo
    ? !!(premiumInfo.is_premium || premiumInfo.is_staff)
    : cachedUnlocked;
  const palette = premiumInfo?.palette || {};
  const colors = Array.isArray(palette.name_colors) ? palette.name_colors : [];
  const bubbles = Array.isArray(palette.bubble_styles) ? palette.bubble_styles : [];
  const themes = Array.isArray(palette.profile_themes) && palette.profile_themes.length
    ? palette.profile_themes
    : [{ id: 'default', label: 'Default', description: 'Your normal profile' }];
  const availableBadges = premiumInfo?.available_badges
    || state.available_badges || [];
  const colorById = new Map(colors.map((item) => [item.id, item]));
  const bubbleById = new Map(bubbles.map((item) => [item.id, item]));
  const themeById = new Map(themes.map((item) => [item.id, item]));
  const appIsLight = () => ['ivory', 'soda'].includes(
    document.documentElement.dataset.theme);

  let initialNameColor = styleInfo.name_color_id || null;
  let initialBubble = styleInfo.bubble_style_id || null;
  let initialTheme = styleInfo.profile_theme_id || 'default';
  let draftNameColor = initialNameColor;
  let draftBubble = initialBubble;
  let draftTheme = initialTheme;
  let saving = false;

  function colorLabel(id) {
    return colorById.get(id)?.label || (id ? titleCase(id) : 'Default');
  }

  function bubbleLabel(id) {
    return bubbleById.get(id)?.label || (id ? titleCase(id) : 'Default');
  }

  function themeLabel(id) {
    if (!id || id === 'default') return themeById.get('default')?.label || 'Default';
    return themeById.get(id)?.label || titleCase(id);
  }

  function themeTile(node, id) {
    if (id && id !== 'default') {
      node.dataset.ptTheme = id;
      node.classList.remove('is-default');
    } else {
      delete node.dataset.ptTheme;
      node.classList.add('is-default');
    }
  }

  const badgeValue = el('span', {
    class: 'st-row-value',
    text: isStaff
      ? 'Admin shield'
      : styleUnlocked
        ? (badgeLabel(state.badge) || 'None')
        : 'Premium',
  });
  const nameValue = el('span', { class: 'st-row-value' });
  const bubbleValue = el('span', { class: 'st-row-value' });
  const themeValue = el('span', { class: 'st-row-value' });
  const nameDot = el('span', { class: 'pr-custom-dot', 'aria-hidden': 'true' });
  const bubbleDot = el('span', { class: 'pr-custom-ring', 'aria-hidden': 'true' });
  const themeSwatch = el('span', { class: 'pr-custom-theme', 'aria-hidden': 'true' });
  const badgeSlot = el('span', { class: 'pr-custom-leading' });
  badgeSlot.append(state.badge
    ? badgeEl(state.badge, { size: 18 })
    : el('span', { class: 'pr-custom-dot is-empty', 'aria-hidden': 'true' }));

  function styleDirty() {
    return draftNameColor !== initialNameColor
      || draftBubble !== initialBubble
      || draftTheme !== initialTheme;
  }

  function paintStyleValues() {
    const light = appIsLight();
    const nameMeta = colorById.get(draftNameColor);
    const bubbleMeta = bubbleById.get(draftBubble);
    nameValue.textContent = styleUnlocked ? colorLabel(draftNameColor) : 'Premium';
    bubbleValue.textContent = styleUnlocked ? bubbleLabel(draftBubble) : 'Premium';
    themeValue.textContent = styleUnlocked ? themeLabel(draftTheme) : 'Premium';
    nameDot.style.background = nameMeta
      ? (light ? (nameMeta.color_light || nameMeta.color) : nameMeta.color)
      : 'var(--text-muted)';
    bubbleDot.style.borderColor = bubbleMeta
      ? (light ? (bubbleMeta.border_light || bubbleMeta.border) : bubbleMeta.border)
      : 'var(--border-strong)';
    themeTile(themeSwatch, draftTheme);
    syncSave();
  }

  function customRow(label, valueNode, onOpen, leading = null) {
    return el('button', {
      class: 'st-row pr-custom-row',
      type: 'button',
      onclick: () => {
        haptic('light');
        if (!styleUnlocked) {
          navigate('/premium');
          return;
        }
        onOpen?.();
      },
    },
      el('span', { class: 'st-row-main' },
        el('span', { class: 'st-row-label', text: label })),
      leading,
      !styleUnlocked
        ? el('span', { class: 'pr-custom-lock' }, icon('lock', '', 1.7))
        : null,
      valueNode,
      onOpen
        ? el('span', { class: 'st-row-chev' }, icon('chevron', '', 1.9))
        : null,
    );
  }

  function openColorSheet(kind) {
    const items = kind === 'name' ? colors : bubbles;
    if (!items.length) {
      toast('Color options are unavailable right now', 'error');
      return;
    }
    const selected = kind === 'name' ? draftNameColor : draftBubble;
    const list = el('div', { class: 'pr-choice-list' });
    items.forEach((item) => {
      const dot = el('span', {
        class: kind === 'name' ? 'pr-choice-dot' : 'pr-choice-ring',
        'aria-hidden': 'true',
      });
      if (kind === 'name') {
        dot.style.background = appIsLight()
          ? (item.color_light || item.color) : item.color;
      } else {
        dot.style.borderColor = appIsLight()
          ? (item.border_light || item.border) : item.border;
      }
      const row = el('button', {
        class: `pr-choice-row${item.id === selected ? ' is-selected' : ''}`,
        type: 'button',
        'aria-pressed': String(item.id === selected),
      },
        dot,
        el('span', { class: 'pr-choice-label', text: item.label }),
        item.id === selected
          ? el('span', { class: 'pr-choice-check', text: 'Selected' })
          : null,
      );
      row.onclick = () => {
        haptic('light');
        if (kind === 'name') draftNameColor = item.id;
        else draftBubble = item.id;
        paintStyleValues();
        ov?.close();
      };
      list.append(row);
    });
    const ov = openSheet(el('div', { class: 'pr-choice-sheet' },
      el('h2', { class: 'pr-sheet-title', text: kind === 'name' ? 'Name color' : 'Bubble style' }),
      el('p', { class: 'pr-sheet-body', text: 'Saved with your Premium style.' }),
      list,
    ), { sheetClass: 'pr-choice-wrap' });
  }

  function openThemeSheet() {
    const grid = el('div', { class: 'pt-choice-grid' });
    themes.forEach((item) => {
      const preview = el('span', { class: 'pt-swatch', 'aria-hidden': 'true' });
      themeTile(preview, item.id);
      const row = el('button', {
        class: `pt-choice${item.id === draftTheme ? ' is-selected' : ''}`,
        type: 'button',
        'aria-pressed': String(item.id === draftTheme),
      },
        preview,
        el('span', { class: 'pt-choice-copy' },
          el('span', { class: 'pt-choice-label', text: item.label }),
          el('span', { class: 'pt-choice-sub', text: item.description || '' }),
        ),
      );
      row.onclick = () => {
        haptic('light');
        draftTheme = item.id;
        paintStyleValues();
        ov?.close();
      };
      grid.append(row);
    });
    const ov = openSheet(el('div', { class: 'pr-choice-sheet' },
      el('h2', { class: 'pr-sheet-title', text: 'Profile theme' }),
      el('p', {
        class: 'pr-sheet-body',
        text: 'A full profile backdrop. Your banner, photo, name and bio stay the same.',
      }),
      grid,
    ), { sheetClass: 'pr-theme-sheet' });
  }

  const customize = el('div', { class: 'pr-field pr-custom-field' },
    el('div', { class: 'pr-field-head' },
      el('span', { class: 'pr-field-label', text: 'Customize' }),
      styleUnlocked
        ? null
        : el('span', { class: 'pr-custom-badge', text: 'Premium' })),
    el('div', { class: 'st-list pr-custom-list' },
      customRow('Badge', badgeValue, isStaff ? null : () => {
        if (!availableBadges.length) {
          navigate('/premium');
          return;
        }
        openBadgePicker({ ...state, available_badges: availableBadges }, (fresh) => {
          if (!fresh) return;
          Object.assign(state, fresh);
          if (fresh.premium_style) state.premium_style = fresh.premium_style;
          badgeValue.textContent = badgeLabel(state.badge) || 'None';
          badgeSlot.replaceChildren(
            badgeEl(state.badge, { size: 18 })
            || el('span', { class: 'pr-custom-dot is-empty' }));
          paintStyleValues();
        });
      }, styleUnlocked ? badgeSlot : null),
      customRow('Name color', nameValue, () => openColorSheet('name'),
        styleUnlocked ? nameDot : null),
      customRow('Bubble style', bubbleValue, () => openColorSheet('bubble'),
        styleUnlocked ? bubbleDot : null),
      customRow('Profile theme', themeValue, openThemeSheet,
        styleUnlocked ? themeSwatch : null),
    ),
  );

  const styleNote = el('p', {
    class: 'pr-style-note',
    text: styleUnlocked
      ? 'Name color, bubble and theme save with the top-right Save.'
      : 'Premium unlocks name color, bubble style and profile themes.',
  });
  if (!styleUnlocked) {
    customize.append(el('button', {
      class: 'pr-style-unlock',
      type: 'button',
      text: 'Unlock with Premium',
      onclick: () => { haptic(); navigate('/premium'); },
    }));
  }
  customize.append(styleNote);

  root.append(nameField, bioField, customize);
  paintAvatar();

  /* ----- save state ----- */
  function profileDirty() {
    return nameInput.value.trim() !== initialName.trim()
      || bioInput.value.trim() !== initialBio.trim();
  }

  function dirty() {
    return profileDirty() || styleDirty();
  }

  function syncSave() {
    const name = nameInput.value.trim();
    saveBtn.disabled = saving || !name || !dirty();
    if (!saving) {
      saveBtn.innerHTML = '';
      saveBtn.append(saveLabel);
    }
  }

  function syncCounters() {
    nameCounter.textContent = `${nameInput.value.length}/${NAME_MAX}`;
    bioCounter.textContent = `${bioInput.value.length}/${BIO_MAX}`;
  }

  nameInput.addEventListener('input', () => {
    syncCounters();
    syncSave();
    if (!avatarUrl) paintAvatar();
  });
  bioInput.addEventListener('input', () => {
    syncCounters();
    syncSave();
  });
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      nameInput.blur();
    }
  });
  syncCounters();
  paintStyleValues();

  /* Keyboard: keep the focused field visible when the viewport shrinks. */
  const keepVisible = () => {
    const active = document.activeElement;
    if (active === nameInput || active === bioInput) {
      active.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  };
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', keepVisible);
    onCleanup(() => window.visualViewport.removeEventListener('resize', keepVisible));
  }

  async function pushStyle() {
    const fresh = await api.post('/chat/premium/style', {
      name_color_id: draftNameColor,
      bubble_style_id: draftBubble,
      profile_theme_id: draftTheme,
    }, { timeout: 15000 });
    if (fresh?.style) {
      state.premium_style = fresh.style;
      if (store.me) store.me.premium_style = fresh.style;
      initialNameColor = fresh.style.name_color_id || draftNameColor;
      initialBubble = fresh.style.bubble_style_id || draftBubble;
      initialTheme = fresh.style.profile_theme_id || 'default';
    } else {
      initialNameColor = draftNameColor;
      initialBubble = draftBubble;
      initialTheme = draftTheme;
    }
    draftNameColor = initialNameColor;
    draftBubble = initialBubble;
    draftTheme = initialTheme;
    paintStyleValues();
    return fresh;
  }

  /* ----- save ----- */
  async function save() {
    if (saving || saveBtn.disabled) return;
    const name = nameInput.value.trim().replace(/\s+/g, ' ');
    const bio = bioInput.value.trim();
    if (!name) {
      toast('Display name cannot be empty', 'error');
      nameInput.focus();
      return;
    }
    if (!dirty()) return;
    const hadProfileChanges = profileDirty();

    saving = true;
    saveBtn.disabled = true;
    saveBtn.innerHTML = '';
    saveBtn.append(el('span', { class: 'pr-spinner', 'aria-hidden': 'true' }));
    saveBtn.setAttribute('aria-busy', 'true');
    paintStyleValues();
    haptic('medium');
    try {
      if (styleDirty()) await pushStyle();
      if (hadProfileChanges) {
        const updated = await api.post('/me/profile', {
          display_name: name,
          bio,
        }, { timeout: 20000 });
        if (store.me) Object.assign(store.me, updated || {});
        store.lastRefresh = Date.now();
        store.emit();
      }
      haptic('success');
      navigate('/profile');
      toast(hadProfileChanges ? 'Profile updated' : 'Style saved');
    } catch (e) {
      toast(e.message || 'Could not update profile', 'error');
      haptic('error');
      saving = false;
      saveBtn.removeAttribute('aria-busy');
      paintStyleValues();
    }
  }
  saveBtn.addEventListener('click', save);

  /* ----- discard ----- */
  function leave() {
    haptic();
    navigate('/profile');
  }

  function openDiscard() {
    const discardBtn = el('button', {
      class: 'pr-sheet-action pr-sheet-danger',
      type: 'button',
      text: 'Discard',
    });
    const keepBtn = el('button', {
      class: 'pr-sheet-action pr-sheet-cancel',
      type: 'button',
      text: 'Keep editing',
    });
    const content = el('div', {},
      el('h2', { class: 'pr-sheet-title', text: 'Discard changes?' }),
      el('p', {
        class: 'pr-sheet-body',
        text: "Your edits won't be saved.",
      }),
      el('div', { class: 'pr-sheet-actions' }, discardBtn, keepBtn));
    const ov = openSheet(content, { sheetClass: 'pr-sheet' });
    if (!ov) return;
    keepBtn.onclick = () => ov.close();
    discardBtn.onclick = () => {
      ov.close();
      leave();
    };
  }

  backBtn.addEventListener('click', () => {
    if (dirty()) openDiscard();
    else leave();
  });

  /* ----- media actions ----- */
  const fileInput = el('input', {
    type: 'file',
    accept: 'image/jpeg,image/png,image/webp',
    hidden: true,
    'aria-label': 'Choose image',
  });
  root.append(fileInput);
  let uploadKind = '';

  function chooseFile(kind) {
    uploadKind = kind;
    fileInput.value = '';
    fileInput.click();
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file || !uploadKind) return;
    if (file.type && !MEDIA_TYPES.includes(file.type)) {
      toast('Choose a JPG, PNG or WebP image', 'error');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast('Image must be 8 MB or smaller', 'error');
      return;
    }
    const kind = uploadKind;
    uploadKind = '';
    const localUrl = URL.createObjectURL(file);
    const previous = kind === 'avatar' ? avatarUrl : bannerUrl;
    if (kind === 'avatar') {
      avatarUrl = localUrl;
      paintAvatar();
    } else {
      bannerUrl = localUrl;
      paintBanner();
    }
    try {
      const updated = await api.upload(`/me/${kind}`, file, { timeout: 60000 });
      Object.assign(state, updated || {});
      if (store.me) Object.assign(store.me, updated || {});
      store.emit();
      if (kind === 'avatar') {
        avatarUrl = state.avatar_url || state.photo_url || '';
        paintAvatar();
      } else {
        bannerUrl = state.banner_url || '';
        paintBanner();
      }
      haptic('light');
    } catch (e) {
      if (kind === 'avatar') {
        avatarUrl = previous;
        paintAvatar();
      } else {
        bannerUrl = previous;
        paintBanner();
      }
      toast(e.message || 'Upload failed', 'error');
      haptic('error');
    } finally {
      URL.revokeObjectURL(localUrl);
    }
  });

  function openMediaSheet(kind) {
    const isAvatar = kind === 'avatar';
    const hasPhoto = isAvatar ? !!state.avatar_is_custom : !!bannerUrl;
    const title = isAvatar ? 'Profile photo' : 'Banner';

    const chooseBtn = el('button', {
      class: 'pr-sheet-action pr-sheet-cancel',
      type: 'button',
      text: 'Choose from gallery',
    });
    const removeBtn = hasPhoto
      ? el('button', {
        class: 'pr-sheet-action pr-sheet-danger',
        type: 'button',
        text: isAvatar ? 'Remove photo' : 'Remove banner',
      })
      : null;
    const cancelBtn = el('button', {
      class: 'pr-sheet-action pr-sheet-cancel',
      type: 'button',
      text: 'Cancel',
    });
    const content = el('div', {},
      el('h2', { class: 'pr-sheet-title', text: title }),
      el('div', { class: 'pr-sheet-actions' },
        chooseBtn, removeBtn, cancelBtn));
    const ov = openSheet(content, { sheetClass: 'pr-sheet' });
    if (!ov) return;
    cancelBtn.onclick = () => ov.close();
    chooseBtn.onclick = () => {
      ov.close();
      setTimeout(() => chooseFile(kind), 220);
    };
    if (removeBtn) {
      removeBtn.onclick = async () => {
        ov.close();
        try {
          const updated = await api.del(`/me/${kind}`);
          Object.assign(state, updated || {});
          if (store.me) Object.assign(store.me, updated || {});
          store.emit();
          if (isAvatar) {
            avatarUrl = state.avatar_url || state.photo_url || '';
            paintAvatar();
          } else {
            bannerUrl = '';
            paintBanner();
          }
          haptic('light');
        } catch (e) {
          toast(e.message || 'Could not remove image', 'error');
          haptic('error');
        }
      };
    }
  }

  const openBannerSheet = () => openMediaSheet('banner');
  bannerBox.addEventListener('click', openBannerSheet);
  bannerBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openBannerSheet();
    }
  });
  bannerEditBtn.addEventListener('click', openBannerSheet);
  avatarBtn.addEventListener('click', () => openMediaSheet('avatar'));

  /* Reveal only after the first images are decoded, so nothing pops in after
     the loader disappears. */
  await Promise.all([preloadImage(avatarUrl), preloadImage(bannerUrl)]);
  if (!container.isConnected) return;
  container.replaceChildren(root);
}
