import { api } from '../api.js';
import { navigate, onCleanup } from '../router.js';
import { el, icon, charCard, skeletonGrid, emptyState } from '../ui.js';
import { haptic } from '../tg.js';

const RARITIES = [
  { v: null, label: 'All', color: '#9691AE' },
  { v: 1, label: '🔵 Common' },
  { v: 2, label: '🟠 Rare' },
  { v: 3, label: '🟡 Legendary' },
  { v: 4, label: '💠 Mythic' },
  { v: 5, label: '🌌 Astral' },
  { v: 6, label: '🪽 Seraphic' },
];
const SORTS = [
  ['recent', 'Recent'],
  ['count', 'Copies'],
  ['value', 'Value'],
  ['rarity', 'Rarity'],
  ['name', 'Name'],
];

export async function render(container) {
  let rarity = null;
  let sort = 'recent';
  let q = '';
  let page = 1;
  const limit = 24;
  let loading = false;
  let done = false;

  /* Search + filters */
  const searchBar = el('div', { class: 'search-bar' },
    icon('search'),
    el('input', {
      type: 'text',
      placeholder: 'Search your harem…',
      value: '',
    }),
  );
  const input = searchBar.querySelector('input');

  const chipsRow = el('div', { class: 'chips-row' });
  RARITIES.forEach((r) => chipsRow.append(
    el('button', {
      class: `chip${r.v === null ? ' active' : ''}`,
      text: r.label,
      onclick: (e) => {
        haptic();
        rarity = r.v;
        chipsRow.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
        e.currentTarget.classList.add('active');
        reload();
      },
    }),
  ));

  const headRow = el('div', { class: 'row-between mb-12' },
    el('span', { class: 'result-count', id: 'harem-count', text: '' }),
    (() => {
      const sel = el('select', { class: 'sort-select' },
        SORTS.map(([v, l]) => el('option', { value: v, text: `Sort: ${l}` })),
      );
      sel.addEventListener('change', () => { sort = sel.value; reload(); });
      return sel;
    })(),
  );

  container.append(searchBar, chipsRow, headRow);

  const grid = el('div', { class: 'char-grid' });
  grid.append(...skeletonGrid(6).children);
  container.append(grid);

  const sentinel = el('div', {});
  container.append(sentinel);

  async function load(reset = false) {
    if (loading || (!reset && done)) return;
    loading = true;
    try {
      const res = await api.get('/harem', {
        q: q || undefined,
        rarity,
        sort,
        page,
        limit,
      });
      if (reset) grid.innerHTML = '';
      const countEl = document.getElementById('harem-count');
      if (countEl) countEl.textContent = `${res.total} character${res.total === 1 ? '' : 's'}`;

      if (!res.items.length && page === 1) {
        grid.innerHTML = '';
        grid.style.display = 'block';
        grid.append(emptyState('crown',
          q ? 'No matches found' : 'Your harem is empty',
          q ? 'Try a different search or filter.' : 'Catch characters in the bot or spin to win them!',
          !q ? el('button', { class: 'btn btn-primary mt-16', onclick: () => navigate('/spin'), text: 'Spin Now' }) : null,
        ));
        done = true;
        return;
      }

      res.items.forEach((c) => {
        grid.style.display = '';
        grid.append(charCard(c, {
          count: c.owned,
          onClick: () => navigate(`/char/${c.id}`),
        }));
      });

      if (res.items.length < limit) done = true;
      else page += 1;
    } catch (e) {
      toastError(e);
    } finally {
      loading = false;
    }
  }

  function toastError(e) {
    import('../ui.js').then(({ toast }) => toast(e.message || 'Failed to load', 'error'));
  }

  function reload() {
    page = 1;
    done = false;
    load(true);
  }

  let deb;
  input.addEventListener('input', () => {
    clearTimeout(deb);
    deb = setTimeout(() => { q = input.value.trim(); reload(); }, 350);
  });

  const io = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) load();
  }, { rootMargin: '400px' });
  io.observe(sentinel);
  onCleanup(() => io.disconnect());

  await load(true);
}
