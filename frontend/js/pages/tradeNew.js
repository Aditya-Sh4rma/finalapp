import { api } from '../api.js?v=20261102a';
import { store } from '../store.js?v=20261102a';
import { navigate, onCleanup } from '../router.js?v=20261102a';
import { el, icon, fmt, toast, emptyState, avatarEl, openSheet, artImg, buildCharArt } from '../ui.js?v=20261102a';
import { haptic } from '../tg.js?v=20261102a';
import { cleanUsername, handleText } from '../usernames.js?v=20261102a';

export async function render(container, params, query = {}) {
  let picked = null; // selected offered char entries [{character_id, quantity, character}]
  let wanted = null;
  let offeredCoins = 0;
  let wantedCoins = 0;
  let partner = null;

  container.append(
    el('button', { class: 'btn btn-ghost btn-sm mb-12', onclick: () => history.back() }, icon('back'), 'Back'),
    el('div', { class: 'sheet-title', text: 'New Trade' }),
    el('p', { class: 'sheet-sub', text: 'Offer character copies and/or coins. Your items are locked until the trade is resolved.' }),
  );

  /* Partner */
  let prefilled = false;
  const partnerBox = el('div', { class: 'card card-2 row', style: 'padding:13px' },
    el('span', { class: 'muted fs-13 grow fw-700', text: 'Who do you want to trade with?' }),
  );
  const searchWrap = el('div', { class: 'search-bar mt-12' },
    icon('search'),
    el('input', { placeholder: 'Search @username or name…' }),
  );
  const results = el('div', { class: 'col', style: 'gap:6px;margin-top:8px' });

  const input = searchWrap.querySelector('input');
  let deb;
  input.addEventListener('input', () => {
    clearTimeout(deb);
    deb = setTimeout(async () => {
      const q = input.value.trim();
      if (q.length < 2) { results.innerHTML = ''; return; }
      try {
        const res = await api.get('/users/search', { q });
        results.innerHTML = '';
        res.items.forEach((u) => {
          const row = el('div', {
            class: 'pick-slot',
            style: 'cursor:pointer',
            onclick: () => {
              haptic();
              partner = u;
              partnerBox.innerHTML = '';
              const uname = u.name || u.display_name || u.first_name
                || cleanUsername(u.username, u.id) || `Player ${u.id}`;
              const handle = handleText(u.username, u.id);
              partnerBox.append(
                avatarEl(uname, u.photo_url || null),
                el('div', { class: 'grow' },
                  el('b', { class: 'fs-14', text: uname }),
                  el('p', { class: 'muted fs-11', text: handle || `ID ${u.id}` }),
                ),
                el('button', {
                  class: 'rm',
                  onclick: (e) => {
                    e.stopPropagation();
                    partner = null;
                    input.value = '';
                    partnerBox.innerHTML = '';
                    partnerBox.append(el('span', { class: 'muted fs-13 grow fw-700', text: 'Who do you want to trade with?' }));
                    e.stopPropagation();
                  },
                }, icon('x')),
              );
              results.innerHTML = '';
            },
          },
            avatarEl(
              u.name || u.display_name || u.first_name
                || cleanUsername(u.username, u.id) || `Player ${u.id}`,
              u.photo_url || null,
              28,
            ),
            el('span', {}, [
              u.name || u.display_name || u.first_name
                || cleanUsername(u.username, u.id) || `Player ${u.id}`,
              handleText(u.username, u.id),
            ].filter(Boolean).join(' ')),
          );
          results.append(row);
        });
        if (!res.items.length && q.length >= 2) {
          results.innerHTML = '<p class="muted fs-12" style="padding:4px">No players found</p>';
        }
      } catch (e) {
        toast(e.message, 'error');
      }
    }, 300);
  });

  if (query.to && !prefilled) {
    prefilled = true;
    api.get('/users/search', { q: query.to }).then((res) => {
      const u = res.items[0];
      if (!u) return;
      partner = u;
      partnerBox.innerHTML = '';
      const uname = u.name || u.display_name || u.first_name
        || cleanUsername(u.username, u.id) || `Player ${u.id}`;
      const handle = handleText(u.username, u.id);
      partnerBox.append(
        avatarEl(uname, u.photo_url || null),
        el('div', { class: 'grow' },
          el('b', { class: 'fs-14', text: uname }),
          el('p', { class: 'muted fs-11', text: handle || `ID ${u.id}` }),
        ),
        el('span', { class: 'success-text fw-800 fs-12' }, icon('check')),
      );
    }).catch(() => {});
  }

  container.append(partnerBox, searchWrap, results);

  /* Offer composer */
  const offerSlot = el('div', { class: 'picked-items' });
  const wantSlot = el('div', { class: 'picked-items' });

  const offerCoinsInput = el('input', { type: 'number', min: '0', placeholder: '0', inputmode: 'numeric' });
  const wantCoinsInput = el('input', { type: 'number', min: '0', placeholder: '0', inputmode: 'numeric' });
  offerCoinsInput.addEventListener('input', () => { offeredCoins = parseInt(offerCoinsInput.value, 10) || 0; });
  wantCoinsInput.addEventListener('input', () => { wantedCoins = parseInt(wantCoinsInput.value, 10) || 0; });

  picked = [];
  wanted = [];

  const addOfferBtn = el('button', { class: 'btn btn-ghost btn-sm' }, icon('plus'), 'Add your character');
  addOfferBtn.addEventListener('click', () => pickCharacter((c) => {
    const entry = picked.find((p) => p.character_id === c.id);
    if (entry) {
      if (entry.quantity >= c.available) return toast(`Only ${c.available} available`, 'error');
      entry.quantity += 1;
    } else {
      picked.push({ character_id: c.id, quantity: 1, character: c });
    }
    renderSlots();
  }, picked));

  const addWantBtn = el('button', { class: 'btn btn-ghost btn-sm' }, icon('plus'), "Add their character");
  addWantBtn.addEventListener('click', () => pickCharacter((c) => {
    const entry = wanted.find((p) => p.character_id === c.id);
    if (entry) entry.quantity += 1;
    else wanted.push({ character_id: c.id, quantity: 1, character: c });
    renderSlots();
  }, wanted));

  function renderSlots() {
    offerSlot.innerHTML = '';
    wanted.forEach(() => {});
    picked.forEach((p, i) => {
      offerSlot.append(slotRow(p, () => { picked.splice(i, 1); renderSlots(); }));
    });
    if (!picked.length) offerSlot.append(el('span', { class: 'muted fs-12', text: 'Nothing yet — add characters or coins below.' }));

    wantSlot.innerHTML = '';
    wanted.forEach((p, i) => {
      wantSlot.append(slotRow(p, () => { wanted.splice(i, 1); renderSlots(); }));
    });
    if (!wanted.length) wantSlot.append(el('span', { class: 'muted fs-12', text: 'What do you want in return?' }));
  }

  function slotRow(p, onRemove) {
    const c = p.character;
    return el('div', { class: 'pick-slot' },
      c ? artImg(c) : null,
      el('span', { class: 'grow', html: `${c ? c.name : '#' + p.character_id} <b class="cyan-text">×${p.quantity}</b>` }),
      el('span', { class: 'muted fs-11', text: '#' + p.character_id }),
      el('span', { class: 'rm', onclick: onRemove }, icon('x')),
    );
  }

  container.append(
    el('div', { class: 'form-label', text: 'You give' }),
    offerSlot,
    addOfferBtn,
    (() => {
      const w = el('div', { class: 'input-affix mt-8', style: 'max-width:220px' }, offerCoinsInput);
      w.append(el('span', { class: 'affix', text: 'coins' }));
      return w;
    })(),

    el('div', { class: 'form-label mt-16', text: 'You want' }),
    wantSlot,
    addWantBtn,
    (() => {
      const w = el('div', { class: 'input-affix mt-8', style: 'max-width:220px' }, wantCoinsInput);
      w.append(el('span', { class: 'affix', text: 'coins' }));
      return w;
    })(),

    el('button', { class: 'btn btn-primary btn-block mt-20', onclick: submit }, icon('send'), 'Send Trade Offer'),
  );

  async function pickCharacter(onPick, excludeList) {
    // Load harem fresh
    try {
      const res = await api.get('/harem', { sort: 'value', limit: 60 });
      const avail = res.items.filter((c) => c.available > 0);
      const grid = el('div', { class: 'char-grid' });
      avail.forEach((c) => {
        const extraOwned = (excludeList || [])
          .filter((p) => p.character_id === c.id)
          .reduce((s, p) => s + p.quantity, 0);
        const art = buildCharArt(c);
        art.append(el('span', { class: 'count-chip', text: `x${Math.max(0, c.available - extraOwned)}` }));
        grid.append(el('div', { class: 'char-card', onclick: () => { ov.close(); onPick({ ...c, available: Math.max(0, c.available - extraOwned) }); } },
          art,
          el('div', { class: 'char-info' },
            el('div', { class: 'char-name', text: c.name }),
            el('div', { class: 'char-sub' },
              el('span', { text: `ID #${c.id}` }),
              el('span', { text: `${c.rarity_emoji} ${c.rarity_name}` }),
            ),
          ),
        ));
      });
      const content = el('div', {},
        el('div', { class: 'sheet-title', text: 'Pick a character' }),
        avail.length
          ? grid
          : el('p', { class: 'muted center', text: 'No unlocked copies available' }),
      );
      const ov = openSheet(content);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  renderSlots();

  async function submit() {
    if (!partner) return toast('Choose a trading partner first', 'error');
    if (!picked.length && offeredCoins <= 0) return toast('You must offer something', 'error');
    if (!wanted.length && wantedCoins <= 0) return toast('You must request something', 'error');

    try {
      haptic('success');
      await api.post('/trades', {
        partner_id: partner.id,
        offered: picked.map((p) => ({ character_id: p.character_id, quantity: p.quantity })),
        requested: wanted.map((p) => ({ character_id: p.character_id, quantity: p.quantity })),
        offered_coins: offeredCoins,
        requested_coins: wantedCoins,
      });
      toast('Trade offer sent', 'success');
      navigate('/trades');
    } catch (e) {
      toast(e.message, 'error');
    }
  }
}
