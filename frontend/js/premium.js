import { api } from './api.js?v=20261119b';
import { store } from './store.js?v=20261119b';
import { openInvoice, haptic } from './tg.js?v=20261119b';
import { el, openSheet, toast } from './ui.js?v=20261119b';
import { badgeEl, badgeLabel } from './badges.js?v=20261119b';

export const PREMIUM_PRICE_STARS = 50;

const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 30000;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* The invoice callback is never trusted. It only tells us to ask the
   server; Premium is shown only after GET /me says is_premium === true. */
export async function buyPremium() {
  let link;
  try {
    const res = await api.post('/premium/invoice');
    link = res.invoice_link;
  } catch (e) {
    if (e.status === 409) {
      await store.refreshMe();
      toast('Premium is already active');
      return false;
    }
    if (e.status === 429) {
      toast('Too many attempts. Try again later.', 'error');
      return false;
    }
    toast(e.message || 'Could not start the payment', 'error');
    return false;
  }
  if (!link) {
    toast('Could not start the payment', 'error');
    return false;
  }

  const status = await openInvoice(link);
  if (status === 'cancelled') {
    toast('Payment cancelled');
    return false;
  }
  if (status === 'failed') {
    toast('Payment failed', 'error');
    return false;
  }
  if (status !== 'paid' && status !== 'pending') {
    toast('Open this app inside Telegram to pay', 'error');
    return false;
  }

  toast('Verifying payment…');
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await wait(POLL_INTERVAL_MS);
    const me = await store.refreshMe();
    if (me && me.is_premium) {
      toast('Premium activated');
      return true;
    }
  }
  toast('Payment received. Premium will appear after confirmation.', 'error');
  return false;
}

/* Own-badge picker. Options come from the server's available_badges. */
export function openBadgePicker(me, onUpdated) {
  const available = Array.isArray(me?.available_badges)
    ? me.available_badges : [];
  if (!available.length) return null;

  const list = el('div', { class: 'badge-picker-list' });
  const content = el('div', { class: 'badge-picker' },
    el('h2', { class: 'badge-picker-title', text: 'Choose your badge' }),
    el('p', {
      class: 'badge-picker-sub',
      text: 'Badges are checked by the server. Only Premium badges are available to you.',
    }),
    list,
  );

  const ov = openSheet(content, { sheetClass: 'badge-picker-sheet' });

  available.forEach((badge) => {
    const active = badge === me?.badge;
    const row = el('button', {
      class: `badge-picker-row${active ? ' is-active' : ''}`,
      type: 'button',
      'aria-pressed': String(active),
    },
      el('span', { class: 'badge-picker-label', text: badgeLabel(badge) || badge }),
      badgeEl(badge, { size: 24 }),
      el('span', { class: 'badge-picker-check', text: active ? 'Selected' : '' }),
    );
    row.onclick = async () => {
      if (active || row.disabled) return;
      haptic();
      row.disabled = true;
      try {
        await api.put('/me/badge', { badge });
        const fresh = await store.refreshMe();
        if (fresh) onUpdated?.(fresh);
        toast('Badge updated');
        ov?.close();
      } catch (e) {
        row.disabled = false;
        if (e.status === 403) {
          toast('That badge is not available on this account', 'error');
        } else {
          toast(e.message || 'Could not change the badge', 'error');
        }
      }
    };
    list.append(row);
  });

  return ov;
}
