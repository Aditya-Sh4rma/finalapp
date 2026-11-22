import { api } from '../api.js?v=20261122a';
import { store } from '../store.js?v=20261122a';
import { navigate, onCleanup } from '../router.js?v=20261122a';
import { haptic } from '../tg.js?v=20261122a';
import { el, icon, toast, openSheet } from '../ui.js?v=20261122a';

const NAME_MAX = 32;
const BIO_MAX = 150;
const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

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
      renderError(container);
      return;
    }
  }

  container.innerHTML = '';
  const root = el('section', { class: 'pr-page pr-edit' });
  container.append(root);

  let state = { ...me };
  const nameOf = (profile) => profile.name || profile.display_name
    || profile.first_name || `Player ${profile.id}`;
  const initialName = (state.display_name || state.name
    || state.first_name || '').slice(0, NAME_MAX);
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

  root.append(nameField, bioField);
  paintAvatar();

  /* ----- save state ----- */
  let saving = false;

  function dirty() {
    return nameInput.value.trim() !== initialName.trim()
      || bioInput.value.trim() !== initialBio.trim();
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
  syncSave();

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

    saving = true;
    saveBtn.disabled = true;
    saveBtn.innerHTML = '';
    saveBtn.append(el('span', { class: 'pr-spinner', 'aria-hidden': 'true' }));
    saveBtn.setAttribute('aria-busy', 'true');
    haptic('medium');
    try {
      const updated = await api.post('/me/profile', {
        display_name: name,
        bio,
      }, { timeout: 20000 });
      if (store.me) Object.assign(store.me, updated || {});
      store.lastRefresh = Date.now();
      store.emit();
      haptic('success');
      navigate('/profile');
      toast('Profile updated');
    } catch (e) {
      toast(e.message || 'Could not update profile', 'error');
      haptic('error');
      saving = false;
      saveBtn.removeAttribute('aria-busy');
      syncSave();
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
}
