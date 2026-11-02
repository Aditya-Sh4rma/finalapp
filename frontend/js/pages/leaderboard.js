import { api } from '../api.js?v=20261102b';
import { store } from '../store.js?v=20261102b';
import { navigate } from '../router.js?v=20261102b';
import { el, fmt, emptyState } from '../ui.js?v=20261102b';
import { haptic } from '../tg.js?v=20261102b';

const CATS = [
  ['coins', 'Richest'],
  ['characters', 'Collectors'],
];

export async function render(container) {
  let cat = 'coins';

  const tabs = el('div', { class: 'pill-tabs', style: 'flex-wrap:wrap;border-radius:20px' });
  const list = el('div', {});

  CATS.forEach(([v, label]) => {
    const b = el('button', {
      class: `pill-tab${v === cat ? ' active' : ''}`,
      style: 'flex:none;padding:9px 14px',
      text: label,
      onclick: (e) => {
        haptic();
        cat = v;
        tabs.querySelectorAll('.pill-tab').forEach((t) => t.classList.remove('active'));
        e.currentTarget.classList.add('active');
        load();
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
    return `${fmt(v)} chars`;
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

  async function load() {
    try {
      const res = await api.get('/leaderboard', { category: cat, limit: 50 });
      list.innerHTML = '';
      container.querySelectorAll('.skeleton').forEach((s) => s.remove());

      if (!res.entries.length) {
        list.append(emptyState('trophy', 'No data yet',
          'Be the first on this leaderboard!'));
        return;
      }

      /* podium */
      const podium = el('div', { class: 'podium' });
      const order = [1, 0, 2].filter((i) => res.entries[i]);
      const cls = { 0: 'first', 1: 'second', 2: 'third' };
      order.forEach((idx) => {
        const e = res.entries[idx];
        podium.append(
          el('div', {
            class: `pod ${cls[idx]}`,
            onclick: () => { haptic(); navigate(`/user/${e.user_id}`); },
          },
            lbAvatar(e, 'p-av'),
            el('div', { class: 'medal', text: ['#'+(idx+1)][0] }),
            el('div', { class: 'p-name', text: e.name }),
            el('div', { class: 'p-score', text: fmtScore(e.score) }),
          ),
        );
      });
      list.append(podium);

      /* rows 4+ */
      const rows = el('div', {});
      res.entries.slice(3).forEach((e) => {
        rows.append(
          el('div', {
            class: `lb-row${e.user_id === store.me?.id ? ' me-row' : ''}`,
            onclick: () => { haptic(); navigate(`/user/${e.user_id}`); },
          },
            el('span', { class: 'lb-rank', text: '#' + e.rank }),
            lbAvatar(e, 'lb-av'),
            el('span', { class: 'lb-name', text: e.name + (e.user_id === store.me?.id ? ' (you)' : '') }),
            el('span', { class: 'lb-score', text: fmtScore(e.score) }),
          ),
        );
      });

      /* me not in top? show my rank at bottom */
      if (res.my_rank && res.my_rank > 50) {
        rows.append(el('div', { class: 'lb-row me-row', style: 'justify-content:center;font-weight:800' },
          el('span', { text: `Your rank: #${res.my_rank}` })));
      }
      list.append(rows);
    } catch (e) {
      list.innerHTML = '';
      list.append(emptyState('x', 'Failed to load leaderboard', e.message));
    }
  }

  await load();
}
