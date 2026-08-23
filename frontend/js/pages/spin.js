import { api } from '../api.js';
import { store } from '../store.js';
import { navigate, onCleanup } from '../router.js';
import { el, icon, fmt, toast, rarityBadge, openSheet } from '../ui.js';
import { haptic } from '../tg.js';

let spinning = false;

export async function render(container) {
  container.append(el('div', { class: 'skeleton', style: 'height:168px;border-radius:22px' }));

  let info;
  try {
    info = await api.get('/spin/info');
  } catch (e) {
    container.innerHTML = '';
    container.append(el('p', { class: 'muted center mt-20', text: e.message }));
    return;
  }

  container.innerHTML = '';
  await store.refreshMe();

  /* Header: balance + cost */
  const balEl = el('span', { class: 'fw-800 gold', text: fmt(info.balance) });
  container.append(
    el('div', { class: 'row-between mb-12' },
      el('div', {},
        el('div', { class: 'muted fs-12 fw-700', text: 'YOUR BALANCE', style: 'letter-spacing:.6px' }),
        el('div', { class: 'row', style: 'gap:7px;margin-top:3px' },
          coinDot(), balEl,
        ),
      ),
      el('div', { style: 'text-align:right' },
        el('div', { class: 'muted fs-12 fw-700', text: 'COST PER SPIN' }),
        el('div', { class: 'row', style: 'gap:7px;margin-top:3px;justify-content:flex-end' },
          coinDot(), el('span', { class: 'fw-800', text: fmt(info.cost) }),
        ),
      ),
    ),
  );

  /* Reel */
  const reelWindow = el('div', { class: 'reel-window' },
    el('div', { class: 'reel-side top' }),
    el('div', { class: 'reel-center-line' }),
    el('div', { class: 'reel-side bot' }),
  );
  container.append(reelWindow);

  const statusEl = el('p', {
    class: 'center muted fs-13 mt-8',
    text: spinning ? '' : 'Press SPIN — the result is decided by the server.',
  });
  container.append(statusEl);

  /* Spin button */
  const spinBtn = el('button', {
    class: 'btn btn-primary btn-block btn-lg mt-12',
    style: 'padding:16px;font-size:17px;letter-spacing:1px',
    onclick: () => doSpin(),
  }, icon('zap'), `SPIN · ${fmt(info.cost)}`);
  container.append(spinBtn);

  if (!info.can_afford) {
    spinBtn.setAttribute('disabled', '');
    statusEl.textContent = "You don't have enough coins for a spin.";
  }

  /* Odds disclosure */
  const oddsBox = el('details', { class: 'card mt-20' },
    el('summary', { class: 'fw-800 fs-14', style: 'cursor:pointer;display:flex;align-items:center;gap:8px' },
      icon('list'), 'Spin Odds'),
    el('div', { class: 'mt-12' },
      info.odds.map((o) =>
        el('div', { class: 'odds-row' },
          el('span', {}, `${o.emoji} ${o.name}`),
          el('span', { class: 'muted' },
            o.chance_percent > 0
              ? `${o.chance_percent}% · ${o.count_in_game} in pool`
              : `0% · none in game`),
        )),
    ),
  );
  container.append(oddsBox);

  /* Reel logic */
  const track = el('div', { class: 'reel-track' });
  reelWindow.prepend(track);

  async function fillTrack() {
    const res = await api.get('/characters/latest', { limit: 24 });
    const pool = shuffle(res.items);
    // enough items to cover 2+ screens while scrolling
    const items = [];
    for (let i = 0; i < 40; i++) {
      items.push(pool[i % pool.length]);
    }
    track.innerHTML = '';
    items.forEach((c) => {
      const it = el('div', { class: 'reel-item' });
      const img = el('img', {
        src: c.img_url,
        loading: 'lazy',
        style: `--rc:${c.rarity_color}`,
      });
      img.addEventListener('error', () => {
        it.innerHTML = `<div style="height:128px;width:96px;border-radius:16px;border:2px solid ${c.rarity_color};display:grid;place-items:center;font-size:34px;font-weight:800;color:${c.rarity_color}">${(c.name||'?')[0]}</div>`;
      });
      it.append(img);
      track.append(it);
    });
    return items;
  }

  const ITEM_H = 168;
  let items = await fillTrack();
  track.style.transform = `translateY(-${ITEM_H * 4}px)`;

  async function doSpin() {
    if (spinning || !items.length) return;
    spinning = true;
    haptic('medium');
    spinBtn.setAttribute('disabled', '');
    statusEl.textContent = '';

    // Start the reel animation immediately.
    const startOffset = ITEM_H * 4;
    track.style.transition = 'none';
    track.style.transform = `translateY(0px)`;
    void track.offsetWidth;
    track.style.transition = 'transform 3.2s cubic-bezier(.15,.85,.25,1)';
    track.style.transform = `translateY(-${startOffset + ITEM_H * 18}px)`;

    let result;
    try {
      result = await api.post('/spin');
    } catch (e) {
      spinning = false;
      spinBtn.removeAttribute('disabled');
      toast(e.message, 'error');
      return;
    }

    // Wait for animation to finish, then land precisely on the winner.
    await sleep(3200);
    const winnerIdx = findWinnerIndex(result.character.id);
    track.style.transition = 'transform .5s ease-out';
    track.style.transform = `translateY(-${winnerIdx * ITEM_H + (ITEM_H - 140) / 2 - 14}px)`;

    await sleep(520);
    showResult(result);
    balEl.textContent = fmt(result.balance_after);
    store.refreshMe();

    spinning = false;
    spinBtn.removeAttribute('disabled');
    info.balance = result.balance_after;
    info.can_afford = result.balance_after >= info.cost;
    if (!info.can_afford) {
      spinBtn.setAttribute('disabled', '');
      statusEl.textContent = "You don't have enough coins for another spin.";
    }
  }

  function findWinnerIndex(charId) {
    for (let i = items.length - 1; i >= 20; i--) {
      if (items[i].id === charId) return i;
    }
    // Not in the filler list — swap the middle slot with the winner.
    items[25] = result_char();
    const it = track.children[25];
    if (it && it.querySelector('img')) {
      it.querySelector('img').src = result.character.img_url;
    }
    return 25;

    function result_char() {
      return result.character;
    }
  }

  onCleanup(() => { spinning = false; });

  function showResult(result) {
    const c = result.character;
    const content = el('div', { class: 'center' },
      el('div', { class: 'spin-result-pop' },
        c.is_new_character ? el('span', { class: 'new-badge', text: '✨ NEW CHARACTER ✨' }) : null,
        (() => {
          const img = el('img', {
            class: 'spin-result-img',
            src: c.img_url,
            style: `--rc:${c.rarity_color}`,
            alt: c.name,
          });
          return img;
        })(),
        el('h2', { text: c.name, style: 'font-size:21px' }),
        el('p', { class: 'muted fs-13 mt-8', text: `${c.anime} · ID #${c.id}` }),
        el('div', { class: 'mt-8', style: 'display:flex;justify-content:center' },
          rarityBadge(c.rarity_name, c.rarity_emoji, c.rarity_color),
        ),
        el('div', { class: 'row mt-16', style: 'gap:10px' },
          el('button', { class: 'btn btn-ghost grow', onclick: () => ov.close(), text: 'Stay here' }),
          el('button', { class: 'btn btn-primary grow', onclick: () => { ov.close(); navigate(`/char/${c.id}`); } },
            icon('crown'), 'View'),
        ),
      ),
    );
    const ov = openSheet(content, { closable: false });
    haptic(c.rarity >= 4 ? 'success' : 'light');
  }
}

function coinDot() {
  return el('span', {
    style: 'width:16px;height:16px;border-radius:50%;background:radial-gradient(circle at 32% 30%,#FFE7A8,#F5B93E 70%);box-shadow:inset 0 -1px 2px rgba(120,60,0,.35)',
  });
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
