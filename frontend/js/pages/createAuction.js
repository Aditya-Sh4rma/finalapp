import { api } from '../api.js';
import { store } from '../store.js';
import { navigate } from '../router.js';
import { el, icon, fmt, toast, confirmDialog, emptyState } from '../ui.js';
import { haptic } from '../tg.js';

export async function render(container, params, query) {
  const preselect = query.char ? parseInt(query.char, 10) : null;
  const DURATIONS = [3, 12, 24, 48, 72];

  container.append(el('div', { class: 'skeleton', style: 'height:44px;width:60%' }));

  /* Load available harem */
  let items;
  try {
    const res = await api.get('/harem', { sort: 'value', limit: 60 });
    items = res.items.filter((c) => c.available > 0);
  } catch (e) {
    container.innerHTML = '';
    container.append(emptyState('x', 'Failed to load harem', e.message));
    return;
  }

  container.innerHTML = '';

  if (!items.length) {
    container.append(
      el('button', { class: 'btn btn-ghost btn-sm mb-12', onclick: () => history.back() }, icon('back'), 'Back'),
      emptyState('gavel', 'Nothing available to auction',
        'All your copies are locked in auctions/trades, or your harem is empty.',
        el('button', { class: 'btn btn-primary mt-16', onclick: () => navigate('/spin'), text: 'Spin for characters' })),
    );
    return;
  }

  let selected = items.find((c) => c.id === preselect) || null;

  /* Character picker */
  const pickerLabel = el('div', { class: 'form-label', text: '1 · Choose character' });
  const picker = el('div', {
    class: 'hscroll',
    style: 'padding-bottom:6px',
  });

  function renderPicker() {
    picker.innerHTML = '';
    items.forEach((c) => {
      const card = el('div', {
        class: 'auc-mini',
        style: selected && selected.id === c.id
          ? `outline:2px solid ${c.rarity_color};outline-offset:-2px;border-color:${c.rarity_color}`
          : '',
      },
        (() => {
          const art = el('div', { class: 'art' });
          const img = el('img', { src: c.img_url, loading: 'lazy' });
          art.append(img);
          art.append(el('span', {
            class: 'count-chip',
            style: 'position:absolute;bottom:8px;right:8px;top:auto',
            text: `${c.available} avail`,
          }));
          return art;
        })(),
        el('div', { class: 'info' },
          el('div', { class: 'nm', text: c.name }),
          el('div', { class: 'meta muted', text: `ID #${c.id}` }),
        ),
      );
      card.addEventListener('click', () => {
        haptic();
        selected = c;
        renderPicker();
        renderSummary();
      });
      picker.append(card);
    });
  }
  renderPicker();

  /* Form */
  const startInput = el('input', { type: 'number', min: '1', placeholder: 'e.g. 1000', inputmode: 'numeric' });
  const buyInput = el('input', { type: 'number', min: '2', placeholder: 'Optional', inputmode: 'numeric' });

  let duration = DURATIONS.includes(24) ? 24 : DURATIONS[0];
  const durGrid = el('div', { class: 'duration-grid' });
  function renderDurations() {
    durGrid.innerHTML = '';
    DURATIONS.forEach((d) => {
      durGrid.append(el('button', {
        class: `dur-btn${d === duration ? ' active' : ''}`,
        text: d >= 24 ? `${d / 24}d` : `${d}h`,
        onclick: (e) => {
          haptic();
          duration = d;
          durGrid.querySelectorAll('.dur-btn').forEach((b) => b.classList.remove('active'));
          e.currentTarget.classList.add('active');
          renderSummary();
        },
      }));
    });
  }
  renderDurations();

  const summary = el('div', {});
  function renderSummary() {
    summary.innerHTML = '';
    const start = parseInt(startInput.value, 10);
    const bn = parseInt(buyInput.value, 10);
    summary.append(
      el('div', { class: 'review-box mt-16' },
        rvRow('Character', selected ? `${selected.name} (#${selected.id})` : '—'),
        rvRow('Starting bid', start > 0 ? `${fmt(start)} coins` : '—'),
        rvRow('Buy Now', bn > 0 ? `${fmt(bn)} coins` : 'No Buy Now'),
        rvRow('Duration', duration >= 24 ? `${duration / 24} day(s)` : `${duration} hours`),
        rvRow('', selected && selected.available > 1
          ? `${selected.available - 1} cop${selected.available - 1 > 1 ? 'ies' : 'y'} stay unlocked`
          : 'Your last copy will be locked'),
      ),
    );
  }

  [startInput, buyInput].forEach((inp) => inp.addEventListener('input', renderSummary));

  container.append(
    el('button', { class: 'btn btn-ghost btn-sm mb-12', onclick: () => history.back() }, icon('back'), 'Back'),
    el('div', { class: 'sheet-title', text: 'Create Auction' }),
    el('p', { class: 'sheet-sub', text: 'One unlocked copy will be reserved while the auction runs.' }),
    pickerLabel,
    picker,
    el('div', { class: 'form-label', text: '2 · Starting bid' }),
    (() => {
      const w = el('div', { class: 'input-affix' }, startInput);
      w.append(el('span', { class: 'affix', text: 'coins' }));
      return w;
    })(),
    el('div', { class: 'form-label', text: '3 · Buy Now price (optional)' }),
    (() => {
      const w = el('div', { class: 'input-affix' }, buyInput);
      w.append(el('span', { class: 'affix', text: 'coins' }));
      return w;
    })(),
    el('p', { class: 'form-hint', text: 'Buy Now lets someone skip bidding by paying this instantly.' }),
    el('div', { class: 'form-label', text: '4 · Duration' }),
    durGrid,
    summary,
    el('button', { class: 'btn btn-primary btn-block mt-16', onclick: submit }, icon('gavel'), 'List Auction'),
  );

  function rvRow(k, v) {
    return el('div', { class: 'rv-row' }, el('span', { class: 'muted', text: k }), el('b', { html: v }));
  }

  async function submit() {
    const start = parseInt(startInput.value, 10);
    const bnRaw = parseInt(buyInput.value, 10);
    const bn = isNaN(bnRaw) ? null : bnRaw;

    if (!selected) return toast('Pick a character first', 'error');
    if (!start || start < 1) return toast('Enter a valid starting bid', 'error');
    if (bn !== null && bn <= start) return toast('Buy Now must exceed starting bid', 'error');

    const ok = await confirmDialog({
      title: 'List this auction?',
      body: `<b>${selected.name}</b> · start <b>${fmt(start)}</b>${bn ? ` · Buy Now <b>${fmt(bn)}</b>` : ''} · ${duration}h.<br><br>One copy stays locked until the auction ends.`,
      confirmText: 'List Auction',
    });
    if (!ok) return;

    try {
      haptic('success');
      await api.post('/auctions', {
        character_id: selected.id,
        starting_bid: start,
        buy_now_price: bn,
        duration_hours: duration,
      });
      toast('Auction is live! 🎉', 'success');
      navigate('/auction?tab=mine');
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  renderSummary();
}
