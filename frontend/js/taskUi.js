import { el, icon, fmt } from './ui.js?v=20261207b';

/* Inline task artwork from the finalapp task file. Keeping the SVGs here
   means the list never depends on a remote image and stays crisp at 44px. */
function svgToDataUri(svg) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.trim());
}

const TELEGRAM_ICON = svgToDataUri(`
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88">
    <rect width="88" height="88" fill="#29A9EB"/>
    <path d="M64.6 25.1L57.1 60.5C56.5 63.1 55.0 63.7 52.9 62.5L41.4 54.0L35.9 59.3C35.3 59.9 34.8 60.4 33.6 60.4L34.4 48.7L55.7 29.5C56.6 28.7 55.5 28.2 54.3 29.0L28.0 45.6L16.7 42.1C14.2 41.3 14.2 39.6 17.2 38.4L61.4 21.4C63.5 20.6 65.3 21.9 64.6 25.1Z" fill="#FFFFFF"/>
  </svg>
`);

const DAILY_SPIN_ICON = svgToDataUri(`
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88">
    <rect width="88" height="88" fill="#E5484D"/>
    <polygon points="44,19 38.5,10 49.5,10" fill="#FFFFFF"/>
    <circle cx="44" cy="48" r="24" fill="none" stroke="#FFFFFF" stroke-width="4.5"/>
    <g stroke="#FFFFFF" stroke-width="3.2" stroke-linecap="round">
      <line x1="44" y1="24" x2="44" y2="72"/>
      <line x1="23.2" y1="36" x2="64.8" y2="60"/>
      <line x1="64.8" y1="36" x2="23.2" y2="60"/>
    </g>
    <circle cx="44" cy="48" r="7.5" fill="#E5484D"/>
    <circle cx="44" cy="48" r="4.8" fill="#FFFFFF"/>
  </svg>
`);

const INVITE_FRIENDS_ICON = svgToDataUri(`
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88">
    <rect width="88" height="88" fill="#5856D6"/>
    <circle cx="36" cy="34" r="10" fill="#FFFFFF"/>
    <path d="M18 62C18 52.6 25.6 46 36 46C46.4 46 54 52.6 54 62V64H18V62Z" fill="#FFFFFF"/>
    <circle cx="57" cy="37" r="7.5" fill="#FFFFFF" fill-opacity="0.88"/>
    <path d="M51 47.5C53 46.8 55 46.5 57.2 46.5C64.8 46.5 70.5 51.5 70.5 59.5V62H56.5C56.2 55.6 54.1 50.6 51 47.5Z" fill="#FFFFFF" fill-opacity="0.88"/>
  </svg>
`);

const TASK_IMAGES = {
  join_channel: TELEGRAM_ICON,
  join_group: TELEGRAM_ICON,
  daily_spin: DAILY_SPIN_ICON,
  invite_friend: INVITE_FRIENDS_ICON,
};

export const TASK_ICONS = {
  join_channel: 'send',
  join_group: 'users',
  invite_friend: 'user-plus',
  daily_spin: 'zap',
  bio_link: 'edit',
  react_post: 'heart',
  react_group_post: 'heart',
  open_link: 'globe',
};

export function taskIcon(type) {
  return TASK_ICONS[type] || 'zap';
}

export function taskIconFor(task) {
  const target = String(task?.target || '');
  if (task?.type === 'open_link' && /(^|\/\/)t\.me|telegram\.me/i.test(target)) {
    return 'send';
  }
  return taskIcon(task?.type);
}

export function taskIconImage(task) {
  return TASK_IMAGES[task?.type] || '';
}

export function taskIconTone(type) {
  if (type === 'invite_friend') return 'is-invite';
  if (type === 'daily_spin') return 'is-spin';
  if (type === 'bio_link') return 'is-bio';
  return 'is-telegram';
}

export function statusLabel(task) {
  if (task.status === 'claimed') return 'Claimed';
  if (task.status === 'expired') return 'Expired';
  if (task.status === 'claimable') return 'Ready to check';
  if (task.status === 'started') return 'In progress';
  return 'Open';
}

export function statusClass(task) {
  if (task.status === 'claimable') return 'is-claimable';
  if (task.status === 'claimed') return 'is-done';
  if (task.status === 'expired') return 'is-expired';
  if (task.status === 'started') return 'is-started';
  return '';
}

export function rewardText(task) {
  return `+${fmt(task.reward)}`;
}

export function taskBioText(task) {
  return String(task.bio_text || (task.type === 'bio_link' ? task.target : '') || '');
}

export function openTaskTarget(task) {
  const raw = String(task.target || '');
  let url = '';
  if (/^https?:\/\//i.test(raw)) url = raw;
  else if (raw.startsWith('@')) url = `https://t.me/${raw.slice(1)}`;
  else if (/^t\.me\//i.test(raw)) url = `https://${raw}`;
  if (!url) return false;
  try {
    const app = window.Telegram && window.Telegram.WebApp;
    if (app && /^https?:\/\/(t\.me|telegram\.me)\//i.test(url)
      && app.openTelegramLink) {
      app.openTelegramLink(url);
    } else if (app && app.openLink) {
      app.openLink(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    return true;
  } catch (_) {
    return false;
  }
}

export function claimedPill() {
  return el('span', { class: 'task-claimed', text: 'Claimed' });
}

export function taskAction(label, {
  kind = 'open', iconName = '', onClick = null, ariaLabel = '',
  ready = false, disabled = false,
} = {}) {
  return el('button', {
    class: `task-act task-act-${kind}${ready ? ' is-ready' : ''}`,
    type: 'button',
    ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
    ...(disabled ? { disabled: true } : {}),
    onclick: onClick,
  },
    iconName ? icon(iconName) : null,
    el('span', { text: label }),
  );
}

export function taskRow(task, {
  compact = false, onOpen = null, actions = [], errorMsg = '', progress = null,
} = {}) {
  const claimed = task.status === 'claimed';
  const expired = task.status === 'expired';
  const row = el('div', {
    class: `task-row ${statusClass(task)}${compact ? ' compact' : ''}`,
    'data-task-id': task.id,
  });

  const reward = el('span', { class: 'task-reward' });
  if (errorMsg) {
    reward.classList.add('is-error');
    reward.textContent = errorMsg;
  } else if (progress && Number(progress.target) > 0) {
    reward.append(
      el('span', { text: rewardText(task) }),
      el('span', { class: 'task-progress-dot', text: '·' }),
      el('span', {
        class: 'task-progress-count',
        text: `${Math.max(0, Number(progress.current) || 0)}/${Number(progress.target)}`,
      }),
    );
  } else {
    reward.textContent = rewardText(task);
  }

  const iconWrap = el('span', { class: `task-ic ${taskIconTone(task.type)}` });
  const image = taskIconImage(task);
  if (image) {
    iconWrap.classList.add('is-image');
    iconWrap.append(el('img', {
      class: 'task-ic-img',
      src: image,
      alt: '',
      width: '44',
      height: '44',
      loading: 'lazy',
      decoding: 'async',
      'aria-hidden': 'true',
    }));
  } else {
    iconWrap.append(icon(taskIconFor(task)));
  }

  const main = el('button', {
    class: 'task-main',
    type: 'button',
    'aria-label': `${task.title}, reward ${task.reward} coins, ${statusLabel(task)}`,
    onclick: () => onOpen && onOpen(task),
  },
    iconWrap,
    el('span', { class: 'task-copy' },
      el('span', { class: 'task-title', text: task.title }),
      reward,
    ),
  );

  const actionWrap = el('div', { class: 'task-actions' });
  if (claimed) {
    actionWrap.append(claimedPill());
  } else if (expired) {
    actionWrap.append(el('span', { class: 'task-expired', text: 'Ended' }));
  } else {
    (actions || []).forEach((action) => actionWrap.append(taskAction(
      action.label,
      action,
    )));
  }

  row.append(main);
  if (actionWrap.childNodes.length) row.append(actionWrap);
  if (errorMsg) {
    const check = actionWrap.querySelector('.task-act-check');
    if (check) check.classList.add('is-shaking');
  }
  return row;
}

export function taskTypeLabel(task) {
  if (task.type === 'invite_friend') return 'Invite a friend';
  if (task.type === 'daily_spin') return 'Spin the daily wheel';
  if (task.type === 'join_channel') return 'Join our channel';
  if (task.type === 'join_group') return 'Join our group';
  if (task.type === 'bio_link') return 'Add our link to your bio';
  if (task.type === 'react_group_post') return 'React to our group post';
  if (task.type === 'react_post') return 'Open and react to our post';
  return 'Open the link';
}
