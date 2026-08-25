import { api } from '../js/api.js';
import { store } from '../js/store.js';
import { el, fmt, icon, toast } from '../js/ui.js';
import { navigate } from '../js/router.js';
import { haptic } from '../js/tg.js';

let busy = false;

export async function render(container) {
  container.append(el('div', { class: 'skeleton', style: 'height:300px;border-radius:24px' }));
  let cfg;
  try {
    cfg = await api.get('/uno/config');
  } catch (e) {
    container.innerHTML = '';
    container.append(el('p', { class: 'muted center mt-20', text: e.message }));
    return;
  }
  await store.refreshMe();
  container.innerHTML = '';
  busy = false;

  const costEl = el('span', {}, `${fmt(cfg.room_cost)} COINS`);

  container.append(
    el('div', { class: 'uo-head' },
      el('button', { class: 'spk-back', 'aria-label': 'Back', onclick: () => navigate('/spin') }, icon('back')),
      el('div', { class: 'uo-head-title' },
        el('span', { class: 'spk-kicker', text: 'GAME ARCADE' }),
        el('span', { class: 'spk-name', text: 'UNO' })),
    ),
    hero(),
    options(),
    el('p', { class: 'muted fs-12 mt-16', style: 'text-align:center;line-height:1.5' },
      'Real-time UNO with friends. Create a room, share the code,', el('br'),
      'and play — or practice against the bot for free.'),
  );

  function hero() {
    return el('div', { class: 'uo-hero' },
      el('div', { class: 'uo-hero-logo', text: 'UNO' }),
      el('h1', { text: 'UNO ARENA' }),
      el('p', { text: '2–4 PLAYERS • REAL-TIME • ROOM CHAT' }),
    );
  }

  function options() {
    // bespoke vector icons (no emoji anywhere in UNO UI)
    const icCards = el('span', { class: 'uo-svgic' });
    icCards.innerHTML = '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="5.5" width="11" height="15" rx="2.4" fill="#EF3B42"/><rect x="8.6" y="3.6" width="11" height="15" rx="2.4" fill="#F7BC2E" stroke="#17111F" stroke-width="1.1"/><ellipse cx="14.1" cy="11.1" rx="4.6" ry="2.9" transform="rotate(-18 14.1 11.1)" fill="#fff"/></svg>';
    const icKey = el('span', { class: 'uo-svgic' });
    icKey.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="#FFDF9E" stroke-width="2" stroke-linecap="round"><circle cx="8.5" cy="12" r="4.2"/><path d="M12.7 12H21"/><path d="M17.5 12v3.4"/><path d="M20 12v2.6"/></svg>';
    const icBot = el('span', { class: 'uo-svgic' });
    icBot.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="#7DF2B0" stroke-width="1.9" stroke-linecap="round"><rect x="5" y="8" width="14" height="10" rx="3"/><path d="M12 8V4.6"/><circle cx="12" cy="3.6" r="1.1" fill="#7DF2B0" stroke="none"/><circle cx="9.4" cy="12.6" r="1.25" fill="#7DF2B0" stroke="none"/><circle cx="14.6" cy="12.6" r="1.25" fill="#7DF2B0" stroke="none"/><path d="M9.5 15.6h5"/></svg>';

    const createBtn = el('button', { class: 'uo-opt', onclick: () => doCreate() },
      el('div', { class: 'uo-opt-ic' }, icCards),
      el('div', { class: 'uo-opt-body' },
        el('div', { class: 'uo-opt-name', text: 'Create Room' }),
        el('div', { class: 'uo-opt-sub', text: 'Host a multiplayer table and share the code' })),
      el('div', { class: 'uo-opt-cost' }, costEl.cloneNode(true)),
    );
    const joinBtn = el('button', { class: 'uo-opt', onclick: () => doJoin() },
      el('div', { class: 'uo-opt-ic' }, icKey.cloneNode(true)),
      el('div', { class: 'uo-opt-body' },
        el('div', { class: 'uo-opt-name', text: 'Join Room' }),
        el('div', { class: 'uo-opt-sub', text: 'Enter a 4-character room code' })),
      el('div', { class: 'uo-opt-cost', style: 'font-size:20px;color:var(--muted)', text: '›' }),
    );
    const botBtn = el('button', { class: 'uo-opt', onclick: () => doBot(botBtn) },
      el('div', { class: 'uo-opt-ic' }, icBot.cloneNode(true)),
      el('div', { class: 'uo-opt-body' },
        el('div', { class: 'uo-opt-name', text: 'Play with Bot' }),
        el('div', { class: 'uo-opt-sub', text: 'Practice match vs UNO Bot' })),
      el('div', { class: 'uo-opt-cost', style: 'color:#7DF2B0', text: 'FREE' }),
    );
    return el('div', { class: 'mt-14' }, createBtn, joinBtn, botBtn);
  }

  async function guard(btn) {
    if (busy) return false;
    busy = true;
    btn.setAttribute('disabled', '');
    return true;
  }
  function release(btn) {
    busy = false;
    btn.removeAttribute('disabled');
  }

  async function doCreate() {
    const btn = container.querySelector('.uo-opt');
    if (!(await guard(btn))) return;
    haptic('medium');
    try {
      const res = await api.post('/uno/rooms');
      if (res.charged > 0) toast(`Room created · −${fmt(res.charged)} coins`);
      navigate(`/uno/room/${res.room_id}`);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      release(btn);
    }
  }

  function doJoin() {
    haptic('light');
    import('../js/ui.js').then(({ openSheet }) => {
      const input = el('input', {
        maxlength: '4',
        placeholder: 'CODE',
        class: 'uo-code-input',
        autocomplete: 'off',
        spellcheck: 'false',
      });
      // live sanitize: uppercase, strip spaces/symbols — spaces must never
      // consume maxlength slots or silently corrupt the code
      input.addEventListener('input', () => {
        const clean = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
        if (input.value !== clean) input.value = clean;
        input.closest('.sheet')?.classList.remove('shake');
      });
      const go = async () => {
        const code = input.value.trim().toUpperCase();
        if (code.length !== 4) {
          toast('Enter the full 4-character code', 'error');
          input.classList.add('err'); haptic('error');
          setTimeout(() => input.classList.remove('err'), 600);
          return;
        }
        try {
          const res = await api.post('/uno/rooms/join', { code });
          sheet.close();
          haptic('success');
          navigate(`/uno/room/${res.room_id}`);
        } catch (e) {
          // backend sends distinct reasons: not found / started / full
          toast(e.message, 'error');
          haptic('error');
          sheet.querySelector('.sheet')?.classList.add('shake');
        }
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      const sheet = openSheet(
        el('div', {},
          el('div', { class: 'sheet-title', text: 'Join Room' }),
          el('p', { class: 'sheet-sub', text: 'Ask the host for their 4-character code.' }),
          el('div', { class: 'mt-12' }, input),
          el('button', { class: 'btn btn-primary btn-block mt-16', onclick: go }, 'JOIN'),
        ));
      setTimeout(() => input.focus(), 250);
    });
  }

  async function doBot(btn) {
    if (!(await guard(btn))) return;
    haptic('medium');
    try {
      const res = await api.post('/uno/bot');
      navigate(`/uno/room/${res.room_id}`);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      release(btn);
    }
  }
}
