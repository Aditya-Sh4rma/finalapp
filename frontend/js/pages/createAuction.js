import { api } from '../api.js';
import { store } from '../store.js';
import { navigate } from '../router.js';
import { el, icon, fmt, toast, confirmDialog, emptyState,
         buildCharArt, coinDot } from '../ui.js';
import { haptic } from '../tg.js';

const DURATIONS = [
  { h: 3,  label: '3h' },
  { h: 12, label: '12h' },
  { h: 24, label: '1d' },
  { h: 48, label: '2d' },
  { h: 72, label: '3d' },
];

export async function render(container, params, query) {
  const preselect = query.char ? parseInt(query.char, 10) : null;

  container.append(
    el('div', { class: 'skeleton', style: 'height:44px;width:60%' }));

  let items;
  try {
    const res = await api.get('/harem', { sort: 'value', limit: 60 });
    items = res.items.filter((c) => c.available > 0);
  } catch (e) {
    container.innerHTML = '';
    container.append(emptyState('x', 'Failed to load Harem', e.message));
    return;
  }

  container.innerHTML = '';

  /* ---- back + header ---- */
  container.append(
    el('button', { class: 'btn btn-ghost btn-sm mb-12',
                   onclick: () => history.back() }, icon('back'), 'Back'),
    el('h2', { class: 'fs-20 fw-800', text: 'Create Auction' }),
    el('p', { class: 'muted fs-13 mt-8',
              text: 'One available copy will be reserved while the auction is active.' }),
  );

  if (!items.length) {
    container.append(emptyState('gavel',
      'No characters available',
      'All copies are locked or your Harem is empty.',
      el('button', { class: 'btn btn-primary mt-16', onclick: () => navigate('/spin'),
                     text: 'Spin for characters' })));
    return;
  }

  /* ---- state ---- */
  let selected = items.find((c) => c.id === preselect) || null;
  let duration = 24;

  /* ---- SECTION 1: choose character (selectable grid) ---- */
  container.append(el('div', { class: 'form-label mt-20', text: 'Character' }));
  const pickerGrid = el('div', { class: 'auc-grid' });

  /* Build the grid ONCE and keep element refs; selection only toggles
     classes in place. Rebuilding the whole grid on every tap re-loaded
     every thumbnail and replayed the card-in animation — the "blinking". */
  const cardEls = new Map();
  function paintSelection() {
    cardEls.forEach((elm, c) => {
      const sel = selected && selected.id === c.id;
      elm.classList.toggle('selected', sel);
      elm.style.borderColor = sel ? 'var(--accent)' : '';
      elm.style.boxShadow = sel ? '0 0 0 1px var(--accent)' : '';
    });
  }
  items.forEach((c) => {
    const art = buildCharArt(c);
    art.append(el('span', { class: 'count-chip',
      style: 'position:absolute;bottom:8px;right:8px;top:auto',
      text: `${c.available} avail` }));
    const card = el('div', { class: 'auc-card' }, art,
      el('div', { class: 'ac-body' },
        el('div', { class: 'ac-name', text: c.name }),
        el('div', { class: 'ac-sub', text: `${c.rarity_emoji} ${c.rarity_name}` }),
        el('div', { class: 'ac-sub', text: `ID #${c.id}` }),
      ),
    );
    card.addEventListener('click', () => {
      if (selected && selected.id === c.id) return;   // already selected — no-op
      haptic();
      selected = c;
      paintSelection();
      renderSummary();
    });
    cardEls.set(c, card);
    pickerGrid.append(card);
  });
  paintSelection();
  container.append(pickerGrid);

  /* ---- SECTION 2: starting bid ---- */
  container.append(el('div', { class: 'form-label mt-20', text: 'Starting Bid' }));
  const startInput = el('input', { type: 'number', min: '1',
    placeholder: 'Enter amount', inputmode: 'numeric' });
  const startWrap = el('div', { class: 'input-affix' }, startInput);
  startWrap.append(el('span', { class: 'affix' }, coinDot(11), 'coins'));
  container.append(startWrap);

  /* ---- SECTION 3: buy now price ---- */
  container.append(el('div', { class: 'form-label mt-16', text: 'Buy Now Price (optional)' }));
  const buyInput = el('input', { type: 'number', min: '2', placeholder: 'Enter amount',
                                 inputmode: 'numeric' });
  const buyWrap = el('div', { class: 'input-affix' }, buyInput);
  buyWrap.append(el('span', { class: 'affix' }, coinDot(11), 'coins'));
  container.append(buyWrap);

  /* ---- SECTION 4: duration ---- */
  container.append(el('div', { class: 'form-label mt-16', text: 'Duration' }));
  const durGrid = el('div', { class: 'duration-grid' });
  function renderDurations() {
    durGrid.innerHTML = '';
    DURATIONS.forEach((d) => {
      durGrid.append(el('button', {
        class: `dur-btn${d.h === duration ? ' active' : ''}`,
        text: d.label,
        onclick: (e) => {
          haptic(); duration = d.h;
          durGrid.querySelectorAll('.dur-btn').forEach(x => x.classList.remove('active'));
          e.currentTarget.classList.add('active');
          renderSummary();
        },
      }));
    });
  }
  renderDurations();

  /* ---- SECTION 5: summary ---- */
  const summary = el('div', {});
  function rvRow(k, v) {
    return el('div', { class: 'rv-row' }, el('span', { class: 'muted', text: k }), el('b', { html: v }));
  }
  function renderSummary() {
    summary.innerHTML = '';
    const start = parseInt(startInput.value, 10);
    const bnRaw = parseInt(buyInput.value, 10);
    const bn = isNaN(bnRaw) ? null : bnRaw;
    summary.append(el('div', { class: 'review-box mt-16' },
      rvRow('Character', selected ? `${selected.name} (#${selected.id})` : '—'),
      rvRow('Starting bid', start > 0 ? fmt(start) + ' coins' : 'Not set'),
      rvRow('Buy Now', bn ? fmt(bn) + ' coins' : 'Not set'),
      rvRow('Duration', duration >= 24 ? `${duration / 24} day(s)` : `${duration} hours`),
      rvRow('Reservation', selected && selected.available > 1
        ? `${selected.available - 1} cop${selected.available - 1 > 1 ? 'ies' : 'y'} stay unlocked`
        : 'Last copy will be locked'),
    ));
  }
  [startInput, buyInput].forEach((inp) => inp.addEventListener('input', renderSummary));

  /* ---- submit button ---- */
  const listBtn = el('button', { class: 'btn btn-primary btn-block mt-20',
                                 onclick: submit }, icon('gavel'), 'List Auction');
  container.append(listBtn);

  let busy = false;

  function validate() {
    const start = parseInt(startInput.value, 10);
    const bnRaw = parseInt(buyInput.value, 10);
    const bn = isNaN(bnRaw) ? null : bnRaw;
    if (!selected) return 'Pick a character first.';
    if (!start || start < 1) return 'Enter a valid starting bid.';
    if (bn !== null && bn <= start) return 'Buy Now must exceed starting bid.';
    return null;
  }

  async function submit() {
    if (busy) return;                        // double-tap / in-flight guard
    const err = validate();
    if (err) return toast(err, 'error');
    const start = parseInt(startInput.value, 10);
    const bnRaw = parseInt(buyInput.value, 10);
    const bn = isNaN(bnRaw) ? null : bnRaw;

    const okGo = await confirmDialog({
      title: 'List this auction?',
      body: `<b>${selected.name}</b> · Start <b>${fmt(start)}</b>` +
            (bn ? ` · Buy Now <b>${fmt(bn)}</b>` : '') +
            ` · ${duration >= 24 ? duration / 24 + 'd' : duration + 'h'}.`,
      confirmText: 'List Auction',
    });
    if (!okGo) return;                       // was: `ok` (ReferenceError) — the
                                             // reason listings never went through

    busy = true;
    listBtn.setAttribute('disabled', '');
    const prevLabel = listBtn.textContent;
    listBtn.textContent = 'Listing…';
    try {
      await api.post('/auctions', {
        character_id: selected.id,
        starting_bid: start,
        buy_now_price: bn,
        duration_hours: duration,
      });
      haptic('success');
      toast('Auction is live', 'success');
      navigate('/auction?tab=mine');
    } catch (e) {
      toast(e.message || 'Could not create the auction. Try again.', 'error');
      busy = false;
      listBtn.removeAttribute('disabled');
      listBtn.textContent = prevLabel;
    }
  }

  // initial selection prefill
  if (selected) renderSummary();

  container.append(summary, listBtn);
  renderSummary();
}
