import { api } from './api.js?v=20261126aa';
import { navigate } from './router.js?v=20261126aa';
import { el, icon, emptyState, openSheet } from './ui.js?v=20261126aa';
import { idText } from './usernames.js?v=20261126aa';
import { badgeEl } from './badges.js?v=20261126aa';

export function formatPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0%';
  const rounded = Math.round(n * 100) / 100;
  const text = rounded.toFixed(2).replace(/\.?0+$/, '');
  return `${text || '0'}%`;
}

function skeletonRows(count = 5) {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i += 1) {
    frag.append(el('div', { class: 'ul-skeleton', 'aria-hidden': 'true' },
      el('div', { class: 'skeleton skel-av' }),
      el('div', { class: 'skel-lines' },
        el('div', { class: 'skeleton skel-line', style: `width:${64 + (i % 3) * 9}%` }),
        el('div', { class: 'skeleton skel-line short' }),
      ),
    ));
  }
  return frag;
}

function avatarFor(item) {
  const initial = (item.name || '?').trim().charAt(0).toUpperCase() || '?';
  const fallback = () => el('span', { class: 'ul-initial', text: initial });
  if (!item.photo_url) return fallback();
  const img = el('img', {
    src: item.photo_url,
    alt: '',
    loading: 'lazy',
    decoding: 'async',
    referrerpolicy: 'no-referrer',
  });
  img.addEventListener('error', () => img.replaceWith(fallback()));
  return img;
}

export async function openRelationshipList(userId, kind) {
  const isFollowers = kind === 'followers';
  const title = isFollowers ? 'Followers' : 'Following';
  const closeBtn = el('button', {
    class: 'ul-close',
    type: 'button',
    'aria-label': 'Close',
  }, icon('x'));
  const body = el('div', { class: 'ul-list' });

  const content = el('div', { class: 'ul-sheet' },
    el('div', { class: 'ul-sheet-head' },
      el('div', { class: 'ul-sheet-head-copy' },
        el('h2', { class: 'ul-sheet-title', text: title }),
        el('p', { class: 'ul-sheet-sub', text: isFollowers
          ? 'Players who follow this profile'
          : 'Players this profile is following' }),
      ),
      closeBtn,
    ),
    body,
  );

  const ov = openSheet(content, {
    snap: true,
    sheetClass: 'ul-sheet-wrap',
    peekRatio: 0.58,
    fullRatio: 0.92,
  });
  closeBtn.onclick = () => ov && ov.close();
  body.append(skeletonRows());

  try {
    const res = await api.get(`/users/${userId}/${kind}`, { limit: 50 });
    body.innerHTML = '';
    if (!res.items.length) {
      body.append(emptyState('user', 'Nobody here yet',
        isFollowers ? 'No followers yet.' : 'Not following anyone yet.'));
    } else {
      res.items.forEach((item) => {
        const handle = idText(item.id);
        const row = el('button', {
          class: 'ul-row',
          type: 'button',
          onclick: () => {
            if (ov) ov.close();
            if (item.is_self) navigate('/profile');
            else navigate(`/user/${item.id}`);
          },
        },
          el('span', { class: 'ul-av' }, avatarFor(item)),
          el('span', { class: 'ul-body' },
            el('b', {},
              el('span', { class: 'ul-name-text',
                text: item.name || `Player ${item.id}` }),
              badgeEl(item.badge, { size: 16 }),
            ),
            handle ? el('small', { text: handle }) : null,
            item.bio ? el('span', { class: 'ul-bio', text: item.bio }) : null,
          ),
          el('span', { class: 'ul-side' },
            item.is_self
              ? el('small', { text: 'You' })
              : (item.is_following ? el('small', { text: 'Following' }) : null),
            el('span', { class: 'ul-chev' }, icon('chevron')),
          ),
        );
        body.append(row);
      });
    }
  } catch (e) {
    body.innerHTML = '';
    body.append(emptyState('x', 'Could not load list', e.message));
  } finally {
    if (ov) requestAnimationFrame(() => ov.refreshSnap());
  }
}
