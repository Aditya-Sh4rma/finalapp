import { api } from '../api.js?v=20261126ab';
import { el, icon, timeAgo, toast, openSheet } from '../ui.js?v=20261126ab';
import { haptic } from '../tg.js?v=20261126ab';
import { onCleanup } from '../router.js?v=20261126ab';
import { mountCommunityDrawer } from '../community.js?v=20261126ab';

const KIND_LABEL = {
  update: 'App update',
  character: 'New character',
  feature: 'New feature',
  event: 'Event',
  notice: 'Important',
};

const THEMES = [
  { id: 'sakura', name: 'Sakura', hint: 'Rose dusk' },
  { id: 'pearl', name: 'Pearl', hint: 'Warm light' },
  { id: 'midnight', name: 'Midnight', hint: 'Violet night' },
  { id: 'mint', name: 'Mint', hint: 'Fresh light' },
  { id: 'ember', name: 'Ember', hint: 'Golden dark' },
];
const DEFAULT_THEME = 'sakura';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/* Remembered for this tab only, so re-entering the channel paints the last
   known global theme instantly. The server value always wins on load. */
let cachedChannel = {
  theme: DEFAULT_THEME,
  wallpaper_url: null,
  has_wallpaper: false,
};

function normalizeChannel(raw) {
  const theme = THEMES.some((t) => t.id === raw?.theme)
    ? raw.theme
    : DEFAULT_THEME;
  const wallpaperUrl = raw?.wallpaper_url || null;
  return {
    theme,
    wallpaper_url: wallpaperUrl,
    has_wallpaper: !!wallpaperUrl,
  };
}

function formatImageSize(w, h) {
  return w && h ? `${w} × ${h} pixels` : 'Image ready';
}

export async function render(container) {
  let channel = normalizeChannel(cachedChannel);
  let themeId = channel.theme;

  const page = container.closest('.page') || container.parentElement;
  container.classList.add('upd-page');
  container.dataset.ch = themeId;
  if (page) page.classList.add('upd-shell');

  /* The wallpaper is appended to <body> on purpose. The page view animates
     with a transform, which would otherwise turn `position: fixed` into a
     container-relative box and make the theme scroll away. */
  const wallpaper = el('div', {
    class: 'upd-wallpaper',
    'aria-hidden': 'true',
  });
  document.body.append(wallpaper);
  document.body.classList.add('upd-open');
  document.body.dataset.updCh = themeId;

  onCleanup(() => {
    if (page) page.classList.remove('upd-shell');
    wallpaper.remove();
    document.body.classList.remove('upd-open');
    delete document.body.dataset.updCh;
  });

  const menuBtn = el('button', {
    class: 'gc-menu-btn',
    type: 'button',
    'aria-label': 'Open community menu',
    'aria-expanded': 'false',
    'aria-controls': 'rooms-drawer',
  }, icon('menu'));
  mountCommunityDrawer({ menuBtn });

  const publishSlot = el('div', { class: 'upd-action-slot' });
  const headActions = el('div', { class: 'upd-head-actions' }, publishSlot);
  const themeBtn = el('button', {
    class: 'upd-icon-btn',
    type: 'button',
    'aria-label': 'Change channel theme',
  }, icon('palette'));
  themeBtn.onclick = () => openThemePicker();

  const head = el('header', { class: 'upd-head' },
    el('div', { class: 'upd-head-left' }, menuBtn,
      el('div', { class: 'upd-head-copy' },
        el('span', { class: 'upd-kicker', text: 'OFFICIAL CHANNEL' }),
        el('h2', { class: 'upd-head-title', text: 'Announcements' }))),
    headActions);

  const stage = el('div', { class: 'upd-stage' });
  container.append(head, stage);

  function paintWallpaper() {
    const hasImage = !!channel.wallpaper_url;
    wallpaper.dataset.ch = themeId;
    wallpaper.classList.toggle('has-image', hasImage);
    container.classList.toggle('has-wallpaper', hasImage);
    if (hasImage) {
      const safe = String(channel.wallpaper_url).replace(/"/g, '%22');
      wallpaper.style.setProperty('--upd-image', `url("${safe}")`);
    } else {
      wallpaper.style.removeProperty('--upd-image');
    }
  }

  function applyChannel(next, { syncCache = true } = {}) {
    channel = normalizeChannel({ ...channel, ...(next || {}) });
    themeId = channel.theme;
    container.dataset.ch = themeId;
    document.body.dataset.updCh = themeId;
    const theme = THEMES.find((t) => t.id === themeId);
    themeBtn.setAttribute('aria-label',
      `Channel theme: ${theme ? theme.name : 'Sakura'}`);
    paintWallpaper();
    if (syncCache) cachedChannel = { ...channel };
  }

  applyChannel(channel, { syncCache: false });

  function channelIntro(count) {
    return el('section', { class: 'upd-channel' },
      el('div', { class: 'upd-ch-avatar' }, icon('star')),
      el('div', { class: 'upd-ch-info' },
        el('div', { class: 'upd-ch-name' },
          el('span', { text: 'Waifu Realm' }),
          icon('badge-check', 'upd-verified')),
        el('p', {
          class: 'upd-ch-desc',
          text: 'Official updates, character drops, features and events — all in one place.',
        }),
        el('span', {
          class: 'upd-ch-meta',
          text: `${count} ${count === 1 ? 'post' : 'posts'} · Read-only channel`,
        })));
  }

  function openImage(item) {
    if (!item.image_url) return;
    haptic('light');
    const content = el('div', { class: 'upd-lightbox' },
      el('img', {
        src: item.image_url,
        alt: item.title || 'Announcement image',
        decoding: 'async',
      }),
      el('div', { class: 'upd-lightbox-copy' },
        el('span', { class: 'upd-lightbox-kicker', text: 'WAIFU REALM · OFFICIAL' }),
        el('h3', { class: 'upd-lightbox-title', text: item.title }),
        item.caption
          ? el('p', { class: 'upd-lightbox-caption', text: item.caption })
          : null));
    openSheet(content, { sheetClass: 'upd-lightbox-sheet' });
  }

  function announcementCard(item, index) {
    let media = null;
    if (item.image_url) {
      const img = el('img', {
        src: item.image_url,
        alt: item.title || 'Announcement image',
        loading: 'lazy',
        decoding: 'async',
        role: 'button',
        tabindex: '0',
        'aria-label': 'Open image',
      });
      const open = () => openImage(item);
      img.addEventListener('click', open);
      img.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
      media = el('figure', { class: 'upd-media' }, img,
        item.caption
          ? el('figcaption', { class: 'upd-caption', text: item.caption })
          : null);
    }

    return el('article', {
      class: 'upd-card' + (media ? ' has-media' : ''),
    },
      el('div', { class: 'upd-post-head' },
        el('div', { class: 'upd-post-avatar' }, icon('star')),
        el('div', { class: 'upd-post-author' },
          el('div', { class: 'upd-author-row' },
            el('span', { class: 'upd-author-name', text: 'Waifu Realm' }),
            icon('badge-check', 'upd-verified')),
          el('span', { class: 'upd-author-sub', text: 'Official channel' })),
        el('time', {
          class: 'upd-time',
          datetime: item.created_at || '',
          text: timeAgo(item.created_at),
        })),
      el('div', { class: 'upd-tags' },
        el('span', {
          class: 'upd-kind',
          text: KIND_LABEL[item.kind] || 'Update',
        }),
        index === 0
          ? el('span', { class: 'upd-pin' }, icon('pin'), 'Latest')
          : null),
      el('h3', { class: 'upd-title', text: item.title }),
      item.body ? el('p', { class: 'upd-body', text: item.body }) : null,
      media);
  }

  function emptyChannel() {
    return el('div', { class: 'upd-empty' },
      el('div', { class: 'upd-empty-icon' }, icon('bell')),
      el('h3', { text: 'No posts yet' }),
      el('p', {
        text: 'Official app updates, new characters and events will appear here.',
      }));
  }

  function errorChannel(message) {
    const retry = el('button', {
      class: 'upd-retry',
      type: 'button',
      onclick: () => load(),
    }, icon('refresh-cw'), 'Try again');
    return el('div', { class: 'upd-empty' },
      el('div', { class: 'upd-empty-icon' }, icon('info')),
      el('h3', { text: 'Could not load announcements' }),
      el('p', { text: message || 'Please try again.' }),
      retry);
  }

  function openThemePicker() {
    const closeBtn = el('button', {
      class: 'rooms-close',
      type: 'button',
      'aria-label': 'Close',
    }, icon('x'));
    const grid = el('div', { class: 'upd-theme-grid' });
    let busy = false;
    let overlay = null;

    function syncOptions() {
      grid.querySelectorAll('.upd-theme-opt').forEach((option) => {
        const active = option.dataset.theme === themeId;
        option.classList.toggle('active', active);
        option.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }

    THEMES.forEach((theme) => {
      const active = theme.id === themeId;
      const option = el('button', {
        class: 'upd-theme-opt' + (active ? ' active' : ''),
        type: 'button',
        'aria-pressed': active ? 'true' : 'false',
      },
        el('span', { class: 'upd-swatch', 'data-ch': theme.id }),
        el('span', { class: 'upd-theme-copy' },
          el('span', { class: 'upd-theme-name', text: theme.name }),
          el('span', { class: 'upd-theme-hint', text: theme.hint })),
        el('span', { class: 'upd-theme-check' }, icon('check')));
      option.dataset.theme = theme.id;
      option.onclick = async () => {
        if (busy || theme.id === themeId) return;
        busy = true;
        const previous = themeId;
        applyChannel({ theme: theme.id });
        syncOptions();
        haptic('light');
        try {
          const res = await api.put('/announcements/theme', { theme: theme.id });
          applyChannel(res);
          syncOptions();
          toast('Channel theme updated');
          if (overlay) overlay.close();
        } catch (e) {
          applyChannel({ theme: previous });
          syncOptions();
          toast(e.message || 'Could not update the channel theme', 'error');
          haptic('error');
        } finally {
          busy = false;
        }
      };
      grid.append(option);
    });

    /* ----- global wallpaper (admins only) ----- */
    const preview = el('span', { class: 'upd-wall-preview', 'data-ch': themeId });
    const uploadLabel = el('span', { text: 'Upload wallpaper' });
    const uploadBtn = el('button', {
      class: 'upd-wall-action',
      type: 'button',
    }, icon('image'), uploadLabel);
    const removeBtn = channel.wallpaper_url
      ? el('button', {
        class: 'upd-wall-action is-danger',
        type: 'button',
      }, icon('trash'), el('span', { text: 'Remove wallpaper' }))
      : null;
    const fileInput = el('input', {
      type: 'file',
      accept: 'image/jpeg,image/png,image/webp',
      hidden: true,
      'aria-label': 'Choose a channel wallpaper',
    });

    function paintPreview() {
      preview.dataset.ch = themeId;
      preview.classList.toggle('has-image', !!channel.wallpaper_url);
      if (channel.wallpaper_url) {
        const safe = String(channel.wallpaper_url).replace(/"/g, '%22');
        preview.style.setProperty('--upd-image', `url("${safe}")`);
      } else {
        preview.style.removeProperty('--upd-image');
      }
    }
    paintPreview();

    function setBusy(value) {
      busy = value;
      uploadBtn.disabled = value;
      if (removeBtn) removeBtn.disabled = value;
    }

    uploadBtn.onclick = () => fileInput.click();

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      if (file.type && !MEDIA_TYPES.includes(file.type)) {
        toast('Choose a JPG, PNG or WebP image', 'error');
        return;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        toast('Image must be 8 MB or smaller', 'error');
        return;
      }
      setBusy(true);
      uploadLabel.textContent = 'Uploading…';
      try {
        const res = await api.upload('/announcements/wallpaper', file, {
          timeout: 60000,
        });
        applyChannel(res);
        haptic('light');
        toast('Channel wallpaper updated');
        if (overlay) overlay.close();
      } catch (e) {
        toast(e.message || 'Could not upload the wallpaper', 'error');
        haptic('error');
      } finally {
        uploadLabel.textContent = 'Upload wallpaper';
        setBusy(false);
      }
    });

    if (removeBtn) {
      removeBtn.onclick = async () => {
        setBusy(true);
        try {
          const res = await api.del('/announcements/wallpaper');
          applyChannel(res);
          haptic('light');
          toast('Channel wallpaper removed');
          if (overlay) overlay.close();
        } catch (e) {
          toast(e.message || 'Could not remove the wallpaper', 'error');
          haptic('error');
        } finally {
          setBusy(false);
        }
      };
    }

    const wallpaperRow = el('div', { class: 'upd-wall-row' },
      preview,
      el('div', { class: 'upd-wall-copy' },
        el('span', { class: 'upd-wall-title', text: 'Channel wallpaper' }),
        el('span', {
          class: 'upd-wall-hint',
          text: channel.wallpaper_url
            ? 'Shown behind every post for all players.'
            : 'Use a photo as the fixed channel background.',
        }),
        el('div', { class: 'upd-wall-actions' }, uploadBtn, removeBtn)));

    const content = el('div', { class: 'upd-theme-panel' },
      el('div', { class: 'rm-modal-head' },
        el('div', {},
          el('h2', { class: 'rm-modal-title', text: 'Channel theme' }),
          el('p', {
            class: 'upd-theme-sub',
            text: 'Admin only. Theme and wallpaper apply to every player and stay fixed while posts scroll.',
          })),
        closeBtn),
      wallpaperRow,
      fileInput,
      el('div', { class: 'upd-theme-divider' }),
      el('h3', { class: 'upd-theme-section', text: 'Theme' }),
      grid);

    overlay = openSheet(content, { sheetClass: 'upd-theme-sheet' });
    if (!overlay) return;
    closeBtn.onclick = () => overlay.close();
  }

  function openComposer(reload) {
    const titleInput = el('input', {
      class: 'rm-field-input',
      type: 'text',
      maxlength: '120',
      placeholder: 'Announcement title',
      autocomplete: 'off',
      'aria-label': 'Announcement title',
    });
    const bodyInput = el('textarea', {
      class: 'rm-field-input upd-textarea',
      rows: '5',
      maxlength: '4000',
      placeholder: 'Write the official announcement…',
      'aria-label': 'Announcement message',
    });
    const kindSelect = el('select', {
      class: 'rm-field-input',
      'aria-label': 'Announcement type',
    },
      el('option', { value: 'update' }, 'App update'),
      el('option', { value: 'character' }, 'New character'),
      el('option', { value: 'feature' }, 'New feature'),
      el('option', { value: 'event' }, 'Event'),
      el('option', { value: 'notice' }, 'Important notice'));

    const captionInput = el('textarea', {
      class: 'rm-field-input upd-textarea upd-caption-input',
      rows: '3',
      maxlength: '800',
      placeholder: 'Caption shown under the image…',
      'aria-label': 'Image caption',
    });

    const imageInput = el('input', {
      type: 'file',
      accept: 'image/jpeg,image/png,image/webp',
      hidden: true,
      'aria-label': 'Choose announcement image',
    });
    const previewImg = el('img', { alt: 'Announcement image preview' });
    const uploadNote = el('span', { class: 'upd-upload-note' });
    const removeMediaBtn = el('button', {
      class: 'upd-remove-media',
      type: 'button',
      'aria-label': 'Remove image',
    }, icon('trash'));
    const mediaBox = el('div', { class: 'upd-compose-media', hidden: true },
      previewImg,
      el('div', { class: 'upd-compose-media-bar' }, uploadNote, removeMediaBtn));
    const captionFields = el('div', { class: 'upd-media-fields', hidden: true },
      el('label', { class: 'rm-field-label', text: 'Image caption' }),
      el('div', { class: 'rm-field' }, captionInput));
    const attachBtn = el('button', {
      class: 'upd-attach',
      type: 'button',
    }, icon('image'), 'Add image');

    let imageKey = '';
    let imageUrl = '';
    let objectUrl = null;
    let uploading = false;
    let busy = false;
    let closed = false;
    let published = false;

    const errorEl = el('div', { class: 'rm-modal-error', role: 'alert', hidden: true });
    const submitLabel = el('span', { text: 'Publish' });
    const submitBtn = el('button', {
      class: 'rm-modal-primary',
      type: 'button',
    }, icon('send'), submitLabel);
    const closeBtn = el('button', {
      class: 'rooms-close',
      type: 'button',
      'aria-label': 'Close',
    }, icon('x'));

    function showError(message) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    }

    function syncSubmit() {
      submitBtn.disabled = busy || uploading;
    }

    function discardKey(key) {
      if (!key) return;
      api.del('/announcements/image', { query: { key } }).catch(() => {});
    }

    function clearMedia() {
      imageKey = '';
      imageUrl = '';
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
      previewImg.removeAttribute('src');
      mediaBox.hidden = true;
      captionFields.hidden = true;
      captionInput.value = '';
      uploadNote.textContent = '';
      imageInput.value = '';
      errorEl.hidden = true;
    }

    attachBtn.onclick = () => imageInput.click();
    removeMediaBtn.onclick = () => {
      const key = imageKey;
      clearMedia();
      discardKey(key);
      haptic('light');
    };

    imageInput.addEventListener('change', async () => {
      const file = imageInput.files && imageInput.files[0];
      imageInput.value = '';
      if (!file) return;
      if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
        showError('Upload a JPEG, PNG, or WebP image.');
        return;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        showError('Image must be 8 MB or smaller.');
        return;
      }
      const previousKey = imageKey;
      const previousUrl = imageUrl;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = URL.createObjectURL(file);
      previewImg.src = objectUrl;
      mediaBox.hidden = false;
      captionFields.hidden = false;
      uploading = true;
      attachBtn.disabled = true;
      removeMediaBtn.disabled = true;
      uploadNote.textContent = 'Uploading image…';
      errorEl.hidden = true;
      syncSubmit();
      try {
        const res = await api.upload('/announcements/image', file, { timeout: 30000 });
        if (!res || !res.key) throw new Error('Could not upload image');
        if (closed) {
          discardKey(res.key);
          return;
        }
        imageKey = res.key;
        imageUrl = res.url || '';
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
          objectUrl = null;
        }
        if (imageUrl) previewImg.src = imageUrl;
        uploadNote.textContent = formatImageSize(res.width, res.height);
        if (previousKey && previousKey !== imageKey) discardKey(previousKey);
        haptic('light');
      } catch (e) {
        if (closed) return;
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
          objectUrl = null;
        }
        if (previousKey) {
          imageKey = previousKey;
          imageUrl = previousUrl;
          if (previousUrl) previewImg.src = previousUrl;
          else previewImg.removeAttribute('src');
          mediaBox.hidden = false;
          captionFields.hidden = false;
          uploadNote.textContent = 'Current image kept';
        } else {
          clearMedia();
        }
        showError(e.message || 'Could not upload image');
        haptic('error');
      } finally {
        if (!closed) {
          uploading = false;
          attachBtn.disabled = false;
          removeMediaBtn.disabled = false;
          syncSubmit();
        }
      }
    });

    const content = el('div', { class: 'rm-modal' },
      el('div', { class: 'rm-modal-head' },
        el('div', {},
          el('h2', { class: 'rm-modal-title', text: 'New announcement' }),
          el('p', {
            class: 'upd-theme-sub',
            text: 'Post text, a channel image with a caption, or both.',
          })),
        closeBtn),
      el('label', { class: 'rm-field-label', text: 'Title' }),
      el('div', { class: 'rm-field' }, titleInput),
      el('label', { class: 'rm-field-label', text: 'Message' }),
      el('div', { class: 'rm-field' }, bodyInput),
      el('label', { class: 'rm-field-label', text: 'Type' }),
      el('div', { class: 'rm-field' }, kindSelect),
      el('div', { class: 'upd-attach-row' }, attachBtn, imageInput),
      mediaBox,
      captionFields,
      errorEl,
      submitBtn);

    const ov = openSheet(content, {
      sheetClass: 'rm-modal-sheet',
      onClose: () => {
        closed = true;
        if (published) return;
        const key = imageKey;
        imageKey = '';
        discardKey(key);
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
          objectUrl = null;
        }
      },
    });
    if (!ov) return;
    closeBtn.onclick = () => ov.close();
    setTimeout(() => titleInput.focus(), 260);

    submitBtn.addEventListener('click', async () => {
      if (busy || uploading) return;
      const title = titleInput.value.trim();
      const body = bodyInput.value.trim();
      if (!title) {
        showError('Title is required.');
        return;
      }
      if (!body && !imageKey) {
        showError('Write a message or add an image.');
        return;
      }
      busy = true;
      errorEl.hidden = true;
      submitLabel.textContent = 'Publishing…';
      syncSubmit();
      haptic('medium');
      try {
        await api.post('/announcements', {
          title,
          body,
          kind: kindSelect.value,
          image_key: imageKey,
          caption: imageKey ? captionInput.value.trim() : '',
        }, { timeout: 20000 });
        haptic('success');
        published = true;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        ov.close();
        toast('Announcement published');
        if (reload) reload();
      } catch (e) {
        showError(e.message || 'Could not publish announcement');
        haptic('error');
      } finally {
        busy = false;
        submitLabel.textContent = 'Publish';
        syncSubmit();
      }
    });

    syncSubmit();
  }

  async function load() {
    stage.innerHTML = '';
    stage.append(
      el('div', { class: 'upd-channel upd-skel' }),
      el('div', { class: 'upd-skel upd-skel-post' }),
      el('div', { class: 'upd-skel upd-skel-post' }));
    let res;
    try {
      res = await api.get('/announcements', { limit: 30 });
    } catch (e) {
      stage.innerHTML = '';
      stage.append(errorChannel(e.message));
      return;
    }

    /* The channel theme is global and admin-controlled. Regular players get
       the server theme but never the picker. */
    applyChannel(res.channel || {});

    publishSlot.innerHTML = '';
    if (res.can_publish) {
      headActions.prepend(themeBtn);
      publishSlot.append(el('button', {
        class: 'upd-icon-btn',
        type: 'button',
        'aria-label': 'New announcement',
        onclick: () => openComposer(load),
      }, icon('plus')));
    } else {
      themeBtn.remove();
    }

    const items = res.items || [];
    stage.innerHTML = '';
    stage.append(channelIntro(items.length));
    if (!items.length) {
      stage.append(emptyChannel());
      return;
    }

    const list = el('div', { class: 'upd-list' });
    items.forEach((item, index) => list.append(announcementCard(item, index)));
    stage.append(list);

    /* The first item is the newest one the user can actually see right now.
       A post published a moment later stays unread. */
    api.post('/announcements/read', { last_id: items[0].id }).catch(() => {});
  }

  await load();
}
