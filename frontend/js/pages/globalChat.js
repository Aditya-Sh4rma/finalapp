import { api } from '../api.js?v=20261205b';
import { store } from '../store.js?v=20261205b';
import { onCleanup, navigate } from '../router.js?v=20261205b';
import { el, icon, toast, openSheet, copyText, confirmDialog } from '../ui.js?v=20261205b';
import { haptic, setBackButton } from '../tg.js?v=20261205b';
import { idText } from '../usernames.js?v=20261205b';
import { mountCommunityDrawer } from '../community.js?v=20261205b';
import { badgeEl } from '../badges.js?v=20261205b';
import { openBadgeSheet } from '../premium.js?v=20261205b';

const PAGE_SIZE = 20;
const GROUP_WINDOW_MS = 2 * 60 * 1000;
const DATE_GAP_MS = 15 * 60 * 1000;
const RECENT_KEY = 'wr_gc_recent_stickers';
const REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🔥'];
const REDUCED_MOTION = (() => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (_) {
    return false;
  }
})();

const FREE_STYLE = {
  premium: false,
  name_color: '#8E8E93',
  name_color_id: null,
  bubble_style_id: null,
  bubble_border: null,
  badge_id: null,
};

const EMOJI = [
  '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣',
  '😊', '😇', '🙂', '🙃', '😉', '😌', '😍', '🥰',
  '😘', '😗', '😙', '😚', '😋', '😛', '😝', '😜',
  '🤪', '🤨', '🧐', '🤓', '😎', '🥳', '😏', '😒',
  '😞', '😔', '😟', '😕', '🙁', '☹️', '😣', '😖',
  '😫', '😩', '🥺', '😢', '😭', '😤', '😠', '😡',
  '🤬', '🤯', '😳', '🥵', '🥶', '😱', '😨', '😰',
  '😥', '😓', '🤗', '🤔', '🤭', '🤫', '🤥', '😶',
  '😐', '😑', '😬', '🙄', '😯', '😦', '😧', '😮',
  '😲', '🥱', '😴', '🤤', '😪', '😵', '🤐', '🥴',
  '🤢', '🤮', '🤧', '😷', '🤒', '🤕', '🫠', '🫡',
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function displayName(m) {
  return m?.name || idText(m?.user_id) || `Player ${m?.user_id || ''}`;
}

function timeOf(m) {
  return new Date(m?.created_at || 0).getTime() || 0;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function clock(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function dayKey(d) {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dateLabel(m) {
  const d = new Date(m.created_at);
  if (Number.isNaN(d.getTime())) return '';
  const diffDays = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86400000);
  let day;
  if (diffDays === 0) day = 'Today';
  else if (diffDays === 1) day = 'Yesterday';
  else if (diffDays > 1 && diffDays < 7) day = DAYS[d.getDay()];
  else day = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return `${day} ${clock(d)}`;
}

function exactTime(m) {
  const d = new Date(m.created_at);
  if (Number.isNaN(d.getTime())) return '';
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${clock(d)}`;
}

function previewText(m) {
  if (!m) return '';
  if (m.deleted) return 'Original message deleted';
  if (m.message_type === 'sticker') return 'Sticker';
  return m.text || '';
}

function styleFor(m) {
  return (m && m.style && typeof m.style === 'object') ? m.style : FREE_STYLE;
}

function readRecent() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(raw) ? raw.slice(0, 24) : [];
  } catch (_) {
    return [];
  }
}

function writeRecent(items) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(items.slice(0, 24))); } catch (_) {}
}

export async function render(container) {
  const me = store.me || {};
  const meId = me.id;

  let messages = [];
  let lastTs = null;
  let oldestTs = null;
  let noMoreHistory = false;
  let loadingOlder = false;
  let loadingInitial = true;
  let loadError = null;
  let userScrolledUp = false;
  let unread = 0;
  let replyingTo = null;
  let premiumInfo = null;
  let myStyle = { ...FREE_STYLE };
  let textLimit = 200;
  let onlineState = false;
  let onlineCount = 0;
  let pollIv = null;
  let presenceIv = null;
  let blurTimer = null;
  let disposed = false;
  let localSeq = 0;

  let stickerPacks = null;
  let stickerError = null;
  let stickerLoad = null;
  let activePackId = null;
  let stickerIdleRendered = false;
  const DOCK = { NONE: 'none', KEYBOARD: 'keyboard', PANEL: 'panel' };
  let dockState = DOCK.NONE;
  let panelTab = 'stickers';
  let kbHeight = (() => {
    const raw = Number(localStorage.getItem('kbHeight') || 0);
    return raw >= 220 && raw <= 420 ? raw : 300;
  })();
  let fullHeight = Math.max(320, Math.round(window.visualViewport?.height || window.innerHeight));
  let keyboardOpen = false;
  let awaitingKeyboard = false;
  let sawKeyboardInset = false;
  let peakKbInset = 0;
  let keyboardWaitTimer = null;
  let viewportRaf = 0;

  let recent = readRecent();
  let bottomResizeObserver = null;
  let tapTimers = [];
  const stickerMediaPool = new Map();
  let videoObserver = null;
  function observeStickerVideo(vid) {
    if (typeof IntersectionObserver === 'undefined') return;
    if (!videoObserver) {
      videoObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const v = entry.target;
          if (entry.isIntersecting) v.play().catch(() => {});
          else v.pause();
        }
      }, { root: scrollEl, rootMargin: '120px 0px' });
    }
    videoObserver.observe(vid);
  }

  const page = el('div', { class: 'gcx-page' });
  const scrollEl = el('div', {
    class: 'gcx-scroll',
    role: 'log',
    'aria-live': 'polite',
    'aria-label': 'Global chat messages',
    'aria-relevant': 'additions',
  });
  const innerEl = el('div', { class: 'gcx-inner' });
  scrollEl.append(innerEl);

  const olderSpinner = el('div', { class: 'gcx-top-loading', hidden: true },
    el('span', { class: 'gcx-spinner', 'aria-label': 'Loading older messages' }));

  const onlineDot = el('span', { class: 'gcx-online-dot' });
  const onlineText = el('span', { text: 'Connecting...' });
  const onlineLine = el('div', { class: 'gcx-online-line' }, onlineDot, onlineText);

  const menuBtn = el('button', {
    class: 'gcx-icon-btn',
    type: 'button',
    'aria-label': 'Open channels',
    'aria-expanded': 'false',
    'aria-controls': 'rooms-drawer',
  }, icon('menu', '', 1.8));

  const rulesBtn = el('button', {
    class: 'gcx-rules-btn',
    type: 'button',
    text: 'Rules',
    'aria-label': 'Community rules',
    onclick: () => openRules(),
  });

  const nav = el('header', { class: 'gcx-nav' },
    menuBtn,
    el('div', { class: 'gcx-title-wrap' },
      el('h1', { class: 'gcx-title', text: 'Community' }),
      onlineLine),
    rulesBtn);

  const jumpBadge = el('span', { class: 'gcx-jump-badge', hidden: true });
  const jumpBtn = el('button', {
    class: 'gcx-jump',
    type: 'button',
    'aria-label': 'Jump to latest messages',
    hidden: true,
    onclick: () => {
      haptic('light');
      scrollToBottom(true);
      scrollEl.focus({ preventScroll: true });
    },
  }, icon('arrowDown', '', 1.8), jumpBadge);

  const replyName = el('div', { class: 'gcx-reply-name' });
  const replyText = el('div', { class: 'gcx-reply-text' });
  const replyClose = el('button', {
    class: 'gcx-reply-close',
    type: 'button',
    'aria-label': 'Cancel reply',
    onclick: () => closeReplyBar(),
  }, icon('x', '', 1.8));
  const replyBar = el('div', { class: 'gcx-reply', hidden: true },
    el('span', { class: 'gcx-reply-icon', 'aria-hidden': 'true' },
      icon('reply', '', 1.9)),
    el('div', { class: 'gcx-reply-copy' }, replyName, replyText), replyClose);

  const composerInput = el('textarea', {
    class: 'gcx-input',
    rows: '1',
    placeholder: 'Message',
    'aria-label': 'Message',
    autocomplete: 'off',
    autocapitalize: 'sentences',
    spellcheck: 'true',
  });
  const smileyBtn = el('button', {
    class: 'gcx-smiley',
    type: 'button',
    'aria-label': 'Stickers',
    'aria-pressed': 'false',
    onclick: () => togglePanel(),
  },
    el('span', { class: 'gcx-glyph gcx-glyph-sticker' }, icon('sticker', '', 1.8)),
    el('span', { class: 'gcx-glyph gcx-glyph-keyboard' }, icon('keyboard', '', 1.8)));
  const field = el('div', { class: 'gcx-field' }, composerInput, smileyBtn);
  const sendBtn = el('button', {
    class: 'gcx-send',
    type: 'button',
    'aria-label': 'Send message',
    hidden: true,
    onclick: () => sendText(),
  }, icon('arrowUp', '', 1.8));
  const counter = el('span', { class: 'gcx-counter', hidden: true });
  const counterRow = el('div', { class: 'gcx-counter-row' }, counter);
  const composer = el('div', { class: 'gcx-composer' },
    counterRow,
    el('div', { class: 'gcx-composer-row' }, field, sendBtn));

  const panelScroll = el('div', { class: 'gcx-panel-scroll' });
  const panelTabs = el('div', { class: 'gcx-panel-tabs' });
  const panelInner = el('div', { class: 'gcx-panel-inner' }, panelScroll, panelTabs);
  const panel = el('div', { class: 'gcx-panel' }, panelInner);

  /* iOS order: messages, reply bar, composer, then the keyboard-area panel. */
  const bottomArea = el('div', { class: 'gcx-bottom' }, replyBar, composer, panel);

  /* Full-screen quick navigation. It floats above the composer and expands
     upward, so it never competes with the bottom tab bar (which is hidden). */
  const QUICK_ITEMS = [
    { label: 'Home', path: '/', name: 'home' },
    { label: 'Lounge', path: '/lounge', name: 'sofa' },
    { label: 'Game', path: '/spin', name: 'gamepad-2' },
    { label: 'Market', path: '/market', name: 'shopping-cart' },
    { label: 'Profile', path: '/profile', name: 'user-round' },
  ];
  let quickOpen = false;
  const quickMenu = el('div', {
    class: 'gcx-quick-menu', 'aria-hidden': 'true',
  }, el('span', { class: 'gcx-quick-label', text: 'Navigate' }),
    ...QUICK_ITEMS.map((item) => el('button', {
      class: 'gcx-quick-row',
      type: 'button',
      onclick: () => {
        haptic('light');
        setQuickOpen(false);
        navigate(item.path);
      },
    },
      el('span', { class: 'gcx-quick-ic' }, icon(item.name, '', 1.8)),
      el('span', { class: 'gcx-quick-text', text: item.label }),
    )));

  const quickScrim = el('div', {
    class: 'gcx-quick-scrim',
    onclick: () => setQuickOpen(false),
  });
  const quickBtn = el('button', {
    class: 'gcx-quick-btn',
    type: 'button',
    'aria-label': 'Open navigation',
    'aria-expanded': 'false',
    onclick: () => {
      haptic('light');
      setQuickOpen(!quickOpen);
    },
  }, icon('grid', '', 2.0));
  const quickNav = el('div', { class: 'gcx-quick' }, quickMenu, quickBtn);

  function setQuickOpen(v) {
    quickOpen = v;
    quickNav.classList.toggle('is-open', v);
    quickMenu.classList.toggle('is-open', v);
    quickScrim.classList.toggle('is-open', v);
    quickMenu.setAttribute('aria-hidden', String(!v));
    quickBtn.setAttribute('aria-expanded', String(v));
    quickBtn.setAttribute('aria-label', v ? 'Close navigation' : 'Open navigation');
    if (v) {
      try { panel.classList.remove('open'); } catch (_) {}
    }
  }

  const onQuickKey = (e) => {
    if (e.key === 'Escape' && quickOpen) {
      e.preventDefault();
      setQuickOpen(false);
    }
  };
  document.addEventListener('keydown', onQuickKey);
  onCleanup(() => document.removeEventListener('keydown', onQuickKey));

  page.append(nav, scrollEl, olderSpinner, jumpBtn, bottomArea, quickScrim, quickNav);
  container.append(page);

  document.body.classList.add('gcx-active');
  const topbar = document.getElementById('topbar');
  const tabbar = document.getElementById('tabbar');
  if (topbar) topbar.style.display = 'none';
  if (tabbar) tabbar.style.display = 'none';

  const drawer = mountCommunityDrawer({ menuBtn });

  function openRules() {
    haptic('light');
    const rules = [
      ['Treat people well.', 'No harassment, hate speech, threats, or ganging up on someone.'],
      ['Keep the chat readable.', 'No spam, flooding, repeated messages, or unnecessary all-caps.'],
      ['Keep it safe for everyone.', 'No NSFW, gore, illegal content, or links to it.'],
      ['Protect privacy.', "Don't share personal details, addresses, phone numbers, or private conversations — yours or anyone else's."],
      ['Be real.', "Don't impersonate players, staff, Lumine, or bots."],
      ['No advertising.', "Don't promote other groups, channels, or services without staff permission."],
      ['Use the right place.', 'Account, payment, and bug issues belong in Support Chat, not global chat.'],
      ["Report, don't fight.", 'If something feels wrong, report the message and let staff handle it.'],
      ['Everyone is welcome.', 'English, Hindi, and Hinglish are all fine — just keep it understandable.'],
      ['Consequences.', 'Breaking these rules can lead to a warning, mute, or ban. Serious cases are handled immediately.'],
    ];

    const list = el('div', { class: 'gcx-rules-list' });
    rules.forEach(([title, body], i) => {
      list.append(el('div', { class: 'gcx-rule' },
        el('span', { class: 'gcx-rule-num', text: String(i + 1).padStart(2, '0') }),
        el('div', { class: 'gcx-rule-copy' },
          el('b', { text: title }),
          el('span', { text: body })),
      ));
    });

    openSheet(el('div', { class: 'gcx-rules' },
      el('div', { class: 'gcx-rules-head' },
        el('span', { class: 'gcx-rules-ic' }, icon('notebook-pen', '', 1.9)),
        el('div', {},
          el('h2', { class: 'gcx-rules-title', text: 'Community rules' }),
          el('p', {
            class: 'gcx-rules-sub',
            text: 'A few simple things that keep this room welcoming for everyone.',
          }))),
      list,
      el('p', {
        class: 'gcx-rules-foot',
        text: 'By chatting in Community, you agree to these rules.',
      }),
    ), { sheetClass: 'gcx-rules-sheet' });
  }

  const reducedMotion = REDUCED_MOTION;

  function myName() {
    return me.name || me.display_name || me.first_name || idText(meId) || 'Player';
  }

  function myPhoto() {
    return me.photo_url || me.avatar_url || null;
  }

  function nearBottom() {
    return scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight <= 100;
  }

  function scrollToBottom(force) {
    if (!force && userScrolledUp) return;
    requestAnimationFrame(() => {
      scrollEl.scrollTop = scrollEl.scrollHeight;
    });
  }

  function clearUnread() {
    unread = 0;
    jumpBadge.hidden = true;
    jumpBadge.textContent = '';
  }

  function updateJump() {
    jumpBtn.hidden = !userScrolledUp;
    jumpBadge.hidden = unread <= 0;
    if (unread > 0) jumpBadge.textContent = unread > 99 ? '99+' : String(unread);
    updateJumpPosition();
  }

  function updateJumpPosition() {
    requestAnimationFrame(() => {
      if (disposed) return;
      const h = bottomArea.getBoundingClientRect().height;
      jumpBtn.style.bottom = `${Math.round(h + 16)}px`;
      page.style.setProperty('--gcx-bottom-h', `${Math.round(h)}px`);
    });
  }

  function sortMessages() {
    messages.sort((a, b) => {
      const diff = timeOf(a) - timeOf(b);
      if (diff) return diff;
      return String(a.id).localeCompare(String(b.id));
    });
  }

  function newestServerTs() {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (!String(messages[i].id).startsWith('local-')) return messages[i].created_at;
    }
    return null;
  }

  function oldestServerTs() {
    for (const m of messages) {
      if (!String(m.id).startsWith('local-')) return m.created_at;
    }
    return null;
  }

  function rememberTs(m) {
    if (!m || String(m.id).startsWith('local-')) return;
    if (!lastTs || m.created_at > lastTs) lastTs = m.created_at;
    if (!oldestTs || m.created_at < oldestTs) oldestTs = m.created_at;
  }

  function avatarButton(m) {
    const name = displayName(m);
    const initial = (name.trim()[0] || '?').toUpperCase();
    const face = el('span', { class: 'gcx-avatar-initial', text: initial });
    if (m.photo_url) {
      const img = el('img', {
        src: m.photo_url,
        alt: '',
        loading: 'lazy',
        decoding: 'async',
        referrerpolicy: 'no-referrer',
      });
      img.addEventListener('error', () => {
        const fallback = el('span', { class: 'gcx-avatar-initial', text: initial });
        face.replaceWith(fallback);
      });
      face.textContent = '';
      face.append(img);
    }
    return el('button', {
      class: 'gcx-avatar',
      type: 'button',
      'aria-label': `Open ${name}'s profile`,
      onclick: (e) => {
        e.stopPropagation();
        haptic('light');
        navigate(`/user/${m.user_id}`);
      },
    }, face);
  }

  function nameBlock(m) {
    const style = styleFor(m);
    const light = ['ivory', 'soda'].includes(
      document.documentElement.dataset.theme);
    const ink = (style.premium || style.staff)
      ? (light ? (style.name_color_light || style.name_color) : style.name_color)
      : null;
    const nm = el('span', {
      class: 'gcx-name-text',
      text: displayName(m),
      style: ink ? `color:${ink}` : '',
    });
    const box = el('div', { class: 'gcx-name' }, nm);
    const badgeNode = badgeEl(m.badge, {
      size: 16,
      onClick: m.badge === 'star' && m.user_id !== meId
        ? () => { haptic('light'); openBadgeSheet({ badge: m.badge, name: displayName(m) }); }
        : null,
    });
    if (badgeNode) box.append(badgeNode);
    return box;
  }

  function quoteNode(m) {
    const rp = m.reply_preview || {};
    const gone = !!rp.deleted || !!rp.unavailable;
    const quote = el('button', {
      class: 'gcx-quote',
      type: 'button',
      'aria-label': gone ? 'Original message deleted' : 'Jump to replied message',
    },
      el('span', { class: 'gcx-quote-icon', 'aria-hidden': 'true' },
        icon('reply', '', 1.9)),
      el('span', { class: 'gcx-quote-copy' },
        el('span', {
          class: 'gcx-quote-name',
          text: rp.name || displayName(m) || 'Player',
        }),
        el('span', {
          class: 'gcx-quote-text',
          text: gone ? 'Original message deleted' : (rp.text || (rp.message_type === 'sticker' ? 'Sticker' : '')),
        })));
    if (rp.id) {
      quote.addEventListener('click', (e) => {
        e.stopPropagation();
        scrollToMessage(rp.id);
      });
    }
    return quote;
  }

  function stickerNode(m) {
    if (!m.sticker_url) {
      return el('div', { class: 'gcx-bubble is-deleted', text: 'Sticker unavailable' });
    }
    const key = String(m.id);
    const cached = stickerMediaPool.get(key);
    if (cached && cached.url === m.sticker_url && cached.el) {
      return cached.el;
    }
    if (m.sticker_is_video) {
      const attrs = {
        class: 'gcx-sticker',
        src: m.sticker_url,
        autoplay: true,
        loop: true,
        muted: true,
        playsinline: true,
        preload: 'auto',
        'aria-label': 'Sticker',
      };
      if (m.sticker_preview_url) attrs.poster = m.sticker_preview_url;
      const vid = el('video', attrs);
      observeStickerVideo(vid);
      stickerMediaPool.set(key, { url: m.sticker_url, el: vid });
      return vid;
    }
    const img = el('img', {
      class: 'gcx-sticker',
      src: m.sticker_url,
      alt: 'Sticker',
      loading: 'eager',
      decoding: 'sync',
      referrerpolicy: 'no-referrer',
    });
    img.addEventListener('error', () => {
      stickerMediaPool.delete(key);
      img.replaceWith(el('div', { class: 'gcx-bubble is-deleted', text: 'Sticker unavailable' }));
    });
    stickerMediaPool.set(key, { url: m.sticker_url, el: img });
    return img;
  }

  function messageNode(m, mine) {
    const style = styleFor(m);
    const node = el('div', {
      class: 'gcx-msg'
        + (mine ? ' own' : '')
        + (m._status === 'sending' ? ' is-sending' : ''),
      'data-mid': m.id,
    });

    node.append(el('span', { class: 'gcx-swipe-hint', 'aria-hidden': 'true' },
      icon('reply', '', 1.8)));

    const line = el('div', { class: 'gcx-msg-line' });
    if (mine && m._status === 'failed') {
      line.append(el('button', {
        class: 'gcx-fail',
        type: 'button',
        'aria-label': 'Retry sending message',
        title: 'Tap to retry',
        onclick: (e) => {
          e.stopPropagation();
          retryMessage(m);
        },
      }, '!'));
    }

    if (m.deleted) {
      line.append(el('div', { class: 'gcx-bubble is-deleted', text: 'Message deleted' }));
    } else if (m.message_type === 'sticker') {
      const sticker = stickerNode(m);
      if (m.reply_preview) {
        /* Stickers have no bubble of their own, so the quote attaches to
           them as a compact caption above the image. */
        line.append(el('div', {
          class: `gcx-sticker-stack${mine ? ' own' : ''}`,
        }, quoteNode(m), sticker));
      } else {
        line.append(sticker);
      }
    } else {
      const bubble = el('div', { class: 'gcx-bubble' });
      /* The quote lives inside the bubble, like the message it belongs to,
         instead of floating above it as a second bubble. */
      if (m.reply_preview) bubble.append(quoteNode(m));
      bubble.append(el('span', { class: 'gcx-text', text: m.text || '' }));
      if ((style.premium || style.staff) && style.bubble_border) {
        const light = ['ivory', 'soda'].includes(
          document.documentElement.dataset.theme);
        bubble.style.borderColor = light
          ? (style.bubble_border_light || style.bubble_border)
          : style.bubble_border;
      }
      line.append(bubble);
    }
    node.append(line);

    if (m.reactions?.length) {
      const row = el('div', { class: 'gcx-reactions' });
      m.reactions.forEach((r) => {
        row.append(el('button', {
          class: `gcx-reaction${r.mine ? ' is-mine' : ''}`,
          type: 'button',
          'aria-label': `${r.emoji} ${r.count}`,
          onclick: (e) => {
            e.stopPropagation();
            reactTo(m, r.emoji);
          },
        }, el('span', { text: r.emoji }), el('b', { text: String(r.count) })));
      });
      node.append(row);
    }

    if (!String(m.id).startsWith('local-')) bindLongPress(node, m);
    return node;
  }

  function needsDivider(prev, m) {
    if (!prev) return true;
    const a = new Date(prev.created_at);
    const b = new Date(m.created_at);
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return true;
    if (dayKey(a) !== dayKey(b)) return true;
    return timeOf(m) - timeOf(prev) > DATE_GAP_MS;
  }

  function appendGroup(group) {
    const mine = group[0].user_id === meId;
    const node = el('div', { class: `gcx-group ${mine ? 'own' : 'other'}` });
    if (mine) {
      const col = el('div', { class: 'gcx-bubbles' });
      group.forEach((m) => col.append(messageNode(m, true)));
      node.append(col);
      innerEl.append(node);
      return;
    }

    const content = el('div', { class: 'gcx-group-content' });
    const rail = el('div', { class: 'gcx-avatar-rail' }, avatarButton(group[0]));
    const col = el('div', { class: 'gcx-bubbles' }, nameBlock(group[0]));
    group.forEach((m) => col.append(messageNode(m, false)));
    content.append(rail, col);
    node.append(content);
    innerEl.append(node);
  }

  function renderSkeleton() {
    innerEl.innerHTML = '';
    const wrap = el('div', { class: 'gcx-skeleton', 'aria-hidden': 'true' });
    for (let i = 0; i < 6; i += 1) {
      const own = i % 2 === 1;
      const width = [118, 176, 92, 210, 140, 160][i];
      wrap.append(el('div', { class: `gcx-skel-row${own ? ' own' : ''}` },
        el('div', { class: 'gcx-skel-bubble', style: `width:${width}px` })));
    }
    innerEl.append(wrap);
  }

  function findMsgNode(id) {
    const safe = String(id).replace(/"/g, '\\"');
    return innerEl.querySelector(`.gcx-msg[data-mid="${safe}"]`);
  }

  function patchMessageNode(m) {
    const existing = findMsgNode(m.id);
    if (!existing) {
      renderMessages('preserve');
      return;
    }
    existing.replaceWith(messageNode(m, m.user_id === meId));
  }

  function promoteLocalNode(localId, serverMsg) {
    const oldKey = String(localId);
    const newKey = String(serverMsg.id);
    if (stickerMediaPool.has(oldKey)) {
      const entry = stickerMediaPool.get(oldKey);
      stickerMediaPool.delete(oldKey);
      if (!stickerMediaPool.has(newKey)) {
        stickerMediaPool.set(newKey, entry);
      }
    }
    const existingServer = findMsgNode(newKey);
    const localNode = findMsgNode(oldKey);
    if (existingServer) {
      if (localNode) localNode.remove();
      return true;
    }
    if (!localNode) return false;
    localNode.dataset.mid = newKey;
    localNode.classList.remove('is-sending');
    const failBtn = localNode.querySelector('.gcx-fail');
    if (failBtn) failBtn.remove();
    bindLongPress(localNode, serverMsg);
    return true;
  }

  function appendIncremental(newItems, mode = 'bottom') {
    if (!newItems.length) return;
    if (loadingInitial || loadError || !innerEl.querySelector('.gcx-group')) {
      renderMessages(mode);
      return;
    }
    const wasNear = nearBottom();
    for (const m of newItems) {
      if (findMsgNode(m.id)) continue;
      const idx = messages.indexOf(m);
      const prev = idx > 0 ? messages[idx - 1] : null;
      if (needsDivider(prev, m)) {
        innerEl.append(el('div', { class: 'gcx-date' },
          el('b', { text: dateLabel(m).split(' ').slice(0, -1).join(' ') }),
          document.createTextNode(` ${dateLabel(m).split(' ').slice(-1)[0]}`)));
        appendGroup([m]);
      } else if (prev
          && prev.user_id === m.user_id
          && timeOf(m) - timeOf(prev) <= GROUP_WINDOW_MS
          && innerEl.lastElementChild?.classList.contains('gcx-group')) {
        const col = innerEl.lastElementChild.querySelector('.gcx-bubbles');
        if (col) col.append(messageNode(m, m.user_id === meId));
        else appendGroup([m]);
      } else {
        appendGroup([m]);
      }
    }
    requestAnimationFrame(() => {
      if (disposed) return;
      if (mode === 'bottom' || (mode === 'live' && wasNear)) {
        scrollEl.scrollTop = scrollEl.scrollHeight;
        clearUnread();
      }
      updateJump();
    });
  }

  function renderMessages(mode = 'preserve') {
    const wasNear = nearBottom();
    const prevHeight = scrollEl.scrollHeight;
    const prevTop = scrollEl.scrollTop;

    innerEl.innerHTML = '';

    if (loadingInitial) {
      renderSkeleton();
      return;
    }

    if (loadError) {
      innerEl.append(el('div', { class: 'gcx-error' },
        el('p', { text: 'Could not load chat' }),
        el('button', {
          class: 'gcx-retry',
          type: 'button',
          text: 'Retry',
          onclick: () => boot(),
        })));
      return;
    }

    if (!messages.length) {
      innerEl.append(el('div', { class: 'gcx-empty', text: 'No messages yet. Say hi.' }));
      return;
    }

    let prev = null;
    let group = [];
    const flush = () => {
      if (group.length) appendGroup(group);
      group = [];
    };

    for (const m of messages) {
      if (needsDivider(prev, m)) {
        flush();
        innerEl.append(el('div', { class: 'gcx-date' },
          el('b', { text: dateLabel(m).split(' ').slice(0, -1).join(' ') }),
          document.createTextNode(` ${dateLabel(m).split(' ').slice(-1)[0]}`)));
      }
      if (prev && !needsDivider(prev, m)
          && prev.user_id === m.user_id
          && timeOf(m) - timeOf(prev) <= GROUP_WINDOW_MS) {
        group.push(m);
      } else {
        flush();
        group = [m];
      }
      prev = m;
    }
    flush();

    requestAnimationFrame(() => {
      if (disposed) return;
      if (mode === 'bottom' || (mode === 'live' && wasNear)) {
        scrollEl.scrollTop = scrollEl.scrollHeight;
        clearUnread();
      } else if (mode === 'anchor') {
        scrollEl.scrollTop = prevTop + (scrollEl.scrollHeight - prevHeight);
      } else {
        scrollEl.scrollTop = prevTop;
      }
      updateJump();
    });
  }

  function showOlderSpinner(show) {
    olderSpinner.hidden = !show;
  }

  function scrollToMessage(messageId) {
    const node = Array.from(scrollEl.querySelectorAll('.gcx-msg'))
      .find((x) => x.dataset.mid === String(messageId));
    if (!node) {
      toast('Original message is not loaded');
      return;
    }
    node.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' });
    tapTimers.forEach((t) => clearTimeout(t));
    tapTimers = [];
    scrollEl.querySelectorAll('.gcx-tapped')
      .forEach((n) => n.classList.remove('gcx-tapped'));
    /* Wait for the smooth scroll to land, then give the exact message a short
       press-and-release motion so it reads as a tap, not a neon flash. */
    tapTimers.push(setTimeout(() => {
      if (disposed) return;
      node.classList.add('gcx-tapped');
      tapTimers.push(setTimeout(() => {
        node.classList.remove('gcx-tapped');
      }, 340));
    }, reducedMotion ? 0 : 320));
  }

  function bindLongPress(node, m) {
    const SWIPE_TRIGGER = 44;
    const SWIPE_MAX = 64;
    let timer = null;
    let startX = 0;
    let startY = 0;
    let fired = false;
    let tracking = false;
    let swipeReady = false;
    let lastDx = 0;
    let lastGestureEnd = 0;
    let captured = false;

    const stopTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };

    const resetSwipe = () => {
      node.classList.remove('is-swiping', 'is-swipe-ready');
      node.style.removeProperty('--swipe-x');
      swipeReady = false;
      lastDx = 0;
    };

    node.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // Let the retry button handle its own taps. The quote is part of the
      // gesture surface too, so swiping or long-pressing it still works.
      if (e.target.closest('.gcx-fail')) return;
      startX = e.clientX;
      startY = e.clientY;
      fired = false;
      tracking = true;
      swipeReady = false;
      lastDx = 0;
      lastGestureEnd = 0;
      stopTimer();
      resetSwipe();
      /* Center the reply hint on the bubble, not on the quote above it. */
      const line = node.querySelector('.gcx-msg-line');
      if (line) {
        const nr = node.getBoundingClientRect();
        const lr = line.getBoundingClientRect();
        node.style.setProperty(
          '--swipe-hint-y', `${lr.top - nr.top + lr.height / 2}px`);
      }
      captured = false;
      timer = setTimeout(() => {
        timer = null;
        fired = true;
        haptic('medium');
        openMessageMenu(m);
      }, 480);
    });

    node.addEventListener('pointermove', (e) => {
      if (!tracking) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const horizontal = Math.abs(dx) > Math.abs(dy) * 1.1;

      /* iMessage-style drag: the bubble follows the finger, a reply icon
         fades in, and releasing past the threshold opens the reply bar.
         Committing on release keeps the gesture smooth instead of shifting
         the layout mid-drag. */
      if (!m.deleted && horizontal && dx < -8) {
        stopTimer();
        fired = true;
        lastDx = dx;
        /* Capture only once the drag is clearly horizontal, so a simple tap
           on the quote still receives its own click. */
        if (!captured) {
          try { node.setPointerCapture(e.pointerId); } catch (_) {}
          captured = true;
        }
        node.classList.add('is-swiping');
        node.style.setProperty('--swipe-x', `${Math.max(-SWIPE_MAX, dx)}px`);
        if (dx <= -SWIPE_TRIGGER && !swipeReady) {
          swipeReady = true;
          node.classList.add('is-swipe-ready');
          haptic('light');
        } else if (dx > -SWIPE_TRIGGER && swipeReady) {
          swipeReady = false;
          node.classList.remove('is-swipe-ready');
        }
        return;
      }

      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
        stopTimer();
        resetSwipe();
      }
    });

    const end = () => {
      if (!tracking) return;
      tracking = false;
      stopTimer();
      const shouldReply = swipeReady && lastDx <= -SWIPE_TRIGGER;
      const wasGesture = fired;
      // Re-enable the snap-back transition before clearing the offset.
      node.classList.remove('is-swiping', 'is-swipe-ready');
      node.style.removeProperty('--swipe-x');
      swipeReady = false;
      lastDx = 0;
      if (wasGesture) lastGestureEnd = Date.now();
      if (shouldReply && !m.deleted) startReply(m);
    };
    node.addEventListener('pointerup', end);
    node.addEventListener('pointercancel', end);

    /* A swipe or long press that began on the quote must not also trigger
       the quote's jump-to-message click when the finger lifts. */
    node.addEventListener('click', (e) => {
      if (lastGestureEnd && Date.now() - lastGestureEnd < 500) {
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);

    node.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!fired) openMessageMenu(m);
    });
  }

  function menuAction(iconName, label, onClick, danger = false) {
    return el('button', {
      class: `gcx-menu-action${danger ? ' is-danger' : ''}`,
      type: 'button',
      onclick: onClick,
    }, icon(iconName, '', 1.8), el('span', { text: label }));
  }

  function editMessage(m) {
    const input = el('textarea', {
      class: 'gcx-edit-input',
      maxlength: String(textLimit),
      rows: '4',
      'aria-label': 'Edit message',
    });
    input.value = m.text || '';
    const save = el('button', {
      class: 'btn btn-primary grow',
      type: 'button',
      text: 'Save',
      onclick: async () => {
        const text = input.value.trim();
        if (!text) return toast('Message cannot be empty', 'error');
        if (text === m.text) { ov.close(); return; }
        save.disabled = true;
        save.textContent = 'Saving…';
        try {
          const res = await api.post(`/chat/global/${m.id}/edit`, { text });
          m.text = res.text;
          m.edited_at = res.edited_at;
          patchMessageNode(m);
          ov.close();
          toast('Message updated');
        } catch (e) {
          toast(e.message || 'Could not edit message', 'error');
          save.disabled = false;
          save.textContent = 'Save';
        }
      },
    });
    const ov = openSheet(el('div', { class: 'gcx-edit-sheet' },
      el('h2', { class: 'sheet-title', text: 'Edit message' }),
      input,
      el('div', { class: 'row mt-12' },
        el('button', {
          class: 'btn btn-ghost grow', type: 'button', text: 'Cancel',
          onclick: () => ov.close(),
        }),
        save),
    ), { sheetClass: 'gcx-edit-wrap' });
    setTimeout(() => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }, 60);
  }

  async function reactTo(m, emoji) {
    if (String(m.id).startsWith('local-')) return;
    try {
      haptic('light');
      const res = await api.post(`/chat/global/${m.id}/reaction`, { emoji });
      m.reactions = res.reactions || [];
      patchMessageNode(m);
    } catch (e) {
      toast(e.message || 'Could not add reaction', 'error');
    }
  }

  function openMessageMenu(m) {
    if (String(m.id).startsWith('local-')) return;
    const reactionRow = el('div', { class: 'gcx-react-row' },
      REACTIONS.map((emoji) => el('button', {
        class: 'gcx-react-pick',
        type: 'button',
        'aria-label': `React ${emoji}`,
        text: emoji,
        onclick: async () => {
          ov.close();
          await reactTo(m, emoji);
        },
      })));
    const ov = openSheet(el('div', { class: 'gcx-menu' },
      reactionRow,
      el('div', { class: 'gcx-menu-time', text: exactTime(m) + (m.edited_at ? ' · edited' : '') }),
      !m.deleted ? menuAction('reply', 'Reply', () => { ov.close(); startReply(m); }) : null,
      !m.deleted && m.text && m.user_id === meId
        && (store.me?.is_premium || store.me?.is_staff)
        ? menuAction('edit', 'Edit', () => { ov.close(); editMessage(m); }) : null,
      !m.deleted && m.text ? menuAction('copy', 'Copy', () => { ov.close(); copyText(m.text, 'Copied'); }) : null,
      menuAction('info', 'Report', () => { ov.close(); reportMessage(m); }),
      m.user_id === meId ? menuAction('trash', 'Delete', async () => {
        ov.close();
        const ok = await confirmDialog({
          title: 'Delete message?',
          body: 'This removes the message for everyone.',
          confirmText: 'Delete',
          danger: true,
        });
        if (ok) deleteMessage(m);
      }, true) : null,
      menuAction('x', 'Cancel', () => ov.close())
    ), { sheetClass: 'gcx-menu-sheet' });
  }

  async function reportMessage(m) {
    try {
      await api.post(`/chat/global/${m.id}/report`, { reason: '' });
      toast('Report submitted');
    } catch (e) {
      toast(e.message || 'Could not report message', 'error');
    }
  }

  async function deleteMessage(m) {
    try {
      await api.del(`/chat/global/${m.id}`);
      m.deleted = true;
      m.text = null;
      m.sticker_url = null;
      m.sticker_id = null;
      m.reply_preview = m.reply_preview || null;
      messages.forEach((other) => {
        if (other.reply_preview && other.reply_preview.id === m.id) {
          other.reply_preview.deleted = true;
          other.reply_preview.text = '';
        }
      });
      renderMessages('preserve');
      toast('Message deleted');
    } catch (e) {
      toast(e.message || 'Could not delete message', 'error');
    }
  }

  function startReply(m) {
    replyingTo = m;
    replyName.textContent = displayName(m);
    replyText.textContent = previewText(m).slice(0, 80);
    replyBar.hidden = false;
    updateJumpPosition();
    composerInput.focus({ preventScroll: true });
  }

  function closeReplyBar() {
    replyingTo = null;
    replyBar.hidden = true;
    updateJumpPosition();
  }

  function syncBottomChrome() {
    const expanded = dockState !== DOCK.NONE;
    page.classList.toggle('gcx-expanded', expanded);
    /* Global Chat owns the full screen; no app tab bar here. */
    page.classList.remove('dock-none');
    if (tabbar) tabbar.style.display = 'none';
    if (expanded && quickOpen) setQuickOpen(false);
    updateJumpPosition();
  }

  function autoGrow() {
    const max = 126;
    composerInput.style.height = 'auto';
    const next = Math.min(composerInput.scrollHeight || 36, max);
    composerInput.style.height = `${Math.max(36, next)}px`;
    composerInput.style.overflowY = (composerInput.scrollHeight || 0) > max ? 'auto' : 'hidden';
    updateJumpPosition();
  }

  function updateComposer() {
    let value = composerInput.value;
    if (value.length > textLimit) {
      value = value.slice(0, textLimit);
      composerInput.value = value;
    }
    const hasText = !!value.trim();
    sendBtn.hidden = !hasText;
    const n = value.length;
    const threshold = Math.ceil(textLimit * 0.8);
    counter.hidden = n < threshold;
    counter.textContent = `${n}/${textLimit}`;
    counter.classList.toggle('at-limit', n >= textLimit);
    autoGrow();
    if (!userScrolledUp) scrollToBottom(false);
  }

  function applyPremiumInfo(info) {
    premiumInfo = info;
    myStyle = info.style || { ...FREE_STYLE };
    textLimit = Number(info.text_limit) || 200;
    composerInput.setAttribute('maxlength', String(textLimit));
    /* Existing bubbles were rendered from an older server snapshot; keep
       the viewer's own badge in sync after a purchase/refund. */
    messages.forEach((m) => {
      if (m.user_id === meId) m.badge = info.badge || null;
    });
    updateComposer();
    if (dockState === DOCK.PANEL) renderPanel();
    if (messages.length) renderMessages('preserve');
  }

  async function loadPremiumInfo() {
    try {
      const info = await api.get('/chat/premium');
      if (!disposed) applyPremiumInfo(info);
    } catch (_) {}
  }

  const prefersReduced = () => {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch (_) { return false; }
  };

  function currentVisibleHeight() {
    const vv = window.visualViewport;
    if (vv && vv.height > 0) return Math.round(vv.height);
    const app = window.Telegram && window.Telegram.WebApp;
    if (app && Number(app.viewportHeight) > 0) return Math.round(Number(app.viewportHeight));
    return Math.round(window.innerHeight);
  }

  function currentViewportTop() {
    const vv = window.visualViewport;
    return vv && vv.offsetTop > 0 ? Math.round(vv.offsetTop) : 0;
  }

  function saveKbHeight(px) {
    const next = Math.max(220, Math.min(420, Math.round(px)));
    if (Math.abs(next - kbHeight) > 4) {
      kbHeight = next;
      try { localStorage.setItem('kbHeight', String(kbHeight)); } catch (_) {}
    }
  }

  function applyPageViewport(heightPx, topPx = 0) {
    const h = Math.max(240, Math.round(heightPx));
    page.style.setProperty('--gcx-vh', `${h}px`);
    page.style.setProperty('--gcx-vtop', `${Math.max(0, Math.round(topPx))}px`);
    page.style.height = '';
    page.style.top = '';
    page.style.bottom = '';
    if (window.scrollY !== 0) window.scrollTo(0, 0);
  }

  function applyRootHeight() {
    const visible = currentVisibleHeight();
    fullHeight = Math.max(320, visible);
    applyPageViewport(fullHeight, 0);
  }

  function setDockHeight(px, { animate = false } = {}) {
    const useAnim = animate && !prefersReduced();
    panel.style.transition = useAnim ? 'height .22s cubic-bezier(.2,.8,.2,1)' : 'none';
    panel.style.height = `${Math.max(0, Math.round(px))}px`;
  }

  function setPanelShown(shown) {
    page.classList.toggle('dock-panel', !!shown);
    panel.setAttribute('aria-hidden', shown ? 'false' : 'true');
  }

  function paintDockIcon() {
    const open = dockState === DOCK.PANEL;
    page.classList.toggle('dock-panel-open', open);
    smileyBtn.classList.toggle('is-panel', open);
    smileyBtn.setAttribute('aria-label', open ? 'Keyboard' : 'Stickers');
    smileyBtn.setAttribute('aria-pressed', String(open));
  }

  function clearKeyboardWait() {
    awaitingKeyboard = false;
    if (keyboardWaitTimer) {
      clearTimeout(keyboardWaitTimer);
      keyboardWaitTimer = null;
    }
  }

  function enterKeyboardState() {
    clearKeyboardWait();
    dockState = DOCK.KEYBOARD;
    keyboardOpen = true;
    setPanelShown(false);
    setDockHeight(0, { animate: false });
    paintDockIcon();
    applyPageViewport(currentVisibleHeight(), currentViewportTop());
    syncBottomChrome();
  }

  function setDockState(next, { animate = false } = {}) {
    clearKeyboardWait();
    dockState = next;

    if (next === DOCK.NONE) {
      keyboardOpen = false;
      sawKeyboardInset = false;
      peakKbInset = 0;
      setPanelShown(false);
      setDockHeight(0, { animate });
      applyPageViewport(currentVisibleHeight(), currentViewportTop());
    } else if (next === DOCK.KEYBOARD) {
      keyboardOpen = true;
      setPanelShown(false);
      setDockHeight(0, { animate: false });
      applyPageViewport(currentVisibleHeight(), currentViewportTop());
    } else {
      keyboardOpen = false;
      sawKeyboardInset = false;
      peakKbInset = 0;
      applyPageViewport(fullHeight, 0);
      setPanelShown(true);
      setDockHeight(kbHeight, { animate });
    }

    paintDockIcon();
    syncBottomChrome();
  }

  function syncViewportNow() {
    viewportRaf = 0;
    if (disposed) return;

    const visible = currentVisibleHeight();
    const vTop = currentViewportTop();

    if (dockState === DOCK.NONE && !awaitingKeyboard) {
      fullHeight = Math.max(320, visible);
      applyPageViewport(visible, vTop);
      updateJumpPosition();
      return;
    }

    if (visible > fullHeight) {
      fullHeight = visible;
    }
    const inset = Math.max(0, fullHeight - visible);

    if (awaitingKeyboard) {
      if (inset > 100) {
        sawKeyboardInset = true;
        peakKbInset = inset;
        saveKbHeight(inset);
        enterKeyboardState();
      }
      return;
    }

    if (dockState === DOCK.KEYBOARD) {
      applyPageViewport(visible, vTop);

      if (inset > 100) {
        sawKeyboardInset = true;
        /* Only save keyboard height while expanding/peaking, never mid-close. */
        if (inset > peakKbInset) {
          peakKbInset = inset;
          saveKbHeight(inset);
        }
      } else if (sawKeyboardInset && inset < 60) {
        /* Keyboard dismissed (e.g. Android Back button without firing blur). */
        sawKeyboardInset = false;
        peakKbInset = 0;
        if (document.activeElement === composerInput) {
          composerInput.blur();
        }
        setDockState(DOCK.NONE, { animate: false });
        return;
      }

      updateJumpPosition();
      if (!userScrolledUp) scrollToBottom(false);
      return;
    }

    if (dockState === DOCK.PANEL) {
      applyPageViewport(fullHeight, 0);
      updateJumpPosition();
    }
  }

  function syncViewport() {
    if (disposed || viewportRaf) return;
    viewportRaf = requestAnimationFrame(syncViewportNow);
  }

  function togglePanel() {
    haptic('light');
    if (dockState === DOCK.PANEL) switchToKeyboard();
    else openPanel();
  }

  function openPanel(tab = 'stickers') {
    panelTab = tab;
    const fromKeyboard = dockState === DOCK.KEYBOARD || keyboardOpen;
    if (fromKeyboard) {
      const inset = Math.max(0, fullHeight - currentVisibleHeight());
      if (inset > 120) saveKbHeight(inset);
    }
    setDockState(DOCK.PANEL, { animate: !fromKeyboard });
    if (document.activeElement === composerInput) {
      composerInput.blur();
    }
    renderPanel();
    ensureStickerPacks();
  }

  function switchToKeyboard() {
    if (dockState === DOCK.KEYBOARD) {
      composerInput.focus({ preventScroll: true });
      return;
    }
    awaitingKeyboard = true;
    composerInput.focus({ preventScroll: true });
    clearTimeout(keyboardWaitTimer);
    keyboardWaitTimer = setTimeout(() => {
      if (!disposed && awaitingKeyboard) enterKeyboardState();
    }, 260);
  }

  function closePanel() {
    if (dockState === DOCK.PANEL) {
      setDockState(DOCK.NONE, { animate: true });
      return;
    }
    if (document.activeElement === composerInput) {
      composerInput.blur();
    }
    setDockState(DOCK.NONE, { animate: false });
  }

  function setPanelTab(tab) {
    panelTab = tab;
    renderPanel();
  }

  function panelTabButton(id, iconName, label) {
    return el('button', {
      class: `gcx-panel-tab${panelTab === id ? ' is-active' : ''}`,
      type: 'button',
      'aria-label': label,
      'aria-pressed': panelTab === id ? 'true' : 'false',
      onclick: () => { haptic('light'); setPanelTab(id); },
    }, icon(iconName, '', 1.8));
  }

  function renderPanel() {
    panelTabs.innerHTML = '';
    panelTabs.append(
      panelTabButton('recent', 'clock', 'Recent stickers'),
      panelTabButton('stickers', 'sticker', 'Stickers'),
    );
    panelTabs.querySelectorAll('.gcx-panel-tab').forEach((btn, idx) => {
      btn.classList.toggle('is-active',
        ['recent', 'stickers'][idx] === panelTab);
    });

    panelScroll.innerHTML = '';
    if (panelTab === 'recent') {
      renderRecentTab();
      return;
    }
    renderStickerTab();
  }

  function sectionHead(label, unlock = false) {
    const head = el('div', { class: 'gcx-section-head' },
      el('span', { class: 'gcx-section-label', text: label }));
    if (unlock) {
      head.append(el('button', {
        class: 'gcx-unlock',
        type: 'button',
        text: 'Unlock',
        onclick: () => openPremiumSheet(),
      }));
    }
    return head;
  }

  function packLocked(pk) {
    return !!(pk && pk.premium && !(premiumInfo && (premiumInfo.active || premiumInfo.is_staff)));
  }

  function stickerGrid(items, { locked = false, pack = null } = {}) {
    const grid = el('div', { class: 'gcx-grid' });
    items.forEach((s) => {
      const isLocked = locked || (pack && packLocked(pack));
      const cell = el('button', {
        class: `gcx-sticker-cell${isLocked ? ' is-locked' : ''}`,
        type: 'button',
        'aria-label': isLocked ? 'Locked premium sticker' : 'Send sticker',
        onclick: () => {
          if (isLocked) {
            openPremiumSheet();
            return;
          }
          sendSticker(s, pack);
        },
      });
      /* Telegram's preview file is always a still image (WebP/JPEG), even for
         video stickers, so the picker uses <img> for every cell. */
      cell.append(el('img', {
        src: s.preview_url || s.url,
        alt: 'Sticker',
        loading: 'lazy',
        decoding: 'async',
      }));
      if (isLocked) cell.append(el('span', { class: 'gcx-lock' }, icon('lock', '', 1.8)));
      grid.append(cell);
    });
    return grid;
  }

  function recentItems() {
    return recent.map((r) => ({
      id: r.id,
      url: r.url,
      preview_url: r.preview_url || r.url,
      is_video: !!r.is_video,
      pack_id: r.pack_id,
      premium: !!r.premium,
    }));
  }

  function renderRecentTab() {
    panelScroll.append(sectionHead('Recent'));
    const items = recentItems();
    if (!items.length) {
      panelScroll.append(el('div', {
        class: 'gcx-panel-empty',
        text: 'No recent stickers yet.',
      }));
      return;
    }
    const grid = el('div', { class: 'gcx-grid' });
    items.forEach((s) => {
      const locked = s.premium && !(premiumInfo && (premiumInfo.active || premiumInfo.is_staff));
      const cell = el('button', {
        class: `gcx-sticker-cell${locked ? ' is-locked' : ''}`,
        type: 'button',
        'aria-label': locked ? 'Locked premium sticker' : 'Send sticker',
        onclick: () => {
          if (locked) { openPremiumSheet(); return; }
          sendSticker(s, { id: s.pack_id, premium: s.premium });
        },
      });
      cell.append(el('img', {
        src: s.preview_url, alt: 'Sticker', loading: 'lazy',
      }));
      if (locked) cell.append(el('span', { class: 'gcx-lock' }, icon('lock', '', 1.8)));
      grid.append(cell);
    });
    panelScroll.append(grid);
  }

  function renderStickerTab() {
    if (stickerPacks === null) {
      panelScroll.append(el('div', {
        class: 'gcx-panel-empty',
        text: stickerError ? 'Could not load stickers.' : 'Loading stickers...',
      }));
      if (stickerError) {
        panelScroll.append(el('button', {
          class: 'gcx-retry',
          type: 'button',
          text: 'Try again',
          onclick: () => {
            stickerError = null;
            stickerPacks = null;
            renderPanel();
            ensureStickerPacks();
          },
        }));
      }
      return;
    }

    const recents = recentItems();
    if (recents.length) {
      panelScroll.append(sectionHead('Recent'));
      const grid = el('div', { class: 'gcx-grid' });
      recents.forEach((s) => {
        const locked = s.premium && !(premiumInfo && (premiumInfo.active || premiumInfo.is_staff));
        const cell = el('button', {
          class: `gcx-sticker-cell${locked ? ' is-locked' : ''}`,
          type: 'button',
          'aria-label': locked ? 'Locked premium sticker' : 'Send sticker',
          onclick: () => {
            if (locked) { openPremiumSheet(); return; }
            sendSticker(s, { id: s.pack_id, premium: s.premium });
          },
        });
        cell.append(el('img', {
          src: s.preview_url, alt: 'Sticker', loading: 'lazy',
        }));
        if (locked) cell.append(el('span', { class: 'gcx-lock' }, icon('lock', '', 1.8)));
        grid.append(cell);
      });
      panelScroll.append(grid);
    }

    if (!stickerPacks.length) {
      panelScroll.append(el('div', { class: 'gcx-panel-empty', text: 'Stickers unavailable.' }));
      return;
    }

    if (!stickerPacks.some((pk) => pk.id === activePackId)) {
      activePackId = stickerPacks[0].id;
    }

    const packRow = el('div', { class: 'gcx-pack-tabs' });
    stickerPacks.forEach((pk) => {
      packRow.append(el('button', {
        class: `gcx-pack-tab${pk.id === activePackId ? ' is-active' : ''}`,
        type: 'button',
        text: pk.title,
        onclick: () => {
          haptic('light');
          activePackId = pk.id;
          renderPanel();
        },
      }));
    });
    panelScroll.append(packRow);

    const pk = stickerPacks.find((item) => item.id === activePackId);
    if (!pk) return;
    const locked = packLocked(pk);
    panelScroll.append(sectionHead(locked ? 'Premium stickers' : pk.title, locked));
    panelScroll.append(stickerGrid(pk.stickers || [], { locked, pack: pk }));
  }

  function renderEmojiTab() {
    panelScroll.append(sectionHead('Emoji'));
    const grid = el('div', { class: 'gcx-grid' });
    EMOJI.forEach((emoji) => {
      grid.append(el('button', {
        class: 'gcx-emoji-cell',
        type: 'button',
        'aria-label': `Insert ${emoji}`,
        text: emoji,
        onclick: () => insertEmoji(emoji),
      }));
    });
    panelScroll.append(grid);
  }

  function insertEmoji(emoji) {
    const start = composerInput.selectionStart ?? composerInput.value.length;
    const end = composerInput.selectionEnd ?? start;
    composerInput.value = composerInput.value.slice(0, start)
      + emoji + composerInput.value.slice(end);
    const pos = start + emoji.length;
    updateComposer();
    /* Keep the panel open: focusing the composer would switch back to the
       keyboard and dismiss the picker. */
    if (dockState !== DOCK.PANEL) composerInput.focus({ preventScroll: true });
    try { composerInput.setSelectionRange(pos, pos); } catch (_) {}
  }

  async function ensureStickerPacks() {
    if (stickerPacks !== null) return stickerPacks;
    if (stickerLoad) return stickerLoad;
    stickerLoad = (async () => {
      try {
        const res = await api.get('/chat/stickers');
        if (disposed) return null;
        stickerPacks = res.packs || [];
        stickerError = null;
        if (dockState === DOCK.PANEL) renderPanel();
        return stickerPacks;
      } catch (e) {
        if (disposed) return null;
        stickerError = e;
        if (dockState === DOCK.PANEL) renderPanel();
        toast(e.message || 'Could not load stickers', 'error');
        return null;
      } finally {
        stickerLoad = null;
      }
    })();
    return stickerLoad;
  }

  function preloadStickerAssets() {
    // Warm metadata and a small set of previews while the user is reading.
    // Preloading hundreds of proxied files floods the network and makes the
    // panel slower, so keep it to a few at a time.
    ensureStickerPacks().then((packs) => {
      if (!packs || disposed) return;
      if (!stickerIdleRendered) {
        stickerIdleRendered = true;
        const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
        idle(() => { if (!disposed) renderPanel(); }, { timeout: 1200 });
      }
      const urls = [];
      for (const pack of packs) {
        for (const sticker of pack.stickers || []) {
          const url = sticker.preview_url || sticker.url;
          if (url) urls.push(url);
          if (urls.length >= 24) break;
        }
        if (urls.length >= 24) break;
      }
      let next = 0;
      let active = 0;
      const pump = () => {
        while (active < 3 && next < urls.length) {
          const img = new Image();
          active += 1;
          img.onload = img.onerror = () => { active -= 1; pump(); };
          img.src = urls[next++];
        }
      };
      pump();
    }).catch(() => {});
  }

  function rememberRecent(sticker, pack) {
    const entry = {
      id: sticker.id,
      url: sticker.url,
      preview_url: sticker.preview_url || sticker.url,
      is_video: !!sticker.is_video,
      pack_id: pack?.id || null,
      premium: !!(pack?.premium),
    };
    recent = [entry, ...recent.filter((x) => x.id !== entry.id)].slice(0, 24);
    writeRecent(recent);
  }

  function openPremiumSheet() {
    /* Every Premium entry point in the app opens the same page, so the
       locked sticker panel and the profile row never disagree. */
    navigate('/premium');
  }

  function optimisticMessage(kind, payload) {
    const id = `local-${++localSeq}`;
    const now = new Date().toISOString();
    const reply = replyingTo ? {
      id: replyingTo.id,
      name: displayName(replyingTo),
      text: (previewText(replyingTo) || '').slice(0, 80),
      message_type: replyingTo.message_type,
      deleted: !!replyingTo.deleted,
    } : null;
    const m = {
      id,
      user_id: meId,
      name: myName(),
      photo_url: myPhoto(),
      text: kind === 'text' ? payload.text : null,
      message_type: kind,
      sticker_id: kind === 'sticker' ? payload.sticker_id : null,
      sticker_pack_id: kind === 'sticker' ? (payload.pack_id || null) : null,
      sticker_url: kind === 'sticker' ? payload.sticker_url : null,
      sticker_preview_url: kind === 'sticker' ? (payload.sticker_preview_url || null) : null,
      sticker_is_video: kind === 'sticker' ? !!payload.sticker_is_video : null,
      reply_to_message_id: replyingTo ? replyingTo.id : null,
      reply_preview: reply,
      deleted: false,
      style: myStyle,
      badge: premiumInfo?.badge || store.me?.badge || null,
      created_at: now,
      _status: 'sending',
      _body: payload.body,
    };
    return m;
  }

  function retryMessage(m) {
    if (m._status !== 'failed' || !m._body) return;
    m._status = 'sending';
    patchMessageNode(m);
    dispatchSend(m, m._body);
  }

  async function dispatchSend(local, body) {
    try {
      const server = await api.post('/chat/global', body);
      if (disposed) return;
      const dupIdx = messages.findIndex((x) => x.id === server.id);
      if (dupIdx >= 0) messages.splice(dupIdx, 1);
      const idx = messages.findIndex((x) => x.id === local.id);
      if (idx >= 0) messages[idx] = server;
      else messages.push(server);
      sortMessages();
      rememberTs(server);
      closeReplyBar();
      if (!promoteLocalNode(local.id, server)) {
        renderMessages('bottom');
      } else if (!userScrolledUp) {
        scrollToBottom(false);
      }
      api.post('/chat/global/read').catch(() => {});
    } catch (e) {
      if (disposed) return;
      local._status = 'failed';
      patchMessageNode(local);
      if (e.status === 429 || e.code === 'RATE_LIMITED') toast('Slow down a little.', 'error');
      else toast(e.message || 'Could not send message', 'error');
    }
  }

  function sendText() {
    const value = composerInput.value;
    const text = value.trim();
    if (!text) return;
    if (text.length > textLimit) {
      updateComposer();
      toast(`Max ${textLimit} characters`, 'error');
      return;
    }
    const body = { type: 'text', text };
    if (replyingTo) body.reply_to_message_id = replyingTo.id;
    const local = optimisticMessage('text', { text, body });
    messages.push(local);
    sortMessages();
    composerInput.value = '';
    updateComposer();
    closeReplyBar();
    haptic('light');
    appendIncremental([local], 'bottom');
    dispatchSend(local, body);
  }

  function sendSticker(sticker, pack) {
    if (!sticker || !sticker.id) return;
    const body = { type: 'sticker', sticker_id: sticker.id };
    if (replyingTo) body.reply_to_message_id = replyingTo.id;
    const local = optimisticMessage('sticker', {
      sticker_id: sticker.id,
      /* The sent message uses the full media file, not the still preview. */
      sticker_url: sticker.url,
      sticker_preview_url: sticker.preview_url || null,
      sticker_is_video: !!sticker.is_video,
      pack_id: pack?.id || null,
      body,
    });
    messages.push(local);
    sortMessages();
    rememberRecent(sticker, pack);
    haptic('light');
    closeReplyBar();
    appendIncremental([local], 'bottom');
    dispatchSend(local, body);
  }

  async function loadOlder() {
    if (loadingOlder || noMoreHistory || loadingInitial) return;
    if (!oldestTs) return;
    loadingOlder = true;
    showOlderSpinner(true);
    const prevHeight = scrollEl.scrollHeight;
    const prevTop = scrollEl.scrollTop;
    try {
      const res = await api.get('/chat/global', { before: oldestTs, limit: PAGE_SIZE });
      if (disposed) return;
      const items = res.items || [];
      if (!items.length) {
        noMoreHistory = true;
        return;
      }
      const existing = new Set(messages.map((m) => m.id));
      items.forEach((m) => {
        if (!existing.has(m.id)) {
          messages.push(m);
          existing.add(m.id);
        }
      });
      sortMessages();
      oldestTs = items[0].created_at;
      if (items.length < PAGE_SIZE) noMoreHistory = true;
      showOlderSpinner(false);
      loadingOlder = false;
      renderMessages('preserve');
      requestAnimationFrame(() => {
        scrollEl.scrollTop = prevTop + (scrollEl.scrollHeight - prevHeight);
      });
    } catch (e) {
      toast(e.message || 'Could not load older messages', 'error');
    } finally {
      loadingOlder = false;
      showOlderSpinner(false);
    }
  }

  async function pollNewMessages() {
    if (disposed || loadingInitial || !lastTs) return;
    try {
      const near = nearBottom();
      const fresh = await api.get('/chat/global', { after: lastTs, limit: 50 });
      if (disposed) return;
      const items = fresh.items || [];
      if (!items.length) return;
      const existing = new Set(messages.map((m) => m.id));
      const added = [];
      let incoming = 0;
      items.forEach((m) => {
        if (existing.has(m.id)) return;
        messages.push(m);
        existing.add(m.id);
        added.push(m);
        if (m.user_id !== meId) incoming += 1;
      });
      if (!added.length) return;
      sortMessages();
      const latest = added[added.length - 1];
      if (!lastTs || latest.created_at > lastTs) lastTs = latest.created_at;
      if (!oldestTs || added[0].created_at < oldestTs) oldestTs = added[0].created_at;
      if (near) {
        clearUnread();
        appendIncremental(added, 'bottom');
      } else {
        unread += incoming;
        appendIncremental(added, 'live');
        updateJump();
      }
    } catch (_) {}
  }

  function setOnline(n) {
    onlineState = true;
    onlineCount = Math.max(0, Number(n) || 0);
    onlineLine.classList.add('is-online');
    onlineText.textContent = `${onlineCount} online`;
  }

  function setOffline() {
    onlineState = false;
    onlineLine.classList.remove('is-online');
    onlineText.textContent = 'Connecting...';
  }

  async function updatePresence() {
    if (!navigator.onLine) { setOffline(); return; }
    try {
      const res = await api.post('/chat/global/read');
      if (!disposed) setOnline(res.online);
    } catch (_) {
      if (!disposed) setOffline();
    }
  }

  async function boot() {
    loadingInitial = true;
    loadError = null;
    renderMessages('preserve');
    loadPremiumInfo();
    try {
      const res = await api.get('/chat/global', { limit: PAGE_SIZE });
      if (disposed) return;
      messages = (res.items || []).slice();
      sortMessages();
      lastTs = newestServerTs() || res.now || new Date().toISOString();
      oldestTs = oldestServerTs();
      loadingInitial = false;
      renderMessages('bottom');
      updatePresence();
    } catch (e) {
      if (disposed) return;
      loadingInitial = false;
      loadError = e;
      renderMessages('preserve');
      setOffline();
    }
  }

  composerInput.addEventListener('input', updateComposer);
  composerInput.addEventListener('focus', () => {
    clearTimeout(blurTimer);
    if (dockState === DOCK.PANEL && !awaitingKeyboard) {
      switchToKeyboard();
    } else if (dockState === DOCK.NONE) {
      setDockState(DOCK.KEYBOARD, { animate: false });
    }
    syncViewport();
    setTimeout(() => { if (!disposed && !userScrolledUp) scrollToBottom(false); }, 180);
  });
  composerInput.addEventListener('blur', () => {
    keyboardOpen = false;
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      if (disposed) return;
      if (dockState === DOCK.KEYBOARD && !awaitingKeyboard) {
        setDockState(DOCK.NONE, { animate: false });
      }
    }, 80);
  });
  composerInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendText();
    }
  });

  smileyBtn.addEventListener('pointerdown', (e) => e.preventDefault());
  sendBtn.addEventListener('pointerdown', (e) => e.preventDefault());
  replyClose.addEventListener('pointerdown', (e) => e.preventDefault());

  replyBar.addEventListener('click', (e) => {
    if (e.target === replyClose || replyClose.contains(e.target)) return;
    if (replyingTo) scrollToMessage(replyingTo.id);
  });

  scrollEl.addEventListener('click', (e) => {
    if (dockState === DOCK.NONE) return;
    if (e.target.closest('button, a, input, textarea, .gcx-panel')) return;
    closePanel();
  });

  scrollEl.addEventListener('scroll', () => {
    const up = !nearBottom();
    if (up !== userScrolledUp) {
      userScrolledUp = up;
      if (!up) clearUnread();
      updateJump();
    }
    if (scrollEl.scrollTop < 60 && !loadingOlder && !noMoreHistory
        && !loadingInitial && messages.length) {
      loadOlder();
    }
  });

  applyRootHeight();
  setDockState(DOCK.NONE);
  setBackButton(true, () => {
    if (quickOpen) {
      setQuickOpen(false);
      return;
    }
    if (dockState === DOCK.PANEL) {
      closePanel();
      return;
    }
    if (document.activeElement === composerInput || keyboardOpen || dockState === DOCK.KEYBOARD) {
      composerInput.blur();
      setDockState(DOCK.NONE, { animate: false });
      return;
    }
    if (window.history.length > 1) history.back();
    else navigate('/');
  });
  const tgViewport = window.Telegram && window.Telegram.WebApp;
  try {
    tgViewport?.expand?.();
    tgViewport?.disableVerticalSwipes?.();
  } catch (_) {}
  if (tgViewport && typeof tgViewport.onEvent === 'function') {
    try { tgViewport.onEvent('viewportChanged', syncViewport); } catch (_) {}
  }
  window.addEventListener('online', updatePresence);
  window.addEventListener('offline', setOffline);
  window.addEventListener('resize', syncViewport);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncViewport);
    window.visualViewport.addEventListener('scroll', syncViewport);
  }
  if (typeof ResizeObserver !== 'undefined') {
    bottomResizeObserver = new ResizeObserver(updateJumpPosition);
    bottomResizeObserver.observe(bottomArea);
  }

  onCleanup(() => {
    disposed = true;
    clearInterval(pollIv);
    clearInterval(presenceIv);
    clearTimeout(blurTimer);
    clearTimeout(keyboardWaitTimer);
    if (viewportRaf) cancelAnimationFrame(viewportRaf);
    tapTimers.forEach((t) => clearTimeout(t));
    if (bottomResizeObserver) bottomResizeObserver.disconnect();
    if (videoObserver) videoObserver.disconnect();
    stickerMediaPool.clear();
    window.removeEventListener('online', updatePresence);
    if (tgViewport && typeof tgViewport.offEvent === 'function') {
      try { tgViewport.offEvent('viewportChanged', syncViewport); } catch (_) {}
    }
    window.removeEventListener('offline', setOffline);
    window.removeEventListener('resize', syncViewport);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', syncViewport);
      window.visualViewport.removeEventListener('scroll', syncViewport);
    }
    if (topbar) topbar.style.display = '';
    if (tabbar) tabbar.style.display = '';
    document.body.classList.remove('gcx-active');
    try { drawer?.close?.(); } catch (_) {}
  });

  updateComposer();
  autoGrow();
  renderMessages('preserve');
  requestAnimationFrame(updateJumpPosition);
  boot();
  preloadStickerAssets();
  pollIv = setInterval(pollNewMessages, 2500);
  presenceIv = setInterval(updatePresence, 30000);
}
