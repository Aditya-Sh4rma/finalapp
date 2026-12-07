import { api } from './api.js?v=20261207b';
import { store } from './store.js?v=20261207b';
import { navigate, onCleanup } from './router.js?v=20261207b';
import { openInvoice, haptic } from './tg.js?v=20261207b';
import { getTheme } from './theme.js?v=20261207b';
import { avatarEl, el, icon, openSheet, toast } from './ui.js?v=20261207b';
import { badgeEl, badgeLabel, badgeName } from './badges.js?v=20261207b';

const POLL_INTERVAL_MS = 1200;
const POLL_TIMEOUT_MS = 10000;
const LIGHT_THEMES = new Set(['ivory', 'soda']);

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isLightTheme() {
  return LIGHT_THEMES.has(getTheme());
}

function colorForTheme(color) {
  if (!color) return null;
  return isLightTheme()
    ? (color.color_light || color.color)
    : color.color;
}

function borderForTheme(color) {
  if (!color) return null;
  return isLightTheme()
    ? (color.border_light || color.color_light || color.border || color.color)
    : (color.border || color.color);
}

function formatUntil(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const opts = { day: 'numeric', month: 'short' };
  if (date.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return date.toLocaleDateString('en-GB', opts);
}

/* The invoice callback is never trusted. It only tells us to ask the
   server; Premium is shown only after GET /me says is_premium === true. */
export async function buyPremium(planId = null) {
  let link;
  try {
    const body = planId ? { plan_id: planId } : {};
    const res = await api.post('/premium/invoice', body);
    link = res.invoice_link;
  } catch (e) {
    if (e.status === 409) {
      if (e.code === 'LIFETIME_PREMIUM') {
        toast('Lifetime Premium is already active');
      } else {
        await store.refreshMe();
        toast('A payment is already in progress. Try again.');
      }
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
  if (status === 'cancelled') return false;
  if (status === 'failed') {
    toast("Payment didn't go through. Try again.", 'error');
    return false;
  }
  if (status !== 'paid' && status !== 'pending') {
    toast('Open this app inside Telegram to pay', 'error');
    return false;
  }

  toast(status === 'paid' ? 'Confirming…' : 'Waiting for payment…');
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await wait(POLL_INTERVAL_MS);
    const me = await store.refreshMe();
    if (me && me.is_premium) {
      toast('Premium is on');
      return true;
    }
  }
  toast('Payment received. Premium will appear after confirmation.', 'error');
  return false;
}

/* Tapping someone else's Premium star. Kept deliberately short and
   non-pushy; the only action is opening the Premium page. */
export function openBadgeSheet({
  badge = 'star',
  name = '',
  isSelf = false,
  me = null,
  onUpdated = null,
} = {}) {
  if (isSelf) return openBadgePicker(me, onUpdated);
  if (badge !== 'star') return null;
  /* A Premium viewer already has the badge; the upsell would be noise. */
  if (store.me?.is_premium || store.me?.is_staff) return null;

  let ov = null;
  const content = el('div', { class: 'pm-upsell' },
    el('div', { class: 'pm-upsell-head' },
      el('span', { class: 'pm-upsell-star' }, badgeEl('star', { size: 40 })),
      el('div', { class: 'pm-upsell-copy' },
        el('h2', { class: 'pm-upsell-title', text: "That star? It's Premium." }),
        el('p', {
          class: 'pm-upsell-sub',
          text: `${name || 'This player'} has it. You can too.`,
        }),
      ),
    ),
    el('button', {
      class: 'pm-upsell-primary',
      type: 'button',
      text: 'See Premium',
      onclick: () => {
        haptic();
        ov?.close();
        navigate('/premium');
      },
    }),
    el('button', {
      class: 'pm-upsell-secondary',
      type: 'button',
      text: 'Not now',
      onclick: () => ov?.close(),
    }),
  );
  ov = openSheet(content, { sheetClass: 'pm-upsell-sheet' });
  return ov;
}

/* Own-badge picker. Options come from the server's available_badges, so a
   badge can never be selected just because its artwork exists on the client. */
export function openBadgePicker(me, onUpdated) {
  const available = Array.isArray(me?.available_badges)
    ? me.available_badges.filter((badge) => !!badgeLabel(badge)) : [];
  if (!available.length) return null;

  const list = el('div', { class: 'badge-picker-grid' });
  const current = badgeName(me?.badge) || 'None';
  const content = el('div', { class: 'badge-picker' },
    el('h2', { class: 'badge-picker-title', text: 'Your badge' }),
    el('p', {
      class: 'badge-picker-sub',
      text: 'This is what appears next to your name.',
    }),
    list,
    el('p', {
      class: 'badge-picker-note',
      text: `Selected: ${current} · Tap an emoji to change it anytime.`,
    }),
  );

  const ov = openSheet(content, { sheetClass: 'badge-picker-sheet' });

  available.forEach((badge) => {
    const active = badge === me?.badge;
    const name = badgeName(badge) || badge;
    const cell = el('button', {
      class: `badge-picker-cell${active ? ' is-active' : ''}`,
      type: 'button',
      'aria-pressed': String(active),
      'aria-label': active ? `${name} badge, selected` : `Use the ${name} badge`,
      title: name,
    },
      el('span', { class: 'badge-picker-art' },
        badgeEl(badge, { size: 36 })),
    );
    cell.onclick = async () => {
      if (cell.disabled) return;
      haptic();
      if (active) {
        ov?.close();
        return;
      }
      cell.disabled = true;
      try {
        await api.put('/me/badge', { badge });
        const fresh = await store.refreshMe();
        if (fresh) onUpdated?.(fresh);
        toast('Badge updated');
        ov?.close();
      } catch (e) {
        cell.disabled = false;
        if (e.status === 403) {
          toast('That badge is not available on this account', 'error');
        } else {
          toast(e.message || 'Could not change the badge', 'error');
        }
      }
    };
    list.append(cell);
  });

  return ov;
}

function navBar() {
  return el('div', { class: 'pm-nav' },
    el('button', {
      class: 'pm-back',
      type: 'button',
      'aria-label': 'Back to Settings',
      onclick: () => {
        haptic();
        if (history.length > 1) history.back();
        else navigate('/settings');
      },
    }, icon('back', '', 1.9), el('span', { text: 'Settings' })),
  );
}

function skeleton() {
  return el('section', { class: 'pm-page', 'aria-busy': 'true' },
    navBar(),
    el('div', { class: 'pm-scroll' },
      el('div', { class: 'pm-skel pm-skel-title' }),
      el('div', { class: 'pm-skel pm-skel-sub' }),
      el('div', { class: 'pm-skel pm-skel-card' }),
      el('div', { class: 'pm-skel pm-skel-line' }),
      el('div', { class: 'pm-skel pm-skel-line short' }),
      el('div', { class: 'pm-skel pm-skel-plan' }),
      el('div', { class: 'pm-skel pm-skel-plan' }),
    ));
}

function perMonth(plan) {
  const days = Number(plan?.duration_days) || 0;
  const price = Number(plan?.price_stars) || 0;
  if (days <= 0) return 0;
  const months = Math.max(1, Math.round(days / 30));
  return Math.round(price / months);
}

function savings(plan, plans) {
  const base = plans.find((p) => p.id === 'premium_1m') || plans[0];
  if (!base || !plan || base.id === plan.id) return 0;
  const basePrice = Number(base.price_stars) || 0;
  const price = Number(plan.price_stars) || 0;
  const months = Math.max(1, Math.round((Number(plan.duration_days) || 30) / 30));
  if (!basePrice || !price) return 0;
  return Math.max(0, Math.round((1 - price / (basePrice * months)) * 100));
}

function checkIcon() {
  return el('span', { class: 'pm-check' }, icon('check', '', 2.4));
}

function featureRow(label, free, premium) {
  return el('div', { class: 'pm-compare-row' },
    el('span', { class: 'pm-compare-label', text: label }),
    typeof free === 'string'
      ? el('span', { class: 'pm-compare-value free', text: free })
      : free,
    typeof premium === 'string' || premium === null
      ? el('span', { class: 'pm-compare-value premium', text: premium ?? '' })
      : premium,
  );
}

function money(value) {
  const n = Number(value);
  return Number.isFinite(n) ? String(Math.round(n)) : '—';
}

export async function render(container) {
  container.innerHTML = '';
  container.append(skeleton());

  const [infoRes, catalogRes, meRes] = await Promise.allSettled([
    api.get('/chat/premium'),
    api.get('/premium/plans'),
    store.me ? Promise.resolve(store.me) : store.refreshMe(),
  ]);
  if (!container.isConnected) return;

  const info = infoRes.status === 'fulfilled' ? infoRes.value : null;
  const catalog = catalogRes.status === 'fulfilled' ? catalogRes.value : null;
  const me = meRes.status === 'fulfilled' ? meRes.value : store.me;
  const statusUnknown = !info;

  const plans = Array.isArray(catalog?.plans) ? catalog.plans : [];
  const limits = catalog?.limits || info?.limits || {};
  const freeLimits = limits.free || {};
  const premiumLimits = limits.premium || {};
  const palette = info?.palette || { name_colors: [] };
  const colors = Array.isArray(palette.name_colors) ? palette.name_colors : [];
  const active = !!info?.active;
  const isStaff = !!info?.is_staff;
  const styleUnlocked = active || isStaff;
  const lifetime = active && !info?.until;

  const displayName = me?.name || me?.display_name || me?.first_name || 'Your name';
  const avatarUrl = me?.avatar_url || me?.photo_url || null;

  let selectedPlanId = plans.some((p) => p.id === catalog?.default_plan_id)
    ? catalog.default_plan_id
    : (plans.find((p) => p.id === 'premium_3m')?.id || plans[0]?.id || null);
  let selectedColorId = info?.style?.name_color_id || null;
  let savedColorId = selectedColorId;
  let styleSaving = false;
  let busy = false;

  container.innerHTML = '';
  const root = el('section', { class: 'pm-page' });
  container.append(root);

  const page = el('div', { class: 'pm-scroll' });
  root.append(navBar(), page);

  /* ----- title ----- */
  page.append(
    el('div', { class: 'pm-hero' },
      el('div', { class: 'pm-hero-copy' },
        el('h1', { class: 'pm-hero-title', text: 'Premium' }),
        el('p', {
          class: 'pm-hero-sub',
          text: active
            ? (lifetime
              ? 'Active, no end date'
              : `Active until ${formatUntil(info.until)}`)
            : isStaff
              ? 'Your staff badge is assigned; colors and themes are yours.'
              : 'Stand out in chat. The game stays the same for everyone.',
        }),
      ),
      el('span', { class: 'pm-hero-badge' }, badgeEl('star', { size: 32 })),
    ),
  );

  /* ----- live preview ----- */
  const sampleName = el('span', { class: 'pm-sample-name', text: displayName });
  const sampleBubble = el('div', { class: 'pm-sample-bubble' },
    el('span', { text: 'Naya character dekha?' }));
  const swatchRow = el('div', {
    class: 'pm-swatches',
    role: 'radiogroup',
    'aria-label': 'Premium name color',
  });
  const colorHint = el('p', {
    class: 'pm-hint',
    text: styleUnlocked ? 'Tap a color, then save' : 'Tap a color to try it',
  });
  let saveLookBtn = null;
  const previewCard = el('div', { class: 'pm-preview-card' },
    el('div', { class: 'pm-sample' },
      el('div', { class: 'pm-sample-avatar' }, avatarEl(displayName, avatarUrl, 32)),
      el('div', { class: 'pm-sample-main' },
        el('div', { class: 'pm-sample-name-row' },
          sampleName, badgeEl('star', { size: 13 })),
        sampleBubble,
      ),
    ),
    colorHint,
    swatchRow,
  );
  if (styleUnlocked) {
    saveLookBtn = el('button', {
      class: 'pm-save-look',
      type: 'button',
      text: 'Saved',
      disabled: '',
      onclick: () => saveLook(),
    });
    previewCard.append(saveLookBtn);
  }

  const previewNote = el('p', {
    class: 'pm-footnote',
    text: styleUnlocked
      ? 'Name color and bubble are saved together.'
      : 'Just a preview. You pick the real one after you join.',
  });

  page.append(
    el('p', { class: 'pm-label', text: styleUnlocked ? 'Your look' : "See how you'd look" }),
    previewCard,
    previewNote,
  );

  function selectedColor() {
    return colors.find((c) => c.id === selectedColorId) || null;
  }

  function paintPreview() {
    const color = selectedColor();
    sampleName.style.color = color ? colorForTheme(color) : 'var(--text)';
    sampleBubble.style.borderColor = color
      ? borderForTheme(color)
      : 'var(--surface-2)';
  }

  function paintSwatches() {
    swatchRow.querySelectorAll('[data-color-id]').forEach((node) => {
      const color = colors.find((c) => c.id === node.dataset.colorId);
      const dot = node.querySelector('.pm-swatch-dot');
      if (dot) dot.style.background = color ? colorForTheme(color) : 'transparent';
      const on = node.dataset.colorId === selectedColorId;
      node.classList.toggle('is-selected', on);
      node.setAttribute('aria-checked', String(on));
      node.tabIndex = on ? 0 : -1;
    });
    if (saveLookBtn) {
      const clean = !selectedColorId || selectedColorId === savedColorId;
      saveLookBtn.disabled = styleSaving || clean;
      if (!styleSaving) saveLookBtn.textContent = clean ? 'Saved' : 'Save look';
    }
  }

  function selectColor(id) {
    const color = colors.find((c) => c.id === id);
    if (!color || styleSaving) return;
    selectedColorId = id;
    haptic('light');
    paintPreview();
    paintSwatches();
  }

  async function saveLook() {
    if (!styleUnlocked || styleSaving || !selectedColorId
        || selectedColorId === savedColorId) return;
    styleSaving = true;
    paintSwatches();
    haptic('medium');
    try {
      const fresh = await api.post('/chat/premium/style', {
        name_color_id: selectedColorId,
        bubble_style_id: selectedColorId,
      });
      if (!container.isConnected) return;
      if (fresh?.style) {
        savedColorId = fresh.style.name_color_id || selectedColorId;
        selectedColorId = savedColorId;
        if (store.me) store.me.premium_style = fresh.style;
        paintPreview();
      }
      haptic('success');
      toast('Look saved');
    } catch (e) {
      if (!container.isConnected) return;
      haptic('error');
      toast(e.message || 'Could not save your look', 'error');
    } finally {
      styleSaving = false;
      if (container.isConnected) paintSwatches();
    }
  }

  colors.forEach((color) => {
    const btn = el('button', {
      class: 'pm-swatch',
      type: 'button',
      role: 'radio',
      'aria-checked': 'false',
      'aria-label': color.label,
      'data-color-id': color.id,
      onclick: () => selectColor(color.id),
      onkeydown: (e) => {
        if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
        e.preventDefault();
        const index = colors.findIndex((c) => c.id === selectedColorId);
        const delta = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1 : -1;
        const next = colors[(Math.max(0, index) + delta + colors.length) % colors.length];
        swatchRow.querySelector(`[data-color-id="${next.id}"]`)?.focus();
        selectColor(next.id);
      },
    }, el('span', { class: 'pm-swatch-dot' }));
    swatchRow.append(btn);
  });
  paintPreview();
  paintSwatches();

  /* ----- comparison (inactive only) ----- */
  if (!active) {
    const limit = (key, side) => money(
      (side === 'free' ? freeLimits : premiumLimits)[key]);
    page.append(
      el('p', { class: 'pm-label', text: 'Free and Premium' }),
      el('div', { class: 'pm-compare' },
        el('div', { class: 'pm-compare-row pm-compare-head' },
          el('span', { text: '' }),
          el('span', { class: 'pm-compare-value free', text: 'Free' }),
          el('span', { class: 'pm-compare-value premium', text: 'Premium' }),
        ),
        featureRow('Star by your name', '—', checkIcon()),
        featureRow('Name color', '—', `${colors.length} colors`),
        featureRow('Chat bubble style', '—', checkIcon()),
        featureRow('Profile theme', '—', checkIcon()),
        featureRow('Message length', limit('chat', 'free'), limit('chat', 'premium')),
        featureRow('Bio length', limit('bio', 'free'), limit('bio', 'premium')),
        featureRow('Pinned characters', limit('pins', 'free'), limit('pins', 'premium')),
        featureRow('Extra stickers', '—', checkIcon()),
      ),
    );
  }

  /* ----- plans ----- */
  let plansBox = null;
  let buyButton = null;
  let buyBar = null;

  if (!lifetime && !isStaff) {
    const planSection = el('div', { class: 'pm-plans-section' },
      el('p', {
        class: 'pm-label',
        text: active ? 'Add more time' : 'Choose a plan',
      }),
    );
    page.append(planSection);

    if (catalogRes.status === 'rejected' || !plans.length) {
      planSection.append(el('div', { class: 'pm-plans-error' },
        el('span', { text: "Couldn't load plans." }),
        el('button', {
          class: 'pm-text-btn',
          type: 'button',
          text: 'Try again',
          onclick: () => render(container),
        })));
      buyButton = el('button', {
        class: 'pm-buy',
        type: 'button',
        text: active ? 'Add more time' : 'Get Premium',
        disabled: '',
      });
      buyBar = el('div', { class: 'pm-buybar' },
        buyButton,
        el('span', { class: 'pm-buy-note', text: 'Paid with Telegram Stars' }),
      );
      root.append(buyBar);
    } else {
      plansBox = el('div', {
        class: 'pm-plans',
        role: 'radiogroup',
        'aria-label': 'Premium plan',
      });

      plans.forEach((plan, index) => {
        const saving = savings(plan, plans);
        const isBase = plan.id === plans[0]?.id;
        const sub = isBase
          ? el('span', { class: 'pm-plan-sub', text: 'Try it out' })
          : el('span', { class: 'pm-plan-sub' },
            el('span', { text: `About ${perMonth(plan)} Stars a month · ` }),
            el('span', { class: 'pm-saving', text: `Save ${saving}%` }),
          );
        const card = el('button', {
          class: `pm-plan${plan.id === selectedPlanId ? ' is-selected' : ''}`,
          type: 'button',
          role: 'radio',
          'aria-checked': String(plan.id === selectedPlanId),
          'aria-label': `${plan.name}, ${money(plan.price_stars)} Stars`,
          tabIndex: plan.id === selectedPlanId ? 0 : -1,
          'data-plan-id': plan.id,
          onclick: () => {
            if (busy) return;
            selectedPlanId = plan.id;
            haptic('light');
            paintPlanSelection();
          },
          onkeydown: (e) => {
            if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return;
            e.preventDefault();
            const delta = (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1 : -1;
            const next = plans[(index + delta + plans.length) % plans.length];
            selectedPlanId = next.id;
            paintPlanSelection();
            plansBox.querySelector(`[data-plan-id="${selectedPlanId}"]`)?.focus();
          },
        },
          el('span', { class: 'pm-radio', 'aria-hidden': 'true' }),
          el('span', { class: 'pm-plan-main' },
            el('span', { class: 'pm-plan-name', text: plan.name }),
            sub,
          ),
          el('span', { class: 'pm-plan-price', text: `${money(plan.price_stars)} Stars` }),
        );
        plansBox.append(card);
      });
      planSection.append(plansBox);

      const planNote = el('p', {
        class: 'pm-footnote',
        text: active
          ? 'The time is added to your current end date.'
          : "One payment. It doesn't renew on its own.",
      });
      planSection.append(planNote);

      buyButton = el('button', {
        class: 'pm-buy',
        type: 'button',
        onclick: () => purchase(),
      });
      buyBar = el('div', { class: 'pm-buybar' },
        buyButton,
        el('span', { class: 'pm-buy-note', text: 'Paid with Telegram Stars' }),
      );
      root.append(buyBar);
      paintPlanSelection();
    }
  } else {
    page.append(el('div', { class: 'pm-note-card' },
      el('span', {
        text: lifetime
          ? 'Your Premium has no end date. Nothing to renew.'
          : 'Premium for staff accounts is managed by the server.',
      })));
  }

  function selectedPlan() {
    return plans.find((p) => p.id === selectedPlanId) || plans[0] || null;
  }

  function paintPlanSelection() {
    if (!plansBox || !buyButton) return;
    plansBox.querySelectorAll('[data-plan-id]').forEach((node) => {
      const on = node.dataset.planId === selectedPlanId;
      node.classList.toggle('is-selected', on);
      node.setAttribute('aria-checked', String(on));
      node.tabIndex = on ? 0 : -1;
    });
    const plan = selectedPlan();
    if (!plan) return;
    const price = money(plan.price_stars);
    buyButton.textContent = active
      ? `Add ${plan.name} · ${price} Stars`
      : `Get Premium · ${price} Stars`;
    buyButton.disabled = statusUnknown || busy;
    buyButton.setAttribute(
      'aria-label',
      `${active ? 'Add' : 'Get'} Premium, ${plan.name}, ${price} Stars`);
  }

  async function purchase() {
    if (busy) return;
    if (statusUnknown) {
      toast("Couldn't check Premium. Try again.", 'error');
      return;
    }
    const plan = selectedPlan();
    if (!plan) return;
    busy = true;
    const label = buyButton.textContent;
    buyButton.disabled = true;
    buyButton.textContent = 'Opening…';
    const ok = await buyPremium(plan.id);
    busy = false;
    if (!container.isConnected) return;
    if (ok) {
      render(container);
      return;
    }
    buyButton.disabled = false;
    buyButton.textContent = label;
  }

  if (statusUnknown) {
    toast("Couldn't check Premium. Try again.", 'error');
  }

  const observer = new MutationObserver(() => {
    paintPreview();
    paintSwatches();
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  onCleanup(() => observer.disconnect());
}
