import { api } from '../api.js?v=20261207a';
import { store } from '../store.js?v=20261207a';
import { navigate, onCleanup } from '../router.js?v=20261207a';
import { haptic } from '../tg.js?v=20261207a';
import {
  el, icon, fmt, toast, emptyState, openSheet, copyText,
} from '../ui.js?v=20261207a';
import {
  taskRow, taskAction, taskIconFor, taskIconTone, taskIconImage,
  taskBioText, openTaskTarget, rewardText, claimedPill,
} from '../taskUi.js?v=20261207a';
import {
  getTasks, patchCachedTask, invalidateTasks,
} from '../taskStore.js?v=20261207a';

/* Per-row inline check errors. Cleared on Open or a new Check. */
const rowErrors = new Map();

function friendlyCheckError(task, err) {
  if (err?.code === 'NOT_READY') return 'Wait a few seconds, then check again.';
  if (err?.code !== 'NOT_VERIFIED') {
    return err?.message || 'Could not verify yet';
  }
  if (task.type === 'join_channel' || task.type === 'join_group') {
    return 'Not joined yet';
  }
  if (task.type === 'daily_spin') return 'Spin not completed yet';
  if (task.type === 'bio_link') return 'Bio not updated yet';
  if (task.type === 'react_group_post' || task.type === 'react_post') {
    return 'Reaction not found yet';
  }
  if (task.type === 'invite_friend') return 'Not enough referrals yet';
  return err?.message || 'Could not verify yet';
}

function subBar() {
  const balance = store.me?.coins ?? 0;
  return el('div', { class: 'subpage-bar' },
    el('button', {
      class: 'subpage-back tasks-back',
      type: 'button',
      'aria-label': 'Back',
      onclick: () => { haptic(); navigate('/'); },
    }, icon('back')),
    el('h1', { class: 'subpage-title', text: 'Earn coins' }),
    el('span', { class: 'coin-pill tasks-balance', 'aria-label': `${fmt(balance)} coins` },
      el('span', { class: 'coin-ic' }),
      el('b', { text: fmt(balance) }),
    ),
  );
}

function skeleton() {
  return el('div', { class: 'tasks-skeleton', 'aria-hidden': 'true' },
    el('div', { class: 'skeleton', style: 'height:176px;border-radius:16px' }),
    el('div', { class: 'skeleton', style: 'height:70px;border-radius:16px' }),
    el('div', { class: 'skeleton', style: 'height:70px;border-radius:16px' }),
    el('div', { class: 'skeleton', style: 'height:70px;border-radius:16px' }),
  );
}

function iconTile(task, className, imageClass) {
  const wrap = el('span', { class: className });
  const image = taskIconImage(task);
  if (image) {
    wrap.classList.add('is-image');
    wrap.append(el('img', {
      class: imageClass,
      src: image,
      alt: '',
      'aria-hidden': 'true',
    }));
  } else {
    wrap.append(icon(taskIconFor(task)));
  }
  return wrap;
}

function referralCard(referral, onReload) {
  return el('section', {
    class: 'referral-card',
    'aria-label': 'Invite a friend',
  },
    el('div', { class: 'referral-top' },
      iconTile({ type: 'invite_friend' }, 'referral-ic', 'task-ic-img'),
      el('div', { class: 'referral-copy' },
        el('h2', { class: 'referral-title', text: 'Invite a friend' }),
        el('p', {
          class: 'referral-sub',
          text: 'New players only. They must open the app from your link.',
        }),
      ),
      el('span', { class: 'referral-reward' }, rewardText({ reward: referral.reward })),
    ),
    el('div', { class: 'referral-code-row' },
      el('div', { class: 'referral-code-box' },
        el('span', { class: 'referral-code-label', text: 'Your code' }),
        el('code', { class: 'referral-code', text: referral.code }),
      ),
      el('button', {
        class: 'referral-copy-btn',
        type: 'button',
        'aria-label': 'Copy referral link',
        onclick: () => { haptic(); copyText(referral.link, 'Referral link copied'); },
      }, icon('copy'), el('span', { text: 'Copy' })),
    ),
    el('div', { class: 'referral-stats' },
      el('span', {}, el('b', { text: fmt(referral.invited_total) }), ' joined'),
      el('span', {}, el('b', { text: fmt(referral.earned) }), ' coins earned'),
      el('span', {}, `${fmt(referral.invited_today)}/${fmt(referral.daily_cap)} today`),
    ),
    referral.flagged || referral.pending_review
      ? el('p', { class: 'referral-warn', text: 'Some referral rewards are under review.' })
      : null,
    el('div', { class: 'referral-actions' },
      el('button', {
        class: 'task-share grow',
        type: 'button',
        onclick: () => { haptic(); shareReferral(referral); },
      }, icon('send'), 'Share link'),
      el('button', {
        class: 'task-refresh referral-refresh',
        type: 'button',
        'aria-label': 'Refresh referral stats',
        onclick: () => { haptic(); onReload && onReload(); },
      }, icon('refresh-cw')),
    ),
  );
}

function shareReferral(referral) {
  const link = String(referral?.link || '');
  if (!link) {
    toast('Invite link is not ready yet', 'error');
    return;
  }
  const text = 'Join me on Waifu Realm and start collecting!';
  const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
  try {
    const app = window.Telegram && window.Telegram.WebApp;
    if (app && app.openTelegramLink) app.openTelegramLink(url);
    else if (app && app.openLink) app.openLink(url);
    else window.open(url, '_blank', 'noopener,noreferrer');
  } catch (_) {
    copyText(link, 'Referral link copied');
  }
}

function setBusy(button, busy) {
  if (!button) return;
  button.disabled = busy;
  button.classList.toggle('is-busy', busy);
}

function refreshBalance() {
  const node = document.querySelector('.tasks-balance');
  if (!node) return;
  const value = fmt(store.coins);
  node.setAttribute('aria-label', `${value} coins`);
  const label = node.querySelector('b');
  if (label) label.textContent = value;
}

function rowActions(task, ctx) {
  if (task.status === 'claimed' || task.status === 'expired') return [];
  if (task.type === 'invite_friend') {
    if (task.status === 'claimable') {
      return [{
        label: 'Claim',
        kind: 'check',
        ariaLabel: `Claim ${task.title}`,
        onClick: (event) => {
          event.stopPropagation();
          haptic();
          rowErrors.delete(task.id);
          checkTask(task, ctx, event.currentTarget);
        },
      }];
    }
    return [{
      label: 'Invite',
      kind: 'open',
      ariaLabel: `Invite friends for ${task.title}`,
      onClick: (event) => {
        event.stopPropagation();
        haptic();
        rowErrors.delete(task.id);
        openInviteSheet(task, ctx, ctx.referral);
      },
    }];
  }
  const actions = [{
    label: 'Open',
    kind: 'open',
    ariaLabel: `Open ${task.title}`,
    onClick: (event) => {
      event.stopPropagation();
      haptic();
      rowErrors.delete(task.id);
      openTaskDirect(task, ctx, event.currentTarget);
    },
  }];
  if (task.status === 'started' || task.status === 'claimable') {
    actions.push({
      label: 'Check',
      kind: 'check',
      ready: task.status === 'claimable',
      ariaLabel: `Check ${task.title}`,
      onClick: (event) => {
        event.stopPropagation();
        haptic();
        rowErrors.delete(task.id);
        checkTask(task, ctx, event.currentTarget);
      },
    });
  }
  return actions;
}

function taskProgress(task, referral) {
  if (task.type !== 'invite_friend') return null;
  return {
    current: Number((referral || {}).invited_total) || 0,
    target: Number(task.target_count) || 1,
  };
}

function renderList(page, data, ctx) {
  page.innerHTML = '';
  ctx.referral = data.referral;
  page.append(referralCard(data.referral, () => ctx.reload(true)));

  const tasks = data.tasks || [];
  const active = tasks.filter((task) => task.group !== 'done');
  const completed = tasks.filter((task) => task.group === 'done');
  const ordered = [...active, ...completed];

  if (!ordered.length) {
    page.append(emptyState(
      'gift',
      'No tasks yet',
      'New ways to earn coins will appear here.',
    ));
  } else {
    const list = el('div', { class: 'task-list', 'aria-label': 'Tasks' });
    ordered.forEach((task) => list.append(taskRow(task, {
      onOpen: (item) => {
        haptic();
        if (item.type === 'invite_friend') {
          openInviteSheet(item, ctx, data.referral);
        } else if (item.status !== 'claimed' && item.status !== 'expired') {
          openTaskDirect(item, ctx, null);
        }
      },
      actions: rowActions(task, ctx),
      errorMsg: rowErrors.get(task.id) || '',
      progress: taskProgress(task, data.referral),
    })));
    page.append(list);
  }

  page.append(el('p', { class: 'tasks-note' },
    'Daily tasks reset every day. Coins are added after the server checks the task.'));
}

async function openTaskDirect(task, ctx, button = null) {
  if (button && button.disabled) return;
  rowErrors.delete(task.id);
  setBusy(button, true);
  try {
    let next = task;
    if (task.status === 'available') {
      const res = await api.post(
        `/tasks/${encodeURIComponent(task.id)}/start`, {},
        { timeout: 25000 },
      );
      next = res.task || res;
      patchCachedTask(next);
    }
    if (next.type === 'invite_friend') {
      openInviteSheet(next, ctx, ctx.referral);
      return;
    }
    if (next.type === 'daily_spin') {
      invalidateTasks();
      if (next.status === 'claimable') {
        toast('Spin already complete — tap Claim');
        await ctx.reload(false);
      } else {
        navigate('/spin');
        toast('Spin the wheel, then come back and tap Check');
      }
      return;
    }
    const bio = taskBioText(next);
    if (bio) {
      copyText(bio, 'Bio text copied — paste it in your profile');
    } else if (!openTaskTarget(next)) {
      toast('This task is not available right now');
    }
    await ctx.reload(false);
  } catch (err) {
    toast(err?.message || 'Could not open this task', 'error');
  } finally {
    if (button && button.isConnected) setBusy(button, false);
  }
}

async function checkTask(task, ctx, button = null) {
  if (button && button.disabled) return false;
  rowErrors.delete(task.id);
  setBusy(button, true);
  try {
    const res = await api.post(
      `/tasks/${encodeURIComponent(task.id)}/claim`, {},
      { timeout: 25000 },
    );
    haptic();
    rowErrors.delete(task.id);
    toast(`+${fmt(res.reward)} coins`, 'success');
    store.refreshMe().then(refreshBalance).catch(() => {});
    invalidateTasks();
    await ctx.reload(true);
    return true;
  } catch (err) {
    rowErrors.set(task.id, friendlyCheckError(task, err));
    toast(err?.message || 'Could not check this task', 'error');
    if (button && button.isConnected) setBusy(button, false);
    await ctx.reload(false);
    return false;
  }
}

function openInviteSheet(task, ctx, referral) {
  const data = referral || ctx.referral || {};
  let current = task;
  const content = el('div', { class: 'task-sheet invite-sheet' });
  const ov = openSheet(content, { sheetClass: 'task-sheet-wrap' });
  if (!ov) return;

  const close = () => ov.close();

  const share = () => {
    haptic();
    shareReferral(data);
  };

  const claim = async (button) => {
    const ok = await checkTask(current, ctx, button);
    if (ok) setTimeout(close, 350);
  };

  const rebuild = () => {
    const target = Math.max(1, Number(current.target_count) || 3);
    const joined = Math.max(0, Number(data.invited_total) || 0);
    const pct = Math.min(100, Math.round((joined / target) * 100));
    const done = current.status === 'claimed' || current.status === 'expired';
    const claimable = current.status === 'claimable';

    const nodes = [
      el('div', { class: 'task-sheet-head' },
        iconTile(current, `task-sheet-ic ${taskIconTone(current.type)}`,
          'task-sheet-ic-img'),
        el('div', { class: 'task-sheet-copy' },
          el('h2', { class: 'task-sheet-title', text: current.title }),
          el('p', {
            class: 'task-sheet-sub',
            text: current.description || 'Invite new players with your link.',
          }),
        ),
        el('span', { class: 'task-sheet-reward', text: rewardText(current) }),
      ),
      el('div', { class: 'invite-progress' },
        el('div', { class: 'invite-progress-top' },
          el('span', { text: 'Friends joined' }),
          el('b', { text: `${joined}/${target}` }),
        ),
        el('div', { class: 'invite-progress-track' },
          el('span', { style: `width:${pct}%` }),
        ),
      ),
      el('div', { class: 'invite-link-box' },
        el('div', { class: 'invite-link-copy' },
          el('span', { class: 'invite-link-label', text: 'Your invite link' }),
          el('code', { class: 'invite-link', text: data.link || '' }),
        ),
        el('button', {
          class: 'invite-copy-btn',
          type: 'button',
          'aria-label': 'Copy invite link',
          onclick: () => { haptic(); copyText(data.link, 'Referral link copied'); },
        }, icon('copy')),
      ),
      el('section', { class: 'task-steps invite-steps' },
        el('h3', { class: 'task-steps-title' }, icon('info'), 'How it works'),
        el('ol', { class: 'task-steps-list' },
          el('li', { text: 'Share your invite link with a friend.' }),
          el('li', { text: 'They must be new and open the app from your link.' }),
          el('li', { text: `When ${target} friends join, tap Claim to get your coins.` }),
        ),
      ),
    ];

    if (current.status === 'claimed') {
      nodes.push(el('div', { class: 'task-complete' },
        claimedPill(),
        el('div', { class: 'task-complete-copy' },
          el('b', { text: `+${fmt(current.reward)} coins added` }),
          el('span', { text: 'Thanks for inviting friends.' }),
        ),
      ));
    }

    const actions = el('div', { class: 'task-sheet-actions' });
    if (done) {
      actions.append(el('button', {
        class: 'btn btn-ghost grow',
        type: 'button',
        text: 'Close',
        onclick: close,
      }));
    } else if (claimable) {
      actions.append(taskAction('Claim', {
        kind: 'check',
        ready: true,
        ariaLabel: `Claim ${current.title}`,
        onClick: (event) => claim(event.currentTarget),
      }));
    } else {
      actions.append(el('button', {
        class: 'task-share invite-share',
        type: 'button',
        'aria-label': 'Share invite link',
        onclick: share,
      }, icon('send'), el('span', { text: 'Share invite link' })));
    }
    nodes.push(actions);

    if (current.status === 'expired') {
      nodes.push(el('p', { class: 'task-sheet-hint' }, 'This task has ended.'));
    } else if (!done && !claimable && joined >= target) {
      nodes.push(el('p', { class: 'task-sheet-hint is-ready' },
        'Referral goal reached. Tap Check on the task row.'));
    }

    content.replaceChildren(...nodes);
  };

  const start = async () => {
    if (current.status !== 'available') return;
    try {
      const res = await api.post(
        `/tasks/${encodeURIComponent(current.id)}/start`, {},
        { timeout: 25000 },
      );
      current = res.task || res;
      patchCachedTask(current);
      rebuild();
      await ctx.reload(false);
    } catch (_) {
      /* Keep the sheet usable even if the start request fails. */
    }
  };

  rebuild();
  start();
}

export async function render(container) {
  rowErrors.clear();
  onCleanup(() => rowErrors.clear());
  const page = el('div', { class: 'page tasks-page' });
  container.append(subBar(), page);
  page.append(skeleton());

  const ctx = {
    reload: null,
    referral: null,
  };
  ctx.reload = async (force = false) => {
    try {
      const data = await getTasks(force);
      renderList(page, data, ctx);
    } catch (err) {
      page.innerHTML = '';
      page.append(emptyState(
        'x',
        'Could not load tasks',
        err?.message || 'Check your connection and try again.',
        el('button', {
          class: 'btn btn-primary btn-sm',
          type: 'button',
          text: 'Retry',
          onclick: () => { page.innerHTML = ''; page.append(skeleton()); ctx.reload(true); },
        }),
      ));
    }
  };

  await ctx.reload();
}
