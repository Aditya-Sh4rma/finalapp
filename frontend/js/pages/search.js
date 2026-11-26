import { api } from '../api.js?v=20261126af';
import { navigate, onCleanup } from '../router.js?v=20261126af';
import { el, icon, charCard, skeletonGrid, emptyState, rarityGem } from '../ui.js?v=20261126af';

const RARITIES = [
  { v: null, label: 'All' },
  { v: 1, label: 'Common', color: '#5B8DEF' },
  { v: 2, label: 'Rare', color: '#FF9E45' },
  { v: 3, label: 'Legendary', color: '#FFD166' },
  { v: 4, label: 'Mythic', color: '#5EE7F7' },
  { v: 5, label: 'Astral', color: '#B18CFF' },
  { v: 6, label: 'Seraphic', color: '#FF9ECF' },
];

export async function render(container) {
  let q = '';
  let rarity = null;
  let page = 1;
  const limit = 24;
  let loading = false;
  let done = false;
  let searched = false;

  const searchBar = el('div', { class: 'search-bar' },
    icon('search'),
    el('input', {
      type: 'text',
      placeholder: 'Search by name, anime or exact ID…',
      autofocus: false,
    }),
  );
  const input = searchBar.querySelector('input');

  const chipsRow = el('div', { class: 'chips-row' });
  RARITIES.forEach((r) => chipsRow.append(
    el('button', {
      class: `chip${r.v === null ? ' active' : ''}`,
      type: 'button',
      onclick: (e) => {
        rarity = r.v;
        chipsRow.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
        e.currentTarget.classList.add('active');
        reload();
      },
    },
      r.color ? rarityGem(r.color, 9) : null,
      el('span', { text: r.label }),
    ),
  ));

  container.append(searchBar, chipsRow);

  const grid = el('div', { class: 'char-grid', style: searched ? '' : 'display:none' });
  container.append(grid);
  const sentinel = el('div', {});
  container.append(sentinel);

  async function load(reset = false) {
    if (loading || (!reset && done)) return;
    loading = true;
    try {
      if (reset && !q && !rarity) {
        // default view: latest additions
        const res = await api.get('/characters/latest', { limit: 24 });
        grid.style.display = '';
        grid.innerHTML = '';
        grid.append(el('div', { class: 'result-count', text: 'Recently added characters', style: 'grid-column:1/-1;margin-bottom:4px' }));
        res.items.forEach((c) => grid.append(charCard(c, { onClick: () => navigate(`/char/${c.id}`) })));
        done = true;
        return;
      }
      const res = await api.get('/characters', { q: q || undefined, rarity, page, limit });
      if (reset) { grid.innerHTML = ''; }
      grid.style.display = '';

      if (!res.items.length && page === 1) {
        grid.append(emptyState('search', 'No characters found',
          `Nothing matches "${q}". Try an exact ID like #42.`));
        done = true;
        return;
      }
      res.items.forEach((c) => grid.append(charCard(c, {
        onClick: () => navigate(`/char/${c.id}`),
      })));
      if (res.items.length < limit) done = true;
      else page += 1;
    } catch (e) {
      grid.innerHTML = '';
      grid.append(emptyState('x', 'Search failed', e.message));
    } finally {
      loading = false;
    }
  }

  function reload() {
    page = 1; done = false; searched = true;
    load(true);
  }

  let deb;
  input.addEventListener('input', () => {
    clearTimeout(deb);
    deb = setTimeout(() => { q = input.value.trim(); reload(); }, 350);
  });

  const io = new IntersectionObserver((en) => { if (en[0].isIntersecting) load(); },
    { rootMargin: '400px' });
  io.observe(sentinel);
  onCleanup(() => io.disconnect());

  await load(true);
}
