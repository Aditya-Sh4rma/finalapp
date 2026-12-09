import { api } from '../api.js?v=20261209a';
import { store } from '../store.js?v=20261209a';
import { navigate } from '../router.js?v=20261209a';
import { haptic } from '../tg.js?v=20261209a';
import {
  el, icon, fmt, toast, timeAgo, avatarEl, emptyState, openSheet,
} from '../ui.js?v=20261209a';

const PERM = {
  dashboard: 'dashboard:view',
  users: 'users:view',
  harem: 'users:harem_delete',
  premium: 'premium:view',
  premiumGrant: 'premium:grant',
  premiumRevoke: 'premium:revoke',
  reports: 'reports:view',
  moderate: 'reports:moderate',
  admins: 'admins:view',
  manageAdmins: 'admins:manage',
  logs: 'logs:view',
  tasks: 'tasks:view',
  tasksManage: 'tasks:manage',
};

const TABS = [
  { id: 'dashboard', label: 'Home', icon: 'grid', perm: PERM.dashboard },
  { id: 'users', label: 'Users', icon: 'user', perm: PERM.users },
  { id: 'harem', label: 'Harem', icon: 'heart', perm: PERM.harem },
  { id: 'premium', label: 'Premium', icon: 'star', perm: PERM.premium },
  { id: 'tasks', label: 'Tasks', icon: 'gift', perm: PERM.tasks },
  { id: 'reports', label: 'Reports', icon: 'globe', perm: PERM.reports },
  { id: 'admins', label: 'Admins', icon: 'crown', perm: PERM.admins },
  { id: 'logs', label: 'Logs', icon: 'list', perm: PERM.logs },
];

const ACTION_LABELS = {
  ban: 'User banned',
  unban: 'User unbanned',
  harem_delete: 'Harem deleted',
  premium_grant: 'Premium granted',
  premium_revoke: 'Premium revoked',
  report_delete_message: 'Reported message deleted',
  report_ban_sender: 'Reported sender banned',
  report_dismiss: 'Report dismissed',
  admin_promote: 'Admin promoted',
  admin_remove: 'Admin removed',
  task_create: 'Task created',
  task_update: 'Task updated',
  task_enable: 'Task enabled',
  task_disable: 'Task disabled',
  task_delete: 'Task deleted',
  task_reorder: 'Tasks reordered',
};

function newRequestId() {
  let raw = '';
  try {
    raw = globalThis.crypto?.randomUUID?.() || '';
  } catch (_) { /* fall through */ }
  if (!raw) raw = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `adm-${raw}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

function fmtDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

function fmtDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

function subBar() {
  return el('div', { class: 'subpage-bar' },
    el('button', {
      class: 'subpage-back',
      type: 'button',
      'aria-label': 'Back',
      onclick: () => { haptic(); navigate('/settings'); },
    }, icon('back')),
    el('h1', { class: 'subpage-title', text: 'Admin Panel' }),
    el('span', { class: 'subpage-spacer' }),
  );
}

function loadingBox(text = 'Loading…') {
  return el('div', { class: 'adm-loading', 'aria-live': 'polite' },
    el('span', { class: 'adm-spinner' }),
    el('span', { text }),
  );
}

function errorBlock(err, onRetry = null) {
  return el('div', { class: 'adm-error-box' },
    el('span', { class: 'adm-error-ic' }, icon('x')),
    el('div', { class: 'adm-error-copy' },
      el('b', { text: 'Could not load' }),
      el('p', { text: err?.message || 'Please try again.' }),
    ),
    onRetry ? el('button', {
      class: 'btn btn-ghost btn-sm',
      type: 'button',
      text: 'Retry',
      onclick: onRetry,
    }) : null,
  );
}

function chip(text, kind = '') {
  return el('span', { class: `adm-chip${kind ? ' ' + kind : ''}`, text });
}

function roleChip(role, label) {
  const kind = role === 'owner' ? 'gold' : role === 'admin' ? 'accent'
    : role === 'moderator' ? 'cyan' : 'muted';
  return chip(label || role || 'Player', kind);
}

function premiumKind(state) {
  if (state === 'active') return 'ok';
  if (state === 'revoked') return 'danger';
  if (state === 'expired') return 'warn';
  return 'muted';
}

function card(title, sub, ...children) {
  return el('section', { class: 'adm-card' },
    (title || sub) ? el('div', { class: 'adm-card-head' },
      title ? el('h2', { class: 'adm-card-title', text: title }) : null,
      sub ? el('p', { class: 'adm-card-sub', text: sub }) : null,
    ) : null,
    ...children,
  );
}

function infoGrid(items) {
  return el('div', { class: 'adm-info-grid' },
    ...items.map(([label, value]) => el('div', { class: 'adm-info' },
      el('span', { class: 'adm-info-label', text: label }),
      el('span', { class: 'adm-info-value', text: value ?? '—' }),
    )),
  );
}

function idInput({ placeholder = 'Telegram ID', value = '' } = {}) {
  const input = el('input', {
    class: 'adm-input',
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: '12',
    placeholder,
    value: value ? String(value) : '',
  });
  input.addEventListener('input', () => {
    const clean = input.value.replace(/[^\d]/g, '').slice(0, 12);
    if (input.value !== clean) input.value = clean;
  });
  return input;
}

function readId(input) {
  const raw = (input?.value || '').trim();
  if (!/^\d{1,12}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 ? n : null;
}

function searchForm({ placeholder = 'Telegram ID', value = '', label = 'Search', onSubmit }) {
  const input = idInput({ placeholder, value });
  const form = el('form', { class: 'adm-search' },
    el('div', { class: 'adm-search-field' },
      icon('search'),
      input,
    ),
    el('button', { class: 'btn btn-primary btn-sm adm-search-btn', type: 'submit', text: label }),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = readId(input);
    if (!id) {
      toast('Enter a valid Telegram ID', 'error');
      input.focus();
      return;
    }
    onSubmit(id);
  });
  return { form, input };
}

function fieldLabel(text, required = false) {
  return el('label', {
    class: 'adm-field-label',
    text: required ? `${text} *` : text,
  });
}

function confirmAction({
  title,
  body,
  confirmText = 'Confirm',
  danger = false,
  reasonLabel = 'Reason (optional)',
  requireReason = false,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const reason = el('textarea', {
      class: 'adm-reason',
      rows: '3',
      maxlength: '300',
      placeholder: requireReason ? 'Why is this action needed?' : 'Add a note for the audit log',
    });
    const error = el('p', {
      class: 'adm-sheet-error',
      hidden: '',
      text: 'A reason is required for this action.',
    });
    const cancel = el('button', {
      class: 'btn btn-ghost grow',
      type: 'button',
      text: 'Cancel',
      onclick: () => { ov.close(); finish(null); },
    });
    const ok = el('button', {
      class: `btn grow ${danger ? 'btn-danger' : 'btn-primary'}`,
      type: 'button',
      text: confirmText,
      onclick: () => {
        const value = reason.value.trim();
        if (requireReason && !value) {
          error.hidden = false;
          reason.focus();
          return;
        }
        finish({ reason: value });
        ov.close();
      },
    });
    const bodyEl = typeof body === 'string'
      ? el('p', { class: 'sheet-sub', text: body })
      : el('div', { class: 'sheet-sub' }, body);
    const content = el('div', { class: 'adm-sheet' },
      el('div', { class: 'sheet-title', text: title }),
      bodyEl,
      fieldLabel('Reason', requireReason),
      reason,
      error,
      el('div', { class: 'row mt-16' }, cancel, ok),
    );
    const ov = openSheet(content, { onClose: () => finish(null) });
    if (!ov) { finish(null); return; }
  });
}

async function runAction(button, task, successMessage) {
  if (button?.disabled) return null;
  if (button) button.disabled = true;
  try {
    const result = await task();
    haptic();
    toast(result?.duplicate ? 'Already completed' : successMessage, 'success');
    return result ?? { ok: true };
  } catch (err) {
    toast(err?.message || 'Action failed', 'error');
    return null;
  } finally {
    if (button) button.disabled = false;
  }
}

function actionButton(label, kind, onClick, iconName = null, disabled = false) {
  return el('button', {
    class: `btn btn-sm ${kind}`,
    type: 'button',
    disabled: disabled ? '' : null,
    onclick: onClick,
  },
    iconName ? icon(iconName) : null,
    label,
  );
}

export async function render(container, _params, query = {}) {
  const page = el('div', { class: 'adm-page' });
  container.append(subBar(), page);
  page.append(loadingBox('Checking access…'));

  let access;
  try {
    access = await api.get('/admin/access', undefined, { timeout: 15000 });
  } catch (err) {
    page.innerHTML = '';
    if (err?.status === 403) {
      page.append(emptyState(
        'lock',
        'Admin access required',
        'This area is limited to the Owner, Admins and Moderators.',
      ));
    } else {
      page.append(errorBlock(err, () => render(container, _params, query)));
    }
    return;
  }

  const permissions = new Set(access.permissions || []);
  const can = (permission) => permissions.has(permission);
  const allowed = TABS.filter((tab) => can(tab.perm));
  if (!allowed.length) {
    page.innerHTML = '';
    page.append(emptyState('lock', 'No admin tools', 'Your role has no panel permissions.'));
    return;
  }

  let active = String(query.tab || '');
  if (!allowed.some((tab) => tab.id === active)) active = allowed[0].id;
  let switchTab = () => {};
  let pendingHaremId = null;

  page.innerHTML = '';
  const tabsRow = el('div', { class: 'adm-tabs', role: 'tablist' });
  const body = el('div', { class: 'adm-body' });

  page.append(
    el('div', { class: 'adm-topline' },
      el('div', { class: 'adm-topline-copy' },
        el('span', { class: 'adm-kicker', text: 'Signed in as' }),
        el('span', { class: 'adm-id', text: store.me?.user_id ? `#${store.me.user_id}` : '' }),
      ),
      roleChip(access.role, access.role_label),
    ),
    tabsRow,
    body,
  );

  const tabButtons = new Map();
  allowed.forEach((tab) => {
    const btn = el('button', {
      class: 'adm-tab',
      type: 'button',
      role: 'tab',
      'aria-selected': 'false',
      onclick: () => { haptic(); switchTab(tab.id); },
    },
      icon(tab.icon),
      el('span', { text: tab.label }),
    );
    tabButtons.set(tab.id, btn);
    tabsRow.append(btn);
  });

  const loaders = {
    dashboard: loadDashboard,
    users: loadUsers,
    harem: loadHarem,
    premium: loadPremium,
    tasks: loadTasks,
    reports: loadReports,
    admins: loadAdmins,
    logs: loadLogs,
  };

  switchTab = (id) => {
    const tab = allowed.find((item) => item.id === id) || allowed[0];
    active = tab.id;
    tabButtons.forEach((btn, key) => {
      const selected = key === active;
      btn.classList.toggle('active', selected);
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
    body.innerHTML = '';
    const loader = loaders[tab.id];
    if (!loader) return;
    const host = el('div', { class: 'adm-tab-body' });
    body.append(host);
    loader(host, {
      access,
      can,
      switchTab,
      get pendingHaremId() { return pendingHaremId; },
      setPendingHarem(id) { pendingHaremId = id; },
      clearPendingHarem() { pendingHaremId = null; },
    });
  };

  switchTab(active);
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
async function loadDashboard(host, ctx) {
  const stats = el('div', { class: 'adm-stats' });
  const meta = el('p', { class: 'adm-note', text: 'Live counts from the database.' });
  const refresh = actionButton('Refresh', 'btn-ghost', () => load(), 'refresh-cw');
  host.append(card('Overview', null, stats, meta,
    el('div', { class: 'adm-actions' }, refresh)));

  async function load() {
    refresh.disabled = true;
    stats.innerHTML = '';
    stats.append(
      el('div', { class: 'adm-stat skeleton', style: 'height:88px' }),
      el('div', { class: 'adm-stat skeleton', style: 'height:88px' }),
      el('div', { class: 'adm-stat skeleton', style: 'height:88px' }),
    );
    try {
      const data = await api.get('/admin/dashboard');
      stats.innerHTML = '';
      stats.append(
        statTile('Total users', data.total_users, 'Registered', 'users', null),
        statTile('Premium', data.premium_users, 'Active now', 'star', null),
        statTile('Reports', data.pending_reports, 'Pending review', 'globe',
          ctx.can(PERM.reports) ? () => ctx.switchTab('reports') : null),
      );
      meta.textContent = `Updated ${fmtDateTime(data.generated_at)}`;
    } catch (err) {
      stats.innerHTML = '';
      stats.append(errorBlock(err, load));
    } finally {
      refresh.disabled = false;
    }
  }

  load();
}

function statTile(label, value, sub, iconName, onClick) {
  const node = onClick ? el('button', {
    class: 'adm-stat adm-stat-btn',
    type: 'button',
    onclick: onClick,
  }) : el('div', { class: 'adm-stat' });
  node.append(
    el('span', { class: 'adm-stat-ic' }, icon(iconName)),
    el('span', { class: 'adm-stat-value', text: fmt(value) }),
    el('span', { class: 'adm-stat-label', text: label }),
    el('span', { class: 'adm-stat-sub', text: sub }),
  );
  return node;
}

// ---------------------------------------------------------------------------
// Users / bans
// ---------------------------------------------------------------------------
async function loadUsers(host, ctx) {
  const result = el('div', { class: 'adm-result' });
  const search = searchForm({
    placeholder: 'Telegram ID',
    label: 'Find',
    onSubmit: (id) => lookup(id),
  });
  host.append(card('Find a user', 'Exact Telegram ID only. Roles and bans are checked on the server.',
    search.form, result));

  async function lookup(id) {
    result.innerHTML = '';
    result.append(loadingBox('Loading user…'));
    try {
      const user = await api.get(`/admin/users/${id}`);
      result.innerHTML = '';
      result.append(renderUser(user, ctx));
    } catch (err) {
      result.innerHTML = '';
      result.append(errorBlock(err, () => lookup(id)));
    }
  }

}

function renderUser(user, ctx) {
  const self = Number(store.me?.user_id) === Number(user.telegram_id);
  const owner = user.role === 'owner';
  const staff = !!user.role;
  const canAct = !self && !owner && (ctx.access.role === 'owner' || !staff);
  const premium = user.premium || {};
  const harem = user.harem || {};
  const actionHost = el('div', { class: 'adm-actions' });

  const banLabel = user.banned ? 'Unban user' : 'Ban user';
  const banBtn = actionButton(banLabel, user.banned ? 'btn-success' : 'btn-danger', async () => {
    const answer = await confirmAction({
      title: user.banned ? 'Unban this user?' : 'Ban this user?',
      body: el('div', {},
        el('p', { text: `${user.name || 'This user'} (#${user.telegram_id}) will ${user.banned ? 'regain access to the app' : 'be blocked on every authenticated request'}.` }),
        el('p', { class: 'adm-warn', text: user.banned ? 'The existing ban reason will stay in the audit log.' : 'Banning does not delete their Harem, coins or Premium.' }),
      ),
      confirmText: banLabel,
      danger: !user.banned,
      reasonLabel: 'Reason (optional)',
    });
    if (!answer) return;
    const path = `/admin/users/${user.telegram_id}/${user.banned ? 'unban' : 'ban'}`;
    const ok = await runAction(banBtn, () => api.post(path, {
      reason: answer.reason,
      request_id: newRequestId(),
    }), user.banned ? 'User unbanned' : 'User banned');
    if (ok) {
      const fresh = await api.get(`/admin/users/${user.telegram_id}`).catch(() => null);
      if (fresh) {
        const holder = banBtn.closest('.adm-result');
        if (holder) {
          holder.innerHTML = '';
          holder.append(renderUser(fresh, ctx));
        }
      }
    }
  }, user.banned ? 'unlock' : 'lock', !canAct);

  if (ctx.can(PERM.harem)) {
    actionHost.append(actionButton('Manage Harem', 'btn-ghost', () => {
      ctx.setPendingHarem?.(user.telegram_id);
      ctx.switchTab('harem');
    }, 'heart'));
  }

  if (canAct) actionHost.append(banBtn);

  return el('article', { class: 'adm-user-card' },
    el('div', { class: 'adm-user-head' },
      avatarEl(user.name || `Player ${user.telegram_id}`, user.photo_url, 44),
      el('div', { class: 'adm-user-copy' },
        el('div', { class: 'adm-user-name', text: user.name || `Player ${user.telegram_id}` }),
        el('div', { class: 'adm-user-sub', text: `${user.username ? '@' + user.username : 'No username'} · #${user.telegram_id}` }),
        el('div', { class: 'adm-chips' },
          roleChip(user.role, user.role_label),
          user.banned ? chip('Banned', 'danger') : chip('Active', 'ok'),
          premium.active ? chip('Premium', 'gold') : chip('No Premium', 'muted'),
        ),
      ),
    ),
    infoGrid([
      ['Registered', user.registered ? 'Yes' : 'Not in Mini App'],
      ['Coins', fmt(user.coins)],
      ['Joined', fmtDate(user.created_at)],
      ['Harem', `${fmt(harem.characters)} characters · ${fmt(harem.copies)} copies`],
      ['Premium source', premium.source_label || '—'],
      ['Premium expires', premium.active ? fmtDate(premium.expires_at) : (premium.state || 'inactive')],
    ]),
    user.banned ? el('div', { class: 'adm-callout danger' },
      el('b', { text: 'Ban reason: ' }),
      el('span', { text: user.ban_reason || 'No reason recorded' }),
      el('span', { class: 'adm-callout-meta', text: user.banned_at ? ` · ${fmtDateTime(user.banned_at)}` : '' }),
    ) : null,
    self ? el('p', { class: 'adm-note', text: 'This is your own account.' }) : null,
    owner ? el('p', { class: 'adm-note', text: 'Owner accounts are deployment-level and cannot be changed here.' }) : null,
    !canAct && !self && !owner ? el('p', { class: 'adm-note', text: 'Only the Owner can act on another staff member.' }) : null,
    actionHost,
  );
}

// ---------------------------------------------------------------------------
// Harem
// ---------------------------------------------------------------------------
async function loadHarem(host, ctx) {
  const result = el('div', { class: 'adm-result' });
  const search = searchForm({
    placeholder: 'Telegram ID',
    label: 'Load',
    value: ctx.pendingHaremId || '',
    onSubmit: (id) => lookup(id),
  });
  host.append(card('Harem management', 'Preview the exact count before deleting. Active locks, auctions and trades block deletion.',
    search.form, result));

  let summary = null;

  async function lookup(id) {
    ctx.clearPendingHarem?.();
    result.innerHTML = '';
    result.append(loadingBox('Loading collection…'));
    try {
      summary = await api.get(`/admin/users/${id}/harem`);
      result.innerHTML = '';
      result.append(renderSummary(summary));
    } catch (err) {
      summary = null;
      result.innerHTML = '';
      result.append(errorBlock(err, () => lookup(id)));
    }
  }

  function renderSummary(data) {
    const empty = !data.characters;
    const blocked = !!data.blocked || empty;
    const deleteBtn = actionButton('Delete Harem', 'btn-danger', async () => {
      const answer = await confirmAction({
        title: 'Delete this entire Harem?',
        body: el('div', {},
          el('p', {}, 'This removes ', el('b', { text: `${fmt(data.characters)} characters` }),
            ` (${fmt(data.copies)} copies) from Telegram ID `, el('b', { text: String(data.telegram_id) }), '.'),
          el('p', { class: 'adm-warn', text: 'Pinned characters are cleared too. This cannot be undone.' }),
        ),
        confirmText: 'Delete Harem',
        danger: true,
        reasonLabel: 'Reason (required)',
        requireReason: true,
      });
      if (!answer) return;
      const ok = await runAction(deleteBtn, () => api.post(
        `/admin/users/${data.telegram_id}/harem/delete`,
        {
          confirm: true,
          expected_characters: data.characters,
          reason: answer.reason,
          request_id: newRequestId(),
        },
      ), `Harem deleted (${fmt(data.characters)} characters)`);
      if (ok) lookup(data.telegram_id);
    }, 'trash', blocked);

    return el('article', { class: 'adm-user-card' },
      el('div', { class: 'adm-user-head' },
        el('div', { class: 'adm-user-copy' },
          el('div', { class: 'adm-user-name', text: `Telegram #${data.telegram_id}` }),
          el('div', { class: 'adm-user-sub', text: empty ? 'No characters owned' : 'Review before deleting' }),
        ),
      ),
      el('div', { class: 'adm-mini-stats' },
        miniStat('Characters', data.characters),
        miniStat('Copies', data.copies),
        miniStat('Pinned', data.pinned),
      ),
      data.blocked ? el('div', { class: 'adm-callout danger' },
        el('b', { text: 'Deletion is blocked. ' }),
        el('span', {
          text: `${data.active_locks} active locks · ${data.active_auctions} active auctions · ${data.pending_trades} pending trades. Resolve them first.`,
        }),
      ) : empty ? el('p', { class: 'adm-note', text: 'This user has no characters to delete.' })
        : el('p', { class: 'adm-note', text: 'No active locks or trades. Deletion will clear ownership only for this user.' }),
      el('div', { class: 'adm-actions' }, deleteBtn),
    );
  }

  if (ctx.pendingHaremId) lookup(ctx.pendingHaremId);
}

function miniStat(label, value) {
  return el('div', { class: 'adm-mini-stat' },
    el('span', { class: 'adm-mini-value', text: fmt(value) }),
    el('span', { class: 'adm-mini-label', text: label }),
  );
}

// ---------------------------------------------------------------------------
// Premium
// ---------------------------------------------------------------------------
async function loadPremium(host, ctx) {
  const list = el('div', { class: 'adm-list' });
  const meta = el('p', { class: 'adm-note', text: '' });
  let page = 1;
  let total = 0;
  let items = [];
  let searchId = null;
  let seq = 0;

  const search = searchForm({
    placeholder: 'Telegram ID',
    label: 'Find',
    onSubmit: (id) => {
      searchId = id;
      page = 1;
      load(true);
    },
  });
  const grantBtn = actionButton('Grant Premium', 'btn-primary', () => openGrantSheet(searchId, () => load(true)), 'plus');
  const clearSearch = actionButton('Show all', 'btn-ghost', () => {
    search.input.value = '';
    searchId = null;
    page = 1;
    load(true);
  }, 'refresh-cw');
  if (!ctx.can(PERM.premiumGrant)) grantBtn.hidden = true;

  host.append(card('Premium management', 'Manual grants extend from the current expiry. Payment history is never deleted.', search.form,
    el('div', { class: 'adm-actions' }, grantBtn, clearSearch)),
  card('Premium users', null, list, meta));

  async function load(reset = false) {
    const token = ++seq;
    if (reset) {
      items = [];
      page = 1;
      list.innerHTML = '';
      list.append(loadingBox('Loading Premium users…'));
    }
    try {
      const data = await api.get('/admin/premium', {
        page,
        limit: 20,
        telegram_id: searchId || undefined,
      });
      if (token !== seq) return;
      total = data.total || 0;
      if (reset) {
        items = [];
        list.innerHTML = '';
      }
      const incoming = data.items || [];
      items = items.concat(incoming);
      if (reset) {
        if (!items.length) {
          list.append(emptyState('star', 'No Premium users', 'No active or historical Premium records match this search.'));
          meta.textContent = '';
          return;
        }
        renderList();
      } else {
        renderList();
      }
    } catch (err) {
      if (token !== seq) return;
      list.innerHTML = '';
      list.append(errorBlock(err, () => load(true)));
    }
  }

  function renderList() {
    list.innerHTML = '';
    items.forEach((item) => list.append(premiumRow(item, ctx, () => load(true))));
    meta.textContent = `${fmt(items.length)} of ${fmt(total)} records`;
    if (items.length < total) {
      list.append(el('button', {
        class: 'btn btn-ghost btn-sm',
        type: 'button',
        style: 'width:100%;margin-top:8px',
        text: 'Load more',
        onclick: () => { page += 1; load(false); },
      }));
    }
  }

  load(true);
}

function premiumRow(item, ctx, reload) {
  const active = !!item.active;
  const revokeBtn = active && ctx.can(PERM.premiumRevoke)
    ? actionButton('Revoke', 'btn-danger', async () => {
      const answer = await confirmAction({
        title: 'Revoke Premium?',
        body: el('div', {},
          el('p', {}, `${item.name || 'This user'} (#${item.telegram_id}) loses Premium access immediately.`),
          el('p', { class: 'adm-note', text: `Source: ${item.source_label || '—'} · Expiry: ${fmtDate(item.expires_at)}` }),
          el('p', { class: 'adm-warn', text: 'Stars payments and order history are preserved. No refund is issued automatically.' }),
        ),
        confirmText: 'Revoke Premium',
        danger: true,
        reasonLabel: 'Reason (optional)',
      });
      if (!answer) return;
      const ok = await runAction(revokeBtn, () => api.post('/admin/premium/revoke', {
        telegram_id: item.telegram_id,
        reason: answer.reason,
        request_id: newRequestId(),
      }), 'Premium revoked');
      if (ok) reload();
    }, 'x') : null;

  return el('article', { class: 'adm-list-row' },
    avatarEl(item.name || `Player ${item.telegram_id}`, null, 36),
    el('div', { class: 'adm-list-copy' },
      el('div', { class: 'adm-list-title', text: item.name || `Player ${item.telegram_id}` }),
      el('div', { class: 'adm-list-sub', text: `#${item.telegram_id}${item.username ? ' · @' + item.username : ''}` }),
      el('div', { class: 'adm-chips' },
        chip(item.state || 'inactive', premiumKind(item.state)),
        chip(item.source_label || 'Unknown source', 'muted'),
      ),
      el('div', { class: 'adm-small', text: `Since ${fmtDate(item.since)} · Expires ${fmtDate(item.expires_at)}` }),
      item.granted_by ? el('div', { class: 'adm-small', text: `Granted by #${item.granted_by}${item.grant_reason ? ' · ' + item.grant_reason : ''}` }) : null,
      item.revoke_reason ? el('div', { class: 'adm-small', text: `Revoked: ${item.revoke_reason}` }) : null,
    ),
    revokeBtn,
  );
}

function openGrantSheet(prefillId, onDone) {
  const idField = idInput({ value: prefillId || '', placeholder: 'Telegram ID' });
  const days = el('select', { class: 'adm-select' },
    el('option', { value: '30', text: '30 days' }),
    el('option', { value: '90', text: '90 days' }),
  );
  const reason = el('textarea', {
    class: 'adm-reason',
    rows: '2',
    maxlength: '300',
    placeholder: 'Reason (optional)',
  });
  const error = el('p', { class: 'adm-sheet-error', hidden: '' });
  const cancel = el('button', {
    class: 'btn btn-ghost grow',
    type: 'button',
    text: 'Cancel',
    onclick: () => ov.close(),
  });
  const submit = el('button', {
    class: 'btn btn-primary grow',
    type: 'button',
    text: 'Grant Premium',
  });
  const content = el('div', { class: 'adm-sheet' },
    el('div', { class: 'sheet-title', text: 'Grant Premium' }),
    el('p', { class: 'sheet-sub', text: 'The grant is attributed to you in the audit log. An active subscription is extended from its current expiry.' }),
    fieldLabel('Telegram ID', true),
    idField,
    fieldLabel('Duration'),
    days,
    fieldLabel('Reason'),
    reason,
    error,
    el('div', { class: 'row mt-16' }, cancel, submit),
  );
  const ov = openSheet(content, {});
  if (!ov) return;

  submit.onclick = async () => {
    const id = readId(idField);
    if (!id) {
      error.textContent = 'Enter a valid Telegram ID.';
      error.hidden = false;
      idField.focus();
      return;
    }
    error.hidden = true;
    submit.disabled = true;
    const label = submit.textContent;
    submit.textContent = 'Granting…';
    try {
      const res = await api.post('/admin/premium/grant', {
        telegram_id: id,
        days: Number(days.value),
        reason: reason.value.trim(),
        request_id: newRequestId(),
      });
      haptic();
      toast(res?.duplicate ? 'Already granted' : `Premium granted for ${days.value} days`, 'success');
      ov.close();
      onDone?.();
    } catch (err) {
      error.textContent = err?.message || 'Could not grant Premium.';
      error.hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = label;
    }
  };
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
async function loadReports(host, ctx) {
  const FILTERS = [
    ['pending', 'Pending'],
    ['resolved', 'Resolved'],
    ['dismissed', 'Dismissed'],
    ['all', 'All'],
  ];
  let filter = 'pending';
  let page = 1;
  let total = 0;
  let loadingMore = false;
  let seq = 0;

  const chips = el('div', { class: 'chips-row adm-report-filters' });
  const pendingChip = el('span', { class: 'adm-chip-count', text: '' });
  const list = el('div', { class: 'adm-list' });
  const meta = el('p', { class: 'adm-note', text: '' });

  FILTERS.forEach(([value, label]) => {
    const btn = el('button', {
      class: `chip${value === filter ? ' active' : ''}`,
      type: 'button',
      text: label,
      onclick: () => {
        filter = value;
        page = 1;
        chips.querySelectorAll('.chip').forEach((node) => node.classList.remove('active'));
        btn.classList.add('active');
        load(true);
      },
    });
    if (value === 'pending') btn.append(pendingChip);
    chips.append(btn);
  });

  host.append(
    card('Global Chat reports', 'Reports are deduplicated. Resolved history is kept.',
      chips, list, meta),
  );

  async function load(reset = false) {
    const token = ++seq;
    if (reset) {
      page = 1;
      list.innerHTML = '';
      list.append(loadingBox('Loading reports…'));
    }
    try {
      const data = await api.get('/admin/reports', {
        status: filter,
        page,
        limit: 20,
      });
      if (token !== seq) return;
      total = data.total || 0;
      pendingChip.textContent = data.pending ? String(data.pending) : '';
      if (reset) list.innerHTML = '';
      const items = data.items || [];
      if (reset && !items.length) {
        list.append(emptyState('globe', 'No reports', 'Nothing needs attention in this filter.'));
        meta.textContent = '';
        return;
      }
      list.querySelectorAll('.adm-load-more').forEach((node) => node.remove());
      items.forEach((report) => list.append(reportCard(report, ctx, () => load(true))));
      const shown = list.querySelectorAll('.adm-report').length;
      meta.textContent = `${fmt(shown)} of ${fmt(total)} reports`;
      if (shown < total) {
        list.append(el('button', {
          class: 'btn btn-ghost btn-sm adm-load-more',
          type: 'button',
          style: 'width:100%;margin-top:8px',
          text: loadingMore ? 'Loading…' : 'Load more',
          disabled: loadingMore ? '' : null,
          onclick: async () => {
            if (loadingMore) return;
            loadingMore = true;
            page += 1;
            await load(false);
            loadingMore = false;
          },
        }));
      }
    } catch (err) {
      if (token !== seq) return;
      list.innerHTML = '';
      list.append(errorBlock(err, () => load(true)));
    }
  }

  load(true);
}

function reportCard(report, ctx, reload) {
  const message = report.message || {};
  const sender = report.sender || {};
  const reporter = report.reporter || {};
  const pending = report.status === 'pending';
  const reasonText = report.reason || 'No reason given';
  const actions = el('div', { class: 'adm-actions' });

  if (pending && ctx.can(PERM.moderate)) {
    const deleteBtn = actionButton('Delete message', 'btn-danger', async () => {
      const answer = await confirmAction({
        title: 'Delete the reported message?',
        body: el('div', {},
          el('p', { text: `The message from ${sender.name || 'this user'} will be removed from Global Chat.` }),
          message.text ? el('p', { class: 'adm-quote', text: message.text }) : null,
          el('p', { class: 'adm-note', text: 'All pending reports for this message are resolved together.' }),
        ),
        confirmText: 'Delete message',
        danger: true,
      });
      if (!answer) return;
      const ok = await runAction(deleteBtn, () => api.post(
        `/admin/reports/${report.id}/delete-message`,
        { reason: answer.reason, request_id: newRequestId() },
      ), 'Message deleted');
      if (ok) reload();
    }, 'trash', !!message.deleted);

    const banBtn = actionButton('Ban sender', 'btn-danger', async () => {
      const answer = await confirmAction({
        title: 'Ban the sender?',
        body: el('div', {},
          el('p', { text: `${sender.name || 'This user'} (#${sender.telegram_id || 'unknown'}) will be suspended immediately.` }),
          message.text ? el('p', { class: 'adm-quote', text: message.text }) : null,
        ),
        confirmText: 'Ban sender',
        danger: true,
        reasonLabel: 'Reason (optional)',
      });
      if (!answer) return;
      const ok = await runAction(banBtn, () => api.post(
        `/admin/reports/${report.id}/ban-sender`,
        { reason: answer.reason, request_id: newRequestId() },
      ), 'Sender banned');
      if (ok) reload();
    }, 'lock');

    const dismissBtn = actionButton('Dismiss', 'btn-ghost', async () => {
      const answer = await confirmAction({
        title: 'Dismiss this report?',
        body: el('p', { text: 'The report closes without changing the message or the sender.' }),
        confirmText: 'Dismiss report',
      });
      if (!answer) return;
      const ok = await runAction(dismissBtn, () => api.post(
        `/admin/reports/${report.id}/dismiss`,
        { reason: answer.reason, request_id: newRequestId() },
      ), 'Report dismissed');
      if (ok) reload();
    }, 'check');

    actions.append(deleteBtn, banBtn, dismissBtn);
  }

  const context = Array.isArray(report.context) ? report.context : [];
  const contextHost = el('div', { class: 'adm-context', hidden: '' });
  context.forEach((line) => {
    contextHost.append(el('div', { class: `adm-ctx-line${line.is_reported ? ' reported' : ''}` },
      el('span', { class: 'adm-ctx-name', text: line.name || `Player ${line.user_id || ''}` }),
      el('span', { class: 'adm-ctx-text', text: line.deleted ? '[deleted]' : (line.message_type === 'sticker' ? '[sticker]' : (line.text || '[empty]')) }),
      line.is_reported ? el('span', { class: 'adm-ctx-mark', text: 'reported' }) : null,
    ));
  });

  const contextBtn = context.length ? el('button', {
    class: 'adm-link',
    type: 'button',
    text: `Show context (${context.length})`,
    onclick: () => {
      contextHost.hidden = !contextHost.hidden;
      contextBtn.textContent = contextHost.hidden
        ? `Show context (${context.length})`
        : 'Hide context';
    },
  }) : null;

  return el('article', { class: 'adm-report' },
    el('div', { class: 'adm-report-head' },
      avatarEl(sender.name || '?', null, 34),
      el('div', { class: 'adm-report-copy' },
        el('div', { class: 'adm-list-title', text: sender.name || `Player ${sender.telegram_id || ''}` }),
        el('div', { class: 'adm-list-sub', text: `#${sender.telegram_id || '—'}${sender.username ? ' · @' + sender.username : ''}` }),
      ),
      chip(pending ? 'Pending' : (report.status || ''), pending ? 'warn' : 'muted'),
    ),
    el('div', { class: 'adm-report-meta', text: `Reported by ${reporter.name || '—'}${reporter.username ? ' (@' + reporter.username + ')' : ''} · ${timeAgo(report.created_at)}` }),
    el('div', { class: 'adm-report-reason' },
      el('span', { class: 'adm-label', text: 'Reason ' }),
      reasonText,
    ),
    el('div', { class: `adm-message${message.deleted ? ' deleted' : ''}` },
      message.message_type === 'sticker'
        ? el('span', { class: 'adm-sticker', text: message.deleted ? '[sticker deleted]' : '[sticker]' })
        : el('span', { text: message.text || (message.deleted ? '[message deleted]' : '[empty message]') }),
      message.deleted ? el('span', { class: 'adm-deleted', text: 'Deleted' }) : null,
    ),
    el('div', { class: 'adm-report-meta', text: `Message ${fmtDateTime(message.created_at)}` }),
    contextBtn,
    contextHost,
    actions,
    (report.status !== 'pending' && (report.handled_at || report.handling_reason)) ? el('div', { class: 'adm-small' },
      `Handled ${report.handled_at ? fmtDateTime(report.handled_at) : ''}${report.handling_reason ? ' · ' + report.handling_reason : ''}`,
    ) : null,
  );
}

// ---------------------------------------------------------------------------
// Admins
// ---------------------------------------------------------------------------
async function loadAdmins(host, ctx) {
  const list = el('div', { class: 'adm-list' });
  const manage = ctx.can(PERM.manageAdmins);
  const promote = manage ? actionButton('Promote staff', 'btn-primary', () => openPromoteSheet(() => load()), 'user-plus') : null;

  host.append(card('Staff', 'Owner is deployment-level and cannot be changed from the panel.',
    manage ? el('div', { class: 'adm-actions' }, promote) : null,
    list,
  ));

  async function load() {
    list.innerHTML = '';
    list.append(loadingBox('Loading staff…'));
    try {
      const data = await api.get('/admin/admins');
      list.innerHTML = '';
      (data.items || []).forEach((row) => list.append(adminRow(row, ctx, load)));
    } catch (err) {
      list.innerHTML = '';
      list.append(errorBlock(err, load));
    }
  }

  load();
}

function adminRow(row, ctx, reload) {
  const owner = row.role === 'owner';
  const self = Number(store.me?.user_id) === Number(row.telegram_id);
  const remove = !owner && !self && ctx.can(PERM.manageAdmins)
    ? actionButton('Remove', 'btn-danger', async () => {
      const answer = await confirmAction({
        title: 'Remove this staff member?',
        body: el('div', {},
          el('p', { text: `${row.name || 'This user'} (#${row.telegram_id}) loses the ${row.role_label || row.role} role immediately.` }),
          el('p', { class: 'adm-note', text: 'Their account, collection and Premium are not changed.' }),
        ),
        confirmText: 'Remove role',
        danger: true,
        reasonLabel: 'Reason (optional)',
      });
      if (!answer) return;
      const ok = await runAction(remove, () => api.post(
        `/admin/admins/${row.telegram_id}/remove`,
        { reason: answer.reason, request_id: newRequestId() },
      ), 'Staff role removed');
      if (ok) reload();
    }, 'x') : null;

  return el('article', { class: 'adm-list-row' },
    avatarEl(row.name || `Player ${row.telegram_id}`, null, 36),
    el('div', { class: 'adm-list-copy' },
      el('div', { class: 'adm-list-title', text: row.name || `Player ${row.telegram_id}` }),
      el('div', { class: 'adm-list-sub', text: `#${row.telegram_id}${row.username ? ' · @' + row.username : ''}` }),
      el('div', { class: 'adm-chips' },
        roleChip(row.role, row.role_label),
        chip(row.source === 'deployment' ? 'Deployment' : 'Panel', 'muted'),
        self ? chip('You', 'accent') : null,
      ),
      row.granted_by ? el('div', { class: 'adm-small', text: `Granted by #${row.granted_by}${row.granted_at ? ' · ' + fmtDate(row.granted_at) : ''}` }) : null,
    ),
    remove,
  );
}

function openPromoteSheet(onDone) {
  const idField = idInput({ placeholder: 'Telegram ID' });
  const role = el('select', { class: 'adm-select' },
    el('option', { value: 'moderator', text: 'Moderator — reports only' }),
    el('option', { value: 'admin', text: 'Admin — users, Harem, Premium, reports' }),
  );
  const reason = el('textarea', {
    class: 'adm-reason',
    rows: '2',
    maxlength: '300',
    placeholder: 'Reason (optional)',
  });
  const error = el('p', { class: 'adm-sheet-error', hidden: '' });
  const cancel = el('button', {
    class: 'btn btn-ghost grow',
    type: 'button',
    text: 'Cancel',
    onclick: () => ov.close(),
  });
  const submit = el('button', {
    class: 'btn btn-primary grow',
    type: 'button',
    text: 'Promote',
  });
  const content = el('div', { class: 'adm-sheet' },
    el('div', { class: 'sheet-title', text: 'Promote staff' }),
    el('p', { class: 'sheet-sub', text: 'Admin and Moderator roles are stored in the database and re-checked on every request.' }),
    fieldLabel('Telegram ID', true),
    idField,
    fieldLabel('Role'),
    role,
    fieldLabel('Reason'),
    reason,
    error,
    el('div', { class: 'row mt-16' }, cancel, submit),
  );
  const ov = openSheet(content, {});
  if (!ov) return;

  submit.onclick = async () => {
    const id = readId(idField);
    if (!id) {
      error.textContent = 'Enter a valid Telegram ID.';
      error.hidden = false;
      idField.focus();
      return;
    }
    if (Number(store.me?.user_id) === id) {
      error.textContent = 'You cannot change your own role.';
      error.hidden = false;
      return;
    }
    error.hidden = true;
    submit.disabled = true;
    const label = submit.textContent;
    submit.textContent = 'Promoting…';
    try {
      const res = await api.post('/admin/admins/promote', {
        telegram_id: id,
        role: role.value,
        reason: reason.value.trim(),
        request_id: newRequestId(),
      });
      haptic();
      toast(res?.duplicate ? 'Already promoted' : 'Staff role updated', 'success');
      ov.close();
      onDone?.();
    } catch (err) {
      error.textContent = err?.message || 'Could not promote this user.';
      error.hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = label;
    }
  };
}

// ---------------------------------------------------------------------------
// Immutable logs
// ---------------------------------------------------------------------------
async function loadLogs(host, ctx) {
  let page = 1;
  let total = 0;
  let action = '';
  let seq = 0;
  const list = el('div', { class: 'adm-list' });
  const meta = el('p', { class: 'adm-note', text: '' });
  const filter = el('select', { class: 'adm-select adm-log-filter' },
    el('option', { value: '', text: 'All actions' }),
    ...Object.entries(ACTION_LABELS).map(([value, label]) =>
      el('option', { value, text: label })),
  );
  filter.addEventListener('change', () => {
    action = filter.value;
    page = 1;
    load(true);
  });

  host.append(card('Activity log', 'Append-only records of every privileged write.',
    filter, list, meta));

  async function load(reset = false) {
    const token = ++seq;
    if (reset) {
      page = 1;
      list.innerHTML = '';
      list.append(loadingBox('Loading activity…'));
    }
    try {
      const data = await api.get('/admin/logs', {
        page,
        limit: 30,
        action: action || undefined,
      });
      if (token !== seq) return;
      total = data.total || 0;
      if (reset) list.innerHTML = '';
      const items = data.items || [];
      if (reset && !items.length) {
        list.append(emptyState('list', 'No activity yet', 'Privileged actions will appear here.'));
        meta.textContent = '';
        return;
      }
      list.querySelectorAll('.adm-load-more').forEach((node) => node.remove());
      items.forEach((row) => list.append(logRow(row)));
      const shown = list.querySelectorAll('.adm-log').length;
      meta.textContent = `${fmt(shown)} of ${fmt(total)} entries`;
      if (shown < total) {
        list.append(el('button', {
          class: 'btn btn-ghost btn-sm adm-load-more',
          type: 'button',
          style: 'width:100%;margin-top:8px',
          text: 'Load more',
          onclick: () => { page += 1; load(false); },
        }));
      }
    } catch (err) {
      if (token !== seq) return;
      list.innerHTML = '';
      list.append(errorBlock(err, () => load(true)));
    }
  }

  load(true);
}

function logRow(row) {
  const result = row.result || 'pending';
  const resultKind = result === 'success' ? 'ok' : result === 'failed' ? 'danger' : 'warn';
  const meta = row.meta && Object.keys(row.meta).length
    ? JSON.stringify(row.meta, null, 2) : '';
  return el('article', { class: 'adm-log' },
    el('div', { class: 'adm-log-head' },
      el('b', { class: 'adm-log-action', text: ACTION_LABELS[row.action] || row.action || 'Unknown action' }),
      chip(result, resultKind),
    ),
    el('div', { class: 'adm-log-line' },
      el('span', { text: `Admin #${row.admin_id ?? '—'}` }),
      row.admin_role ? el('span', { text: row.admin_role }) : null,
      row.target_id ? el('span', { text: `Target #${row.target_id}` }) : null,
      el('span', { text: fmtDateTime(row.created_at) }),
    ),
    row.reason ? el('div', { class: 'adm-log-reason', text: row.reason }) : null,
    row.error ? el('div', { class: 'adm-log-error', text: row.error }) : null,
    meta ? el('details', { class: 'adm-log-details' },
      el('summary', { text: 'Result details' }),
      el('pre', { class: 'adm-log-json', text: meta }),
    ) : null,
  );
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------
const TASK_TYPE_OPTIONS = [
  ['join_channel', 'Join channel'],
  ['join_group', 'Join group'],
  ['daily_spin', 'Daily spin'],
  ['bio_link', 'Bio link'],
  ['react_group_post', 'React to group post'],
  ['react_post', 'React to post (unverifiable)'],
  ['open_link', 'Open link (unverifiable)'],
  ['invite_friend', 'Invite friend'],
];

const TASK_TYPE_LABELS = Object.fromEntries(TASK_TYPE_OPTIONS);

async function loadTasks(host, ctx) {
  const list = el('div', { class: 'adm-list' });
  const summary = el('div', { class: 'adm-stats' });
  const meta = el('p', { class: 'adm-note' });
  const manage = ctx.can(PERM.tasksManage);
  const create = manage ? actionButton('New task', 'btn-primary', () => openTaskForm(null, () => load()), 'plus') : null;
  const activity = actionButton('Activity', 'btn-ghost', () => openTaskActivity(), 'list');
  const referrals = actionButton('Referrals', 'btn-ghost', () => openTaskReferrals(), 'users');

  host.append(card('Tasks', 'Server-verified rewards. Moderators cannot open this section.',
    el('div', { class: 'adm-actions' }, create, activity, referrals),
    summary,
    meta,
    list,
  ));

  async function load() {
    list.innerHTML = '';
    list.append(loadingBox('Loading tasks…'));
    try {
      const data = await api.get('/admin/tasks');
      list.innerHTML = '';
      summary.innerHTML = '';
      const ref = data.referrals || {};
      summary.append(
        statTile('Tasks', (data.tasks || []).length, 'Configured', 'gift', null),
        statTile('Referrals', ref.credited || 0, 'Credited', 'users', null),
        statTile('Flagged', ref.flagged || 0, 'Needs review', 'info', null),
      );
      const limits = data.limits || {};
      meta.textContent = `Daily cap ${fmt(limits.daily_cap)} · Referral reward ${fmt(limits.referral_reward)} · Referral caps ${fmt(limits.referral_daily_cap)}/day, ${fmt(limits.referral_total_cap)} total`;
      const tasks = data.tasks || [];
      if (!tasks.length) {
        list.append(emptyState('gift', 'No tasks yet', 'Create the first task to start rewarding players.'));
        return;
      }
      tasks.forEach((task, index) => list.append(taskAdminRow(
        task, index, tasks.length, ctx, () => load(),
      )));
    } catch (err) {
      list.innerHTML = '';
      list.append(errorBlock(err, () => load()));
    }
  }

  load();
}

function taskAdminRow(task, index, total, ctx, reload) {
  const manage = ctx.can(PERM.tasksManage);
  const actions = el('div', { class: 'adm-actions' });
  if (manage) {
    actions.append(
      actionButton('Edit', 'btn-ghost', () => openTaskForm(task, reload), 'edit'),
      actionButton(task.enabled ? 'Disable' : 'Enable', 'btn-ghost', async (e) => {
        const ok = await runAction(e.currentTarget, () => api.post(
          `/admin/tasks/${task.id}/enabled`, { enabled: !task.enabled },
        ), task.enabled ? 'Task disabled' : 'Task enabled');
        if (ok) reload();
      }, task.enabled ? 'lock' : 'check'),
      actionButton('Up', 'btn-ghost', () => moveTask(task, -1, reload), 'back', index === 0),
      actionButton('Down', 'btn-ghost', () => moveTask(task, 1, reload), 'chevron', index === total - 1),
      actionButton('Delete', 'btn-danger', async () => {
        const answer = await confirmAction({
          title: 'Delete this task?',
          body: el('p', { text: `${task.title} will be hidden from players. Existing claims and history stay in the database.` }),
          confirmText: 'Delete task',
          danger: true,
        });
        if (!answer) return;
        const ok = await runAction(null, () => api.del(
          `/admin/tasks/${task.id}`,
        ), 'Task deleted');
        if (ok) reload();
      }, 'trash'),
    );
  }
  const stats = task.stats || {};
  return el('article', { class: 'adm-task-card' },
    el('div', { class: 'adm-task-head' },
      el('div', { class: 'adm-list-copy' },
        el('div', { class: 'adm-list-title', text: task.title }),
        el('div', { class: 'adm-list-sub', text: `${TASK_TYPE_LABELS[task.type] || task.type} · ${task.category === 'daily' ? 'Daily' : 'One-time'}` }),
      ),
      chip(`${fmt(task.reward)} coins`, 'gold'),
      task.enabled ? chip('Live', 'ok') : chip('Off', 'muted'),
      task.unverifiable ? chip('Unverifiable', 'warn') : null,
    ),
    el('div', { class: 'adm-task-meta' },
      el('span', { text: `Started ${fmt(stats.started || 0)}` }),
      el('span', { text: `Claimable ${fmt(stats.claimable || 0)}` }),
      el('span', { text: `Claimed ${fmt(stats.claimed || 0)}` }),
      el('span', { text: `Paid ${fmt(stats.coins_paid || 0)}` }),
    ),
    task.target ? el('div', { class: 'adm-small', text: `Target: ${task.target}` }) : null,
    task.ends_at ? el('div', { class: 'adm-small', text: `Ends ${fmtDateTime(task.ends_at)}` }) : null,
    actions,
  );
}

async function moveTask(task, delta, reload) {
  try {
    const data = await api.get('/admin/tasks');
    const order = (data.tasks || []).map((row) => row.id);
    const index = order.indexOf(task.id);
    const next = index + delta;
    if (index < 0 || next < 0 || next >= order.length) return;
    [order[index], order[next]] = [order[next], order[index]];
    await api.post('/admin/tasks/reorder', { order });
    haptic();
    reload();
  } catch (err) {
    toast(err?.message || 'Could not reorder tasks', 'error');
  }
}

function openTaskForm(task, onSaved) {
  const isEdit = !!task;
  const title = el('input', { class: 'adm-input', type: 'text', maxlength: '80', value: task?.title || '', placeholder: 'e.g. Join our channel' });
  const description = el('textarea', { class: 'adm-reason', maxlength: '300', placeholder: 'Short instructions for players', value: task?.description || '' });
  const reward = el('input', { class: 'adm-input', type: 'number', min: '1', max: '100000', value: task?.reward ?? 100 });
  const type = el('select', { class: 'adm-select' },
    ...TASK_TYPE_OPTIONS.map(([value, label]) => {
      const option = el('option', { value, text: label });
      if ((task?.type || 'join_channel') === value) option.selected = true;
      return option;
    }),
  );
  const category = el('select', { class: 'adm-select' },
    el('option', { value: 'daily', text: 'Daily (resets 00:00 UTC)' }),
    el('option', { value: 'one_time', text: 'One-time' }),
  );
  category.value = task?.category || 'daily';
  const target = el('input', { class: 'adm-input', type: 'text', maxlength: '500', value: task?.target || '', placeholder: '@channel, https://t.me/… or post URL' });
  const targetCount = el('input', { class: 'adm-input', type: 'number', min: '1', max: '1000', value: task?.target_count ?? 1 });
  const chatId = el('input', { class: 'adm-input', type: 'text', maxlength: '120', value: task?.verify?.chat_id || '', placeholder: '-1001234567890 or @channel' });
  const messageId = el('input', { class: 'adm-input', type: 'number', min: '1', value: task?.verify?.message_id ?? '' , placeholder: 'Optional post message id' });
  const contains = el('input', { class: 'adm-input', type: 'text', maxlength: '300', value: task?.verify?.contains || '', placeholder: 'Text that must appear in the bio' });
  const endsAt = el('input', { class: 'adm-input', type: 'datetime-local', value: task?.ends_at ? toLocalInput(task.ends_at) : '' });
  const enabled = el('input', { type: 'checkbox' });
  enabled.checked = task ? !!task.enabled : true;
  const sortOrder = el('input', { class: 'adm-input', type: 'number', min: '0', value: task?.sort_order ?? 0 });

  const error = el('p', { class: 'adm-sheet-error', hidden: '' });
  const save = el('button', { class: 'btn btn-primary grow', type: 'button', text: isEdit ? 'Save changes' : 'Create task' });
  const cancel = el('button', { class: 'btn btn-ghost grow', type: 'button', text: 'Cancel', onclick: () => ov.close() });

  const content = el('div', { class: 'adm-sheet' },
    el('div', { class: 'sheet-title', text: isEdit ? 'Edit task' : 'New task' }),
    el('p', { class: 'sheet-sub', text: 'Only the server decides rewards and status. Unverifiable types are marked for players.' }),
    fieldLabel('Title', true), title,
    fieldLabel('Description'), description,
    el('div', { class: 'adm-form-grid' }, fieldLabel('Reward', true), reward, fieldLabel('Type', true), type),
    el('div', { class: 'adm-form-grid' }, fieldLabel('Category'), category, fieldLabel('Target count'), targetCount),
    fieldLabel('Target'), target,
    el('div', { class: 'adm-form-grid' }, fieldLabel('Verify chat id'), chatId, fieldLabel('Verify message id'), messageId),
    fieldLabel('Bio must contain'), contains,
    el('div', { class: 'adm-form-grid' }, fieldLabel('Ends at'), endsAt, fieldLabel('Sort order'), sortOrder),
    el('label', { class: 'adm-check' }, enabled, el('span', { text: 'Enabled' })),
    error,
    el('div', { class: 'row mt-16' }, cancel, save),
  );

  const ov = openSheet(content, { sheetClass: 'adm-sheet-wrap' });
  save.addEventListener('click', async () => {
    const payload = {
      title: title.value.trim(),
      description: description.value.trim(),
      reward: Number(reward.value),
      type: type.value,
      category: category.value,
      target: target.value.trim(),
      target_count: Number(targetCount.value),
      verify: {},
      enabled: enabled.checked,
      sort_order: Number(sortOrder.value) || 0,
    };
    if (chatId.value.trim()) payload.verify.chat_id = chatId.value.trim();
    if (messageId.value.trim()) payload.verify.message_id = Number(messageId.value);
    if (contains.value.trim()) payload.verify.contains = contains.value.trim();
    payload.ends_at = endsAt.value ? new Date(endsAt.value).toISOString() : null;
    if (!payload.title) {
      error.hidden = false;
      error.textContent = 'A title is required.';
      return;
    }
    if (!Number.isFinite(payload.reward) || payload.reward < 1) {
      error.hidden = false;
      error.textContent = 'Reward must be at least 1 coin.';
      return;
    }
    save.disabled = true;
    try {
      if (isEdit) {
        await api.patch(`/admin/tasks/${task.id}`, payload);
      } else {
        await api.post('/admin/tasks', payload);
      }
      haptic();
      toast(isEdit ? 'Task saved' : 'Task created', 'success');
      ov.close();
      onSaved && onSaved();
    } catch (err) {
      error.hidden = false;
      error.textContent = err?.message || 'Could not save this task.';
    } finally {
      save.disabled = false;
    }
  });
}

function toLocalInput(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function openTaskActivity() {
  const body = el('div', { class: 'adm-sheet' },
    el('div', { class: 'sheet-title', text: 'Task activity' }),
    loadingBox('Loading activity…'),
  );
  const ov = openSheet(body, { sheetClass: 'adm-sheet-wrap' });
  try {
    const data = await api.get('/admin/tasks/activity', { limit: 100 });
    body.replaceChildren(
      el('div', { class: 'sheet-title', text: 'Task activity' }),
      el('p', { class: 'sheet-sub', text: 'Owner/Admin actions only.' }),
      ...(data.items || []).map((row) => el('div', { class: 'adm-task-log' },
        el('b', { text: (row.action || '').replace('task_', '').replace('_', ' ') }),
        el('span', { text: `#${row.admin_id} · ${fmtDateTime(row.created_at)}` }),
        row.task_id ? el('code', { text: row.task_id }) : null,
        row.reason ? el('em', { text: row.reason }) : null,
      )),
    );
  } catch (err) {
    body.replaceChildren(
      el('div', { class: 'sheet-title', text: 'Task activity' }),
      errorBlock(err),
    );
  }
  return ov;
}

async function openTaskReferrals() {
  const body = el('div', { class: 'adm-sheet' },
    el('div', { class: 'sheet-title', text: 'Referral activity' }),
    loadingBox('Loading referrals…'),
  );
  const ov = openSheet(body, { sheetClass: 'adm-sheet-wrap' });
  try {
    const data = await api.get('/admin/tasks/referrals', { limit: 100 });
    body.replaceChildren(
      el('div', { class: 'sheet-title', text: 'Referral activity' }),
      el('p', { class: 'sheet-sub', text: 'Flagged rewards are held for review and were not paid.' }),
      ...(data.items || []).map((row) => el('div', { class: 'adm-task-log' },
        el('b', { text: `${row.referrer || row.referrer_id} → ${row.invited || row.invited_id}` }),
        el('span', { text: `${fmt(row.reward)} coins · ${row.status} · ${fmtDateTime(row.created_at)}` }),
        el('code', { text: row.code || '' }),
      )),
    );
  } catch (err) {
    body.replaceChildren(
      el('div', { class: 'sheet-title', text: 'Referral activity' }),
      errorBlock(err),
    );
  }
  return ov;
}
