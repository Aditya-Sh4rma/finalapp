import { api } from '../api.js?v=20261114a';
import { el, icon, emptyState, timeAgo, toast, openSheet } from '../ui.js?v=20261114a';
import { haptic } from '../tg.js?v=20261114a';
import { mountCommunityDrawer } from '../community.js?v=20261114a';

const KIND_LABEL = {
  update: 'App update',
  character: 'New character',
  feature: 'New feature',
  event: 'Event',
  notice: 'Important',
};

export async function render(container) {
  const menuBtn = el('button', {
    class: 'gc-menu-btn',
    type: 'button',
    'aria-label': 'Open community menu',
  }, icon('menu'));
  mountCommunityDrawer({ menuBtn });

  const publishSlot = el('div', { class: 'upd-publish-slot' });
  const body = el('div', { class: 'upd-stage' });
  container.append(
    el('div', { class: 'row-between mb-12 gc-head' },
      el('div', { class: 'gc-head-left' }, menuBtn,
        el('h2', { class: 'gc-title', text: 'Announcements' })),
      publishSlot),
    body);
  body.append(el('div', { class: 'upd-loading' },
    el('div', { class: 'skeleton', style: 'height:96px;border-radius:16px' }),
    el('div', { class: 'skeleton mt-10', style: 'height:96px;border-radius:16px' })));

  function announcementCard(item) {
    return el('article', { class: 'upd-card' },
      el('div', { class: 'upd-meta' },
        el('span', {
          class: 'upd-kind',
          text: KIND_LABEL[item.kind] || 'Update',
        }),
        el('span', { class: 'upd-time', text: timeAgo(item.created_at) })),
      el('h3', { class: 'upd-title', text: item.title }),
      el('p', { class: 'upd-body', text: item.body }));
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
      rows: '6',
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

    const content = el('div', { class: 'rm-modal' },
      el('div', { class: 'rm-modal-head' },
        el('h2', { class: 'rm-modal-title', text: 'New announcement' }),
        closeBtn),
      el('label', { class: 'rm-field-label', text: 'Title' }),
      el('div', { class: 'rm-field' }, titleInput),
      el('label', { class: 'rm-field-label', text: 'Message' }),
      el('div', { class: 'rm-field' }, bodyInput),
      el('label', { class: 'rm-field-label', text: 'Type' }),
      el('div', { class: 'rm-field' }, kindSelect),
      errorEl,
      submitBtn);

    const ov = openSheet(content, { sheetClass: 'rm-modal-sheet' });
    if (!ov) return;
    closeBtn.onclick = () => ov.close();
    setTimeout(() => titleInput.focus(), 260);

    let busy = false;
    submitBtn.addEventListener('click', async () => {
      if (busy) return;
      const title = titleInput.value.trim();
      const body = bodyInput.value.trim();
      if (!title || !body) {
        errorEl.textContent = 'Title and message are required.';
        errorEl.hidden = false;
        return;
      }
      busy = true;
      errorEl.hidden = true;
      submitBtn.disabled = true;
      submitLabel.textContent = 'Publishing…';
      haptic('medium');
      try {
        await api.post('/announcements', {
          title,
          body,
          kind: kindSelect.value,
        }, { timeout: 15000 });
        haptic('success');
        ov.close();
        toast('Announcement published');
        if (reload) reload();
      } catch (e) {
        errorEl.textContent = e.message || 'Could not publish announcement';
        errorEl.hidden = false;
        haptic('error');
      } finally {
        busy = false;
        submitBtn.disabled = false;
        submitLabel.textContent = 'Publish';
      }
    });
  }

  async function load() {
    let res;
    try {
      res = await api.get('/announcements', { limit: 30 });
    } catch (e) {
      body.innerHTML = '';
      publishSlot.innerHTML = '';
      body.append(emptyState('bell', 'Could not load announcements',
        e.message || 'Please try again.'));
      return;
    }

    body.innerHTML = '';
    publishSlot.innerHTML = '';
    if (res.can_publish) {
      publishSlot.append(el('button', {
        class: 'btn btn-ghost btn-sm',
        type: 'button',
        onclick: () => openComposer(load),
      }, icon('plus'), 'New'));
    }

    const items = res.items || [];
    if (!items.length) {
      body.append(emptyState('bell', 'No announcements yet',
        'Official app updates, new characters and events will appear here.'));
      return;
    }

    const list = el('div', { class: 'upd-list' });
    for (const item of items) list.append(announcementCard(item));
    body.append(list);

    /* The first item is the newest one the user can actually see right now.
       A post published a moment later stays unread. */
    api.post('/announcements/read', { last_id: items[0].id }).catch(() => {});
  }

  await load();
}
