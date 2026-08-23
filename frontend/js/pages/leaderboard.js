import { api } from '../api.js';
import { store } from '../store.js';
import { el, fmt, emptyState } from '../ui.js';
import { haptic } from '../tg.js';

const CATS = [
  ['coins', '💰 Richest'],
  ['characters', '👑 Collectors'],
  ['value', '💎 Net Value'],
  ['spins', '⚡ Spins'],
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
    if (cat === 'coins') return `${fmt(v)} 🪙`;
    if (cat === 'value') return `${fmt(v)} 🪙`;
    if (cat === 'characters') return `${fmt(v)} chars`;
    return `${fmt(v)} spins`;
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
          el('div', { class: `pod ${cls[idx]}` },
            el('div', { class: `p-av ${''}`, text: (e.name || '?')[0].toUpperCase() }),
            el('div', { class: 'medal', text: ['🥇', '🥈', '🥉'][idx] }),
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
          el('div', { class: `lb-row${e.user_id === store.me?.id ? ' me-row' : ''}` },
            el('span', { class: 'lb-rank', text: '#' + e.rank }),
            el('span', { class: 'lb-av', text: (e.name || '?')[0].toUpperCase() }),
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
