import { api } from './api.js?v=20261126ac';
import { navigate } from './router.js?v=20261126ac';
import { haptic } from './tg.js?v=20261126ac';
import { el, icon, openSheet } from './ui.js?v=20261126ac';
import { idText } from './usernames.js?v=20261126ac';
import { badgeEl } from './badges.js?v=20261126ac';

function initialFor(item) {
  return (item.name || item.first_name || '?')
    .trim().charAt(0).toUpperCase() || '?';
}

function playerAvatar(item, className = '') {
  const cls = `us-av${className ? ' ' + className : ''}`;
  if (item.photo_url) {
    const img = el('img', {
      src: item.photo_url,
      alt: '',
      loading: 'lazy',
      decoding: 'async',
      referrerpolicy: 'no-referrer',
    });
    img.addEventListener('error', () => img.replaceWith(
      el('span', { class: cls + ' us-av-empty', text: initialFor(item) }),
    ));
    return el('span', { class: cls }, img);
  }
  return el('span', {
    class: cls + (item.is_registered === false ? ' us-av-bot' : ''),
    text: initialFor(item),
  });
}

function playerMeta(item) {
  return idText(item.id);
}

function resultRow(item, close) {
  const count = Number(item.character_count) || 0;
  const row = el('button', {
    class: 'us-row',
    type: 'button',
    onclick: () => {
      haptic();
      close();
      navigate(`/user/${item.id}`);
    },
  },
    playerAvatar(item),
    el('span', { class: 'us-body' },
      el('b', {},
        el('span', { class: 'us-name-text',
          text: item.name || item.display_name || item.first_name
            || `Player ${item.id}` }),
        badgeEl(item.badge, { size: 16 }),
      ),
      el('small', { text: playerMeta(item) }),
      el('span', { class: 'us-sub' },
        count > 0
          ? `${count.toLocaleString('en-US')} character${count === 1 ? '' : 's'}`
          : 'No characters yet',
      ),
    ),
    el('span', { class: 'us-chev' }, icon('chevron')),
  );
  return row;
}

function idleState(title = 'Find a player', subtitle = 'Search by display name or Telegram user ID.') {
  return el('div', { class: 'us-empty' },
    el('span', { class: 'us-empty-ic' }, icon('search')),
    el('h3', { text: title }),
    el('p', { text: subtitle }),
  );
}

function skeletonRows(count = 5) {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i += 1) {
    frag.append(el('div', { class: 'us-skel', 'aria-hidden': 'true' },
      el('div', { class: 'skeleton us-skel-av' }),
      el('div', { class: 'us-skel-body' },
        el('div', { class: 'skeleton us-skel-line', style: `width:${48 + (i % 3) * 13}%` }),
        el('div', { class: 'skeleton us-skel-line short' }),
      ),
    ));
  }
  return frag;
}

export function openUserSearch() {
  const input = el('input', {
    type: 'search',
    placeholder: 'Name or ID…',
    autocomplete: 'off',
    autocapitalize: 'none',
    spellcheck: 'false',
    enterkeyhint: 'search',
    'aria-label': 'Search players by name or user ID',
  });
  const clearBtn = el('button', {
    class: 'us-clear',
    type: 'button',
    'aria-label': 'Clear search',
    hidden: true,
    onclick: () => {
      input.value = '';
      clearBtn.hidden = true;
      paintIdle();
      input.focus();
    },
  }, icon('x'));

  const closeBtn = el('button', {
    class: 'ul-close',
    type: 'button',
    'aria-label': 'Close search',
  }, icon('x'));

  const results = el('div', { class: 'us-results', 'aria-live': 'polite' });
  const content = el('div', { class: 'us-sheet' },
    el('div', { class: 'us-head' },
      el('div', { class: 'us-head-copy' },
        el('h2', { class: 'us-title', text: 'Search players' }),
        el('p', { class: 'us-subtitle', text: 'Open any collector profile by name or ID.' }),
      ),
      closeBtn,
    ),
    el('div', { class: 'search-bar us-search' }, icon('search'), input, clearBtn),
    results,
  );

  const ov = openSheet(content, {
    sheetClass: 'us-sheet-wrap',
    onClose: () => { seq += 1; },
  });
  if (!ov) return;
  closeBtn.onclick = () => ov.close();

  let seq = 0;
  let timer = null;
  let lastItems = [];
  let page = 1;
  let hasMore = false;
  let currentQuery = '';
  let loadingMore = false;

  function paintIdle() {
    seq += 1;
    lastItems = [];
    page = 1;
    hasMore = false;
    currentQuery = '';
    results.innerHTML = '';
    results.append(idleState(
      input.value.trim().length === 1 ? 'Keep typing' : 'Find a player',
      input.value.trim().length === 1
        ? 'Enter at least 2 characters or the full Telegram ID.'
        : 'Search by display name or Telegram user ID.',
    ));
  }

  function paintLoading() {
    results.innerHTML = '';
    results.append(skeletonRows());
  }

  function paintEmpty(query) {
    results.innerHTML = '';
    results.append(idleState(
      'No players found',
      `Nothing matches “${query}”. Try another name or the user ID.`,
    ));
  }

  function moreButton() {
    return el('button', {
      class: 'btn btn-ghost us-more',
      type: 'button',
      style: 'width:100%;margin-top:10px',
      text: loadingMore ? 'Loading…' : 'Load more',
      disabled: loadingMore ? '' : null,
      onclick: () => { runSearch(false); },
    });
  }

  function paintItems(items, append = false) {
    if (!append) {
      lastItems = [];
      results.innerHTML = '';
    } else {
      const old = results.querySelector('.us-more');
      if (old) old.remove();
    }
    lastItems = lastItems.concat(items);
    if (!lastItems.length) {
      paintEmpty(input.value.trim());
      return;
    }
    const list = document.createDocumentFragment();
    items.forEach((item) => list.append(resultRow(item, () => ov.close())));
    results.append(list);
    if (hasMore) results.append(moreButton());
  }

  async function runSearch(reset = true) {
    const q = input.value.trim();
    clearBtn.hidden = !q;
    if (q.length < 2) {
      paintIdle();
      return;
    }
    if (reset) {
      page = 1;
      currentQuery = q;
      hasMore = false;
    } else if (q !== currentQuery) {
      return;
    }
    const mine = ++seq;
    loadingMore = !reset;
    if (reset) paintLoading();
    try {
      const res = await api.get('/users/search', {
        q, limit: 20, page,
      });
      if (mine !== seq) return;
      hasMore = !!res.has_more;
      page += 1;
      paintItems(res.items || [], !reset);
    } catch (e) {
      if (mine !== seq) return;
      if (!reset) {
        hasMore = false;
        const old = results.querySelector('.us-more');
        if (old) old.remove();
        return;
      }
      results.innerHTML = '';
      results.append(idleState('Search failed', e.message || 'Please try again.'));
    } finally {
      if (mine === seq) loadingMore = false;
    }
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(runSearch, 260);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (lastItems.length === 1) {
      haptic();
      ov.close();
      navigate(`/user/${lastItems[0].id}`);
    } else {
      clearTimeout(timer);
      runSearch();
    }
  });

  paintIdle();
  setTimeout(() => {
    input.focus({ preventScroll: true });
  }, 220);
}
