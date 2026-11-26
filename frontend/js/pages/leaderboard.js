import { api } from '../api.js?v=20261126ad';
import { store } from '../store.js?v=20261126ad';
import { navigate } from '../router.js?v=20261126ad';
import { el, fmt, emptyState } from '../ui.js?v=20261126ad';
import { haptic } from '../tg.js?v=20261126ad';
import { badgeEl } from '../badges.js?v=20261126ad';

const CATS = [
  ['coins', 'Richest'],
  ['characters', 'Collectors'],
];
const PAGE_SIZE = 50;

export async function render(container) {
  let cat = 'coins';
  let page = 1;
  let hasMore = false;
  let entries = [];
  let myRank = null;
  let loading = false;
  let seq = 0;

  const tabs = el('div', { class: 'pill-tabs lb-tabs' });
  const list = el('div', {});

  CATS.forEach(([v, label]) => {
    const b = el('button', {
      class: `pill-tab${v === cat ? ' active' : ''}`,
      type: 'button',
      text: label,
      onclick: (e) => {
        haptic();
        cat = v;
        tabs.querySelectorAll('.pill-tab').forEach((t) => t.classList.remove('active'));
        e.currentTarget.classList.add('active');
        load(true);
      },
    });
    tabs.append(b);
  });

  container.append(tabs);
  container.append(el('div', {},
    el('div', { class: 'skeleton', style: 'height:150px;border-radius:16px' }),
  ));
  container.append(list);

  function fmtScore(v) {
    if (cat === 'coins') return fmt(v);
    return `${fmt(v)} ${Number(v) === 1 ? 'character' : 'characters'}`;
  }

  /* Telegram PFP from the Mini App session (same source as Global Chat);
     initials fallback when the user has no photo on file. */
  function lbAvatar(e, cls) {
    const wrap = el('span', { class: cls, style: 'padding:0' });
    const fill = () => { wrap.textContent = (e.name || '?')[0].toUpperCase(); };
    if (e.photo_url) {
      const img = el('img', { src: e.photo_url, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy' });
      img.addEventListener('error', fill);
      wrap.append(img);
      img.complete && img.naturalWidth === 0 && fill();
    } else fill();
    return wrap;
  }

  function paint() {
    list.innerHTML = '';
    if (!entries.length) {
      list.append(emptyState('trophy', 'No data yet',
        'Be the first on this leaderboard!'));
      return;
    }

    /* podium */
    const podium = el('div', { class: 'podium' });
    const order = [1, 0, 2].filter((i) => entries[i]);
    const cls = { 0: 'first', 1: 'second', 2: 'third' };
    order.forEach((idx) => {
      const e = entries[idx];
      podium.append(
        el('div', {
          class: `pod ${cls[idx]}`,
          onclick: () => { haptic(); navigate(`/user/${e.user_id}`); },
        },
          lbAvatar(e, 'p-av'),
          el('div', { class: 'medal', text: `#${idx + 1}` }),
          el('div', { class: 'p-name' },
            el('span', { class: 'p-name-text', text: e.name }),
            badgeEl(e.badge, { size: 16 }),
          ),
          el('div', { class: 'p-score', text: fmtScore(e.score) }),
        ),
      );
    });
    list.append(podium);

    /* rows 4+ */
    const rows = el('div', {});
    entries.slice(3).forEach((e) => {
      rows.append(
        el('div', {
          class: `lb-row${e.user_id === store.me?.id ? ' me-row' : ''}`,
          onclick: () => { haptic(); navigate(`/user/${e.user_id}`); },
        },
          el('span', { class: 'lb-rank', text: '#' + e.rank }),
          lbAvatar(e, 'lb-av'),
          el('span', { class: 'lb-name' },
            el('span', { class: 'lb-name-text',
              text: e.name + (e.user_id === store.me?.id ? ' (you)' : '') }),
            badgeEl(e.badge, { size: 16 }),
          ),
          el('span', { class: 'lb-score', text: fmtScore(e.score) }),
        ),
      );
    });

    if (hasMore) {
      rows.append(el('button', {
        class: 'btn btn-ghost',
        type: 'button',
        style: 'width:100%;margin-top:10px',
        text: 'Load more',
        onclick: (e) => {
          haptic();
          e.currentTarget.textContent = 'Loading…';
          e.currentTarget.disabled = true;
          load(false);
        },
      }));
    }

    /* me not in the loaded rows? show my rank at bottom */
    const loadedMe = entries.some((e) => e.user_id === store.me?.id);
    if (myRank && !loadedMe && !hasMore) {
      rows.append(el('div', { class: 'lb-row me-row', style: 'justify-content:center;font-weight:800' },
        el('span', { text: `Your rank: #${myRank}` })));
    }
    list.append(rows);
  }

  async function load(reset = true) {
    if (loading && !reset) return;
    loading = true;
    const mine = ++seq;
    if (reset) {
      page = 1;
      list.innerHTML = '';
      list.append(el('div', { class: 'skeleton', style: 'height:150px;border-radius:16px' }));
    }
    try {
      const res = await api.get('/leaderboard', {
        category: cat, limit: PAGE_SIZE, page,
      });
      if (mine !== seq) return;
      entries = reset ? (res.entries || []) : entries.concat(res.entries || []);
      hasMore = !!res.has_more;
      myRank = res.my_rank;
      page += 1;
      container.querySelectorAll('.skeleton').forEach((s) => s.remove());
      paint();
    } catch (e) {
      if (mine !== seq) return;
      if (reset) {
        entries = [];
        hasMore = false;
        myRank = null;
      }
      list.innerHTML = '';
      list.append(emptyState('x', 'Failed to load leaderboard', e.message));
    } finally {
      if (mine === seq) loading = false;
    }
  }

  await load(true);
}
