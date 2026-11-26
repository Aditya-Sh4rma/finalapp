import { api } from '../api.js?v=20261126ac';
import { navigate, onCleanup } from '../router.js?v=20261126ac';
import {
  el, icon, fmt, toast, confirmDialog, emptyState, openSheet,
  buildCharArt, artImg, rarityGem,
} from '../ui.js?v=20261126ac';
import { haptic } from '../tg.js?v=20261126ac';
import { openOptionSheet } from '../filterSheet.js?v=20261126ac';

const DURATIONS = [
  { h: 3, label: '3h' },
  { h: 12, label: '12h' },
  { h: 24, label: '1d' },
  { h: 48, label: '2d' },
  { h: 72, label: '3d' },
];

const RARITIES = [
  { v: null, label: 'All', color: '#9691AE' },
  { v: 1, label: 'Common', color: '#5B8DEF' },
  { v: 2, label: 'Rare', color: '#FF9E45' },
  { v: 3, label: 'Legendary', color: '#FFD166' },
  { v: 4, label: 'Mythic', color: '#5EE7F7' },
  { v: 5, label: 'Astral', color: '#B18CFF' },
  { v: 6, label: 'Seraphic', color: '#FF9ECF' },
];

const PICKER_SORTS = [
  ['value', 'Value'],
  ['recent', 'Recent'],
  ['count', 'Copies'],
  ['name', 'Name'],
];

function durationLabel(h) {
  return h >= 24 ? `${h / 24}d` : `${h}h`;
}

function endsLabel(h) {
  const d = new Date(Date.now() + h * 3600000);
  try {
    return d.toLocaleString([], {
      weekday: 'short', hour: '2-digit', minute: '2-digit',
    });
  } catch (_) {
    return d.toLocaleString();
  }
}

function updateTabbar(show) {
  const tb = document.getElementById('tabbar');
  if (tb) tb.style.display = show ? '' : 'none';
}

export async function render(container, params, query) {
  container.classList.add('ca-page');
  updateTabbar(false);
  onCleanup(() => updateTabbar(true));

  const preselect = query?.char ? parseInt(query.char, 10) : null;

  let selected = null;
  let preselectLoading = !!preselect;
  let duration = 24;
  let startTouched = false;
  let busy = false;
  let readyChars = null;
  let readyCopies = null;

  /* ---------- header ---------- */
  container.append(
    el('div', { class: 'ca-top' },
      el('button', {
        class: 'ca-back',
        type: 'button',
        'aria-label': 'Go back',
        onclick: () => history.back(),
      }, icon('back')),
      el('div', { class: 'ca-head-copy' },
        el('h2', { class: 'ca-title', text: 'Create Auction' }),
        el('p', { class: 'ca-sub', text: 'Choose a character, set the price and duration.' }),
      ),
    ),
  );

  /* ---------- step 1: character ---------- */
  const selectedSlot = el('div', { class: 'ca-selected-slot' });
  const chooseSub = el('span', { class: 'ca-choose-sub', text: 'Search your whole harem by name, anime or ID.' });

  function refreshReadyCopy() {
    if (readyChars === null) return;
    chooseSub.textContent = readyCopies
      ? `${fmt(readyChars)} characters · ${fmt(readyCopies)} unlocked copies`
      : `${fmt(readyChars)} characters ready to list`;
  }

  const step1 = el('section', { class: 'ca-card' },
    el('div', { class: 'ca-step-head' },
      el('div', {},
        el('h3', { class: 'ca-step-title', text: 'Choose character' }),
        el('p', { class: 'ca-step-sub', text: 'Search by name, anime or ID.' }),
      ),
    ),
    selectedSlot,
  );

  function renderSelected() {
    selectedSlot.innerHTML = '';

    if (preselectLoading) {
      selectedSlot.append(el('div', { class: 'ca-selected ca-selected-loading' },
        el('span', { class: 'ca-spinner' }),
        el('span', { class: 'ca-loading-text', text: 'Checking this character…' }),
      ));
      updateSubmitBar();
      return;
    }

    if (selected) {
      const art = buildCharArt(selected);
      art.classList.add('ca-sel-art');
      selectedSlot.append(
        el('div', { class: 'ca-selected' },
          art,
          el('div', { class: 'ca-sel-body' },
            el('div', { class: 'ca-sel-name', text: selected.name }),
            el('div', { class: 'ca-sel-sub', text: selected.anime || 'Unknown series' }),
            el('div', { class: 'ca-sel-meta' },
              el('span', {
                class: 'ca-rarity-pill',
                style: `--rc:${selected.rarity_color || '#9691AE'}`,
              },
                rarityGem(selected.rarity_color, 7),
                el('span', { text: selected.rarity_name || '' }),
              ),
              el('span', { class: 'ca-avail-pill',
                text: selected.available > 0
                  ? `${selected.available} available`
                  : 'No unlocked copies' }),
              el('span', { class: 'ca-id-pill', text: `ID #${selected.id}` }),
            ),
          ),
          el('button', {
            class: 'ca-change',
            type: 'button',
            onclick: openPicker,
          }, 'Change'),
        ),
      );
    } else {
      selectedSlot.append(
        el('button', {
          class: 'ca-choose',
          type: 'button',
          onclick: openPicker,
        },
          el('span', { class: 'ca-choose-ic' }, icon('search')),
          el('span', { class: 'ca-choose-body' },
            el('b', { text: 'Find a character' }),
            chooseSub,
          ),
          el('span', { class: 'ca-choose-arrow' }, icon('chevron')),
        ),
      );
    }
    updateSubmitBar();
  }

  /* ---------- step 2: price ---------- */
  const startInput = el('input', {
    type: 'number',
    min: '1',
    placeholder: 'Enter starting bid',
    inputmode: 'numeric',
    'aria-label': 'Starting bid',
  });
  const startWrap = el('div', { class: 'input-affix ca-input' }, startInput);
  startWrap.append(el('span', { class: 'affix', text: 'coins' }));

  const buyInput = el('input', {
    type: 'number',
    min: '2',
    placeholder: 'Optional buy now price',
    inputmode: 'numeric',
    'aria-label': 'Buy now price',
  });
  const buyWrap = el('div', { class: 'input-affix ca-input' }, buyInput);
  buyWrap.append(el('span', { class: 'affix', text: 'coins' }));

  const valueHint = el('div', { class: 'ca-value-hint' });

  const priceCard = el('section', { class: 'ca-card' },
    el('div', { class: 'ca-step-head' },
      el('div', {},
        el('h3', { class: 'ca-step-title', text: 'Set the price' }),
        el('p', { class: 'ca-step-sub', text: 'Set a starting bid and an optional Buy Now price.' }),
      ),
    ),
    el('div', { class: 'form-label', text: 'Starting bid' }),
    startWrap,
    valueHint,
    el('div', { class: 'form-label', text: 'Buy Now price (optional)' }),
    buyWrap,
    el('p', { class: 'form-hint', text: 'Must be higher than the starting bid. A buyer can end the auction instantly.' }),
  );

  /* ---------- step 3: duration ---------- */
  const durGrid = el('div', { class: 'ca-durations' });
  const durPreview = el('p', { class: 'ca-duration-preview' });

  const durationCard = el('section', { class: 'ca-card' },
    el('div', { class: 'ca-step-head' },
      el('div', {},
        el('h3', { class: 'ca-step-title', text: 'Duration' }),
        el('p', { class: 'ca-step-sub', text: 'Choose how long the listing stays live.' }),
      ),
    ),
    durGrid,
    durPreview,
  );

  function renderDurations() {
    durGrid.innerHTML = '';
    DURATIONS.forEach((d) => {
      durGrid.append(el('button', {
        class: 'ca-duration' + (d.h === duration ? ' active' : ''),
        type: 'button',
        text: d.label,
        onclick: () => {
          haptic('light');
          duration = d.h;
          renderDurations();
          renderSummary();
        },
      }));
    });
    durPreview.textContent = `Ends ${endsLabel(duration)}`;
  }

  /* ---------- review ---------- */
  const summary = el('div', { class: 'ca-summary-body' });
  const reviewCard = el('section', { class: 'ca-card ca-review' },
    el('div', { class: 'ca-step-head' },
      el('div', {},
        el('h3', { class: 'ca-step-title', text: 'Review' }),
        el('p', { class: 'ca-step-sub', text: 'Confirm the details before listing.' }),
      ),
    ),
    summary,
  );

  function rvRow(k, v) {
    return el('div', { class: 'ca-rv-row' },
      el('span', { class: 'ca-rv-k', text: k }),
      el('b', { class: 'ca-rv-v', text: v }),
    );
  }

  function renderSummary() {
    const start = parseInt(startInput.value, 10);
    const bnRaw = parseInt(buyInput.value, 10);
    const bn = isNaN(bnRaw) ? null : bnRaw;

    summary.innerHTML = '';
    summary.append(
      rvRow('Character', selected ? `${selected.name}` : 'Not selected'),
      rvRow('Starting bid', start > 0 ? `${fmt(start)} coins` : 'Not set'),
      rvRow('Buy Now', bn ? `${fmt(bn)} coins` : 'Not set'),
      rvRow('Duration', duration >= 24 ? `${duration / 24} day(s)` : `${duration} hours`),
      rvRow('Ends', endsLabel(duration)),
      el('div', { class: 'ca-reserve-note' },
        icon('lock'),
        el('span', {
          text: selected && selected.available > 1
            ? `1 copy is reserved while live · ${selected.available - 1} stay unlocked`
            : 'One copy is reserved while the auction is live.',
        }),
      ),
    );

    valueHint.innerHTML = '';
    if (selected) {
      const suggested = Math.max(1, selected.value || 1);
      valueHint.append(
        el('span', { text: `Character value: ${fmt(suggested)} coins` }),
        el('button', {
          class: 'ca-use-value',
          type: 'button',
          onclick: () => {
            startInput.value = String(suggested);
            startTouched = true;
            renderSummary();
            updateSubmitBar();
          },
          text: 'Use value',
        }),
      );
    }

    updateSubmitBar();
  }

  /* ---------- sticky submit bar ---------- */
  const barName = el('div', { class: 'ca-bar-name', text: 'No character selected' });
  const barMeta = el('div', { class: 'ca-bar-meta', text: 'Choose a character to continue' });
  const listLabel = el('span', { text: 'List Auction' });
  const listBtn = el('button', {
    class: 'btn btn-primary ca-submit-btn',
    type: 'button',
    onclick: submit,
  }, icon('gavel'), listLabel);

  const submitBar = el('div', { class: 'ca-submitbar' },
    el('div', { class: 'ca-bar-info' }, barName, barMeta),
    listBtn,
  );

  function updateSubmitBar() {
    if (!selected) {
      barName.textContent = 'No character selected';
      barMeta.textContent = 'Choose a character to continue';
      listBtn.disabled = true;
      return;
    }
    const start = parseInt(startInput.value, 10);
    barName.textContent = selected.name;
    barMeta.textContent =
      (start > 0 ? `Start ${fmt(start)}` : 'Set a starting bid') +
      ` · ${durationLabel(duration)}`;
    listBtn.disabled = false;
  }

  /* ---------- initial data ---------- */
  async function loadReady() {
    try {
      const res = await api.get('/harem', {
        availability: 'available', sort: 'value', limit: 1,
      });
      readyChars = res.total ?? 0;
      readyCopies = res.stats?.available ?? null;
      refreshReadyCopy();
    } catch (_) {}
  }

  async function loadPreselect() {
    if (!preselect) return;
    try {
      const res = await api.get('/harem', {
        q: String(preselect), availability: 'available', sort: 'value', limit: 20,
      });
      const found = (res.items || []).find((c) => c.id === preselect);
      if (found) {
        setSelected(found, { silent: true });
      } else {
        toast('That character is not available to auction', 'error');
      }
    } catch (e) {
      toast(e.message || 'Could not load that character', 'error');
    } finally {
      preselectLoading = false;
      renderSelected();
    }
  }

  /* ---------- picker sheet ---------- */
  function openPicker() {
    haptic('light');
    let pq = '';
    let prarity = null;
    let psort = 'value';
    let ppage = 1;
    let ploading = false;
    let pdone = false;
    let pseq = 0;
    let pcache = [];
    let closed = false;
    let io = null;

    const list = el('div', { class: 'ca-picker-list' });
    const countEl = el('span', { class: 'ca-picker-count', text: 'Searching…' });
    const headCount = el('span', { class: 'ca-picker-ready', text: '' });

    const pInput = el('input', {
      type: 'text',
      placeholder: 'Name, anime or ID…',
      enterkeyhint: 'search',
      'aria-label': 'Search ready characters',
    });
    const pClear = el('button', {
      class: 'ca-clear',
      type: 'button',
      'aria-label': 'Clear search',
      hidden: true,
      onclick: () => {
        pInput.value = '';
        pClear.hidden = true;
        if (pq) { pq = ''; reload(); }
        pInput.focus();
      },
    }, icon('x'));

    const pSortLabel = el('span', {
      text: (PICKER_SORTS.find(([v]) => v === psort) || [null, 'Value'])[1],
    });
    const pSort = el('button', {
      class: 'au-sort-btn ca-pick-sort',
      type: 'button',
      'aria-label': 'Sort characters',
      onclick: () => {
        openOptionSheet({
          title: 'Sort characters',
          value: psort,
          options: PICKER_SORTS.map(([v, l]) => ({ value: v, label: l })),
          onSelect: (v) => {
            if (v === psort) return;
            haptic('light');
            psort = v;
            pSortLabel.textContent = (PICKER_SORTS.find(([key]) => key === v) || [null, 'Value'])[1];
            reload();
          },
        });
      },
    }, pSortLabel, icon('chevron', '', 1.8));

    const pRarities = el('div', { class: 'chips-row ca-pick-rarities' },
      RARITIES.map((r) => el('button', {
        class: 'chip ca-pick-rarity' + (prarity === r.v ? ' active' : ''),
        type: 'button',
        'data-rarity': String(r.v),
        text: r.label,
        onclick: () => setPickerRarity(r.v),
      })),
    );

    const sentinel = el('div', { class: 'ca-pick-sentinel' },
      el('span', { class: 'ca-spinner' }),
      el('span', { class: 'ca-pick-sentinel-text', text: 'Scroll for more' }),
    );
    sentinel.hidden = true;
    list.append(sentinel);

    const content = el('div', { class: 'ca-picker' },
      el('div', { class: 'ca-picker-head' },
        el('div', { class: 'ca-picker-title-wrap' },
          el('div', { class: 'ca-picker-title', text: 'Choose a character' }),
          headCount,
        ),
        el('button', {
          class: 'ca-picker-close',
          type: 'button',
          'aria-label': 'Close picker',
          onclick: () => ov.close(),
        }, icon('x')),
      ),
      el('div', { class: 'ca-picker-tools' },
        el('div', { class: 'search-bar ca-picker-search' },
          icon('search'), pInput, pClear),
        el('div', { class: 'ca-picker-meta' }, countEl, pSort),
        pRarities,
      ),
      list,
    );

    const ov = openSheet(content, {
      sheetClass: 'ca-picker-sheet',
      onClose: () => {
        closed = true;
        if (io) io.disconnect();
      },
    });

    function pickerSkeleton() {
      list.innerHTML = '';
      for (let i = 0; i < 6; i++) {
        list.append(el('div', { class: 'ca-pick-row ca-pick-skel' },
          el('div', { class: 'skeleton ca-pick-skel-art' }),
          el('div', { class: 'ca-pick-body' },
            el('div', { class: 'skeleton ca-pick-skel-line', style: 'width:62%' }),
            el('div', { class: 'skeleton ca-pick-skel-line', style: 'width:44%' }),
          ),
        ));
      }
      list.append(sentinel);
    }

    function pickerRow(c) {
      const isSel = selected && selected.id === c.id;
      const art = el('div', {
        class: 'ca-pick-art rarity-ring',
        style: `--rc:${c.rarity_color || '#9691AE'}`,
      });
      art.append(artImg(c, 'ca-pick-img'));

      return el('button', {
        class: 'ca-pick-row' + (isSel ? ' selected' : ''),
        type: 'button',
        onclick: () => {
          haptic();
          setSelected(c);
          ov.close();
          setTimeout(() => {
            priceCard.scrollIntoView({ block: 'start', behavior: 'smooth' });
          }, 190);
        },
      },
        art,
        el('div', { class: 'ca-pick-body' },
          el('div', { class: 'ca-pick-top' },
            el('span', { class: 'ca-pick-name', text: c.name }),
            el('span', {
              class: 'ca-pick-avail' + (c.available <= 0 ? ' none' : ''),
              text: c.available > 0 ? `${c.available} ready` : 'Locked',
            }),
          ),
          el('div', { class: 'ca-pick-sub', text: c.anime || 'Unknown series' }),
          el('div', { class: 'ca-pick-meta' },
            el('span', {
              class: 'ca-rarity-pill',
              style: `--rc:${c.rarity_color || '#9691AE'}`,
            },
              rarityGem(c.rarity_color, 7),
              el('span', { text: c.rarity_name || '' }),
            ),
            el('span', { text: `${c.owned} owned` }),
            el('span', { text: `ID #${c.id}` }),
          ),
        ),
        el('span', { class: 'ca-pick-check' }, icon(isSel ? 'check' : 'plus')),
      );
    }

    function pickerEmpty() {
      list.innerHTML = '';
      list.append(emptyState(
        'search',
        pq || prarity ? 'No matching characters' : 'No ready characters',
        pq || prarity
          ? 'Try another name, anime, ID or rarity.'
          : 'Every copy is locked or your harem is empty.',
      ));
      list.append(sentinel);
    }

    function updatePickerCount(n) {
      countEl.textContent = `${fmt(n)} character${n === 1 ? '' : 's'}`;
      headCount.textContent = n ? `${fmt(n)} ready to list` : '';
    }

    function updatePickerSentinel() {
      if (pdone || !pcache.length) {
        sentinel.hidden = true;
        return;
      }
      sentinel.hidden = false;
      sentinel.classList.toggle('loading', ploading);
      sentinel.querySelector('.ca-pick-sentinel-text').textContent =
        ploading ? 'Loading more…' : 'Scroll for more';
    }

    async function load(reset = false) {
      if (!reset && (ploading || pdone)) return;
      const seq = ++pseq;
      const nextPage = reset ? 1 : ppage;

      if (reset) {
        ppage = 1;
        pdone = false;
        pcache = [];
        pickerSkeleton();
        countEl.textContent = 'Searching…';
        sentinel.hidden = true;
      }
      ploading = true;

      try {
        const opts = {
          availability: 'available',
          page: nextPage,
          limit: 30,
          sort: psort,
        };
        if (pq) opts.q = pq;
        if (prarity) opts.rarity = prarity;

        const res = await api.get('/harem', opts);
        if (closed || seq !== pseq) return;

        const items = res.items || [];
        const n = res.total ?? 0;

        if (reset) {
          pcache = items;
          if (!items.length) {
            pickerEmpty();
          } else {
            list.innerHTML = '';
            items.forEach((c) => list.append(pickerRow(c)));
            list.append(sentinel);
          }
        } else {
          pcache.push(...items);
          items.forEach((c) => list.insertBefore(pickerRow(c), sentinel));
        }

        updatePickerCount(n);
        readyChars = n;
        if (res.stats?.available != null) readyCopies = res.stats.available;
        refreshReadyCopy();
        ppage = nextPage + 1;
        pdone = res.has_more !== undefined ? !res.has_more : items.length < 30;
      } catch (e) {
        if (closed || seq !== pseq) return;
        if (reset) {
          pcache = [];
          pickerEmpty();
          updatePickerCount(0);
        }
        pdone = true;
        toast(e.message || 'Failed to load characters', 'error');
      } finally {
        if (!closed && seq === pseq) {
          ploading = false;
          updatePickerSentinel();
        }
      }
    }

    function reload() {
      load(true);
    }

    function setPickerRarity(v) {
      if (prarity === v) return;
      haptic('light');
      prarity = v;
      pRarities.querySelectorAll('.ca-pick-rarity').forEach((b) => {
        b.classList.toggle('active', b.dataset.rarity === String(v));
      });
      reload();
    }

    let pdeb = null;
    pInput.addEventListener('input', () => {
      pClear.hidden = !pInput.value;
      clearTimeout(pdeb);
      pdeb = setTimeout(() => {
        const next = pInput.value.trim();
        if (next === pq) return;
        pq = next;
        reload();
      }, 260);
    });
    pInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); pInput.blur(); }
    });
    io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) load(false);
    }, { root: list, rootMargin: '380px' });
    io.observe(sentinel);

    load(true);
    setTimeout(() => {
      try { pInput.focus({ preventScroll: true }); } catch (_) {}
    }, 280);
  }

  /* ---------- state updates ---------- */
  function setSelected(c, { silent = false } = {}) {
    selected = c;
    if (!startTouched || !startInput.value) {
      startInput.value = String(Math.max(1, c.value || 1));
    }
    renderSelected();
    renderSummary();
    if (!silent) haptic('success');
  }

  async function submit() {
    if (busy) return;
    const err = validate();
    if (err) return toast(err, 'error');

    const start = parseInt(startInput.value, 10);
    const bnRaw = parseInt(buyInput.value, 10);
    const bn = isNaN(bnRaw) ? null : bnRaw;

    const go = await confirmDialog({
      title: 'List this auction?',
      body: `<b>${selected.name}</b> · Start <b>${fmt(start)}</b>` +
        (bn ? ` · Buy Now <b>${fmt(bn)}</b>` : '') +
        ` · ${durationLabel(duration)}.`,
      confirmText: 'List Auction',
    });
    if (!go) return;

    busy = true;
    listBtn.disabled = true;
    const prev = listLabel.textContent;
    listLabel.textContent = 'Listing…';
    try {
      await api.post('/auctions', {
        character_id: selected.id,
        starting_bid: start,
        buy_now_price: bn,
        duration_hours: duration,
      });
      haptic('success');
      toast('Auction is live', 'success');
      navigate('/market?tab=auction&sub=mine');
    } catch (e) {
      toast(e.message || 'Could not create the auction. Try again.', 'error');
      busy = false;
      listBtn.disabled = false;
      listLabel.textContent = prev;
    }
  }

  function validate() {
    const start = parseInt(startInput.value, 10);
    const bnRaw = parseInt(buyInput.value, 10);
    const bn = isNaN(bnRaw) ? null : bnRaw;
    if (!selected) return 'Pick a character first.';
    if (selected.available <= 0) return 'That character has no unlocked copies.';
    if (!start || start < 1) return 'Enter a valid starting bid.';
    if (bn !== null && bn <= start) return 'Buy Now must exceed the starting bid.';
    return null;
  }

  /* ---------- events / mount ---------- */
  startInput.addEventListener('input', () => {
    startTouched = true;
    renderSummary();
    updateSubmitBar();
  });
  buyInput.addEventListener('input', () => {
    renderSummary();
    updateSubmitBar();
  });

  renderDurations();
  renderSelected();
  renderSummary();
  container.append(step1, priceCard, durationCard, reviewCard, submitBar);

  loadReady();
  loadPreselect();
}
