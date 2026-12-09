import { el } from './ui.js?v=20261209a';

/* The only frontend badge map. To add a badge, add one entry here and one
   entry to BADGES in backend/app/status.py. Unknown ids render nothing. */
const BADGE_SVG = {
  star: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' role='img' aria-label='Premium'>
<polygon points='12,12.6 12.00,2.00 9.35,8.96' fill='#FFE08A'/>
<polygon points='12,12.6 12.00,2.00 14.65,8.96' fill='#E0A526'/>
<polygon points='12,12.6 22.08,9.32 14.65,8.96' fill='#FFE08A'/>
<polygon points='12,12.6 22.08,9.32 16.28,13.99' fill='#E0A526'/>
<polygon points='12,12.6 18.23,21.18 16.28,13.99' fill='#FFE08A'/>
<polygon points='12,12.6 18.23,21.18 12.00,17.10' fill='#E0A526'/>
<polygon points='12,12.6 5.77,21.18 12.00,17.10' fill='#FFE08A'/>
<polygon points='12,12.6 5.77,21.18 7.72,13.99' fill='#E0A526'/>
<polygon points='12,12.6 1.92,9.32 7.72,13.99' fill='#FFE08A'/>
<polygon points='12,12.6 1.92,9.32 9.35,8.96' fill='#E0A526'/>
</svg>`,
  shield: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='-30 -36 60 72' role='img' aria-label='Admin'>
  <path d='M0,-30 L-24,-22 L-24,2 C-24,18 -12,27 0,32Z' fill='#5AB0FF'/>
  <path d='M0,-30 L24,-22 L24,2 C24,18 12,27 0,32Z' fill='#2F7FE0'/>
  <path d='M-10,2 L-3,9 L11,-7' fill='none' stroke='#FFFFFF' stroke-width='5' stroke-linecap='round' stroke-linejoin='round'/>
</svg>`,
};

/* Badges whose artwork is a full SVG file instead of inline paths. The server
   badge list is still the source of truth for whether one can be selected. */
const BADGE_ASSET = {
  verified: '/Badge/004_5222349734202595249.svg',
  waifu: '/Badge/031_5226660966539743182.svg',
};

const BADGE_LABEL = {
  star: 'Premium',
  shield: 'Admin',
  verified: 'Verified',
  waifu: 'Waifu',
};

/* What the badge is called when the user is choosing it. The label above is
   the meaning of the badge; the name is the artwork itself. */
const BADGE_NAME = {
  star: 'Star',
  shield: 'Admin shield',
  verified: 'Verified',
  waifu: 'Waifu',
};

const _parsed = new Map();

function svgFor(badge, size) {
  if (!_parsed.has(badge)) {
    const doc = new DOMParser().parseFromString(BADGE_SVG[badge], 'image/svg+xml');
    _parsed.set(badge, doc.documentElement);
  }
  const svg = _parsed.get(badge).cloneNode(true);
  svg.removeAttribute('width');
  svg.setAttribute('height', String(size));
  svg.style.height = `${size}px`;
  svg.style.width = 'auto';
  svg.style.display = 'block';
  svg.style.pointerEvents = 'none';
  return svg;
}

function assetFor(badge, size) {
  const img = el('img', {
    class: 'wr-badge-img',
    src: BADGE_ASSET[badge],
    alt: '',
    'aria-hidden': 'true',
    draggable: 'false',
  });
  img.style.height = `${size}px`;
  img.style.width = `${size}px`;
  img.style.objectFit = 'contain';
  img.style.display = 'block';
  img.style.pointerEvents = 'none';
  return img;
}

/* Exact star glyph for currency/UI use, without badge semantics. */
export function starIcon(size = 16) {
  const svg = svgFor('star', size);
  svg.removeAttribute('role');
  svg.removeAttribute('aria-label');
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}

/* Badge wrapper. `onClick` is only supplied for the viewer's OWN badge so
   that other people's badges stay non-interactive. */
export function badgeEl(badge, { size = 16, onClick = null } = {}) {
  if (!badge || (!BADGE_SVG[badge] && !BADGE_ASSET[badge])) return null;
  const label = BADGE_LABEL[badge] || BADGE_NAME[badge] || 'Badge';
  const wrap = el('span', {
    class: 'wr-badge' + (onClick ? ' is-tappable' : ''),
    'aria-label': onClick
      ? (badge === 'star' ? 'Premium badge' : `Change your ${label} badge`)
      : label,
    title: label,
  });
  wrap.style.height = `${size}px`;
  wrap.style.marginLeft = '4px';
  wrap.style.pointerEvents = onClick ? 'auto' : 'none';
  wrap.draggable = false;
  wrap.addEventListener('contextmenu', (e) => e.preventDefault());
  wrap.append(BADGE_ASSET[badge] ? assetFor(badge, size) : svgFor(badge, size));
  if (onClick) {
    wrap.setAttribute('role', 'button');
    wrap.tabIndex = 0;
    wrap.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }
    });
  }
  return wrap;
}

export function badgeLabel(badge) {
  return BADGE_LABEL[badge] || '';
}

export function badgeName(badge) {
  return BADGE_NAME[badge] || BADGE_LABEL[badge] || '';
}

/* Name + badge on one line. Names are always text nodes. */
export function nameWithBadge(name, badge, {
  size = 16,
  onClick = null,
  nameClass = 'wr-name-text',
  wrapClass = 'wr-name',
} = {}) {
  const wrap = el('span', { class: wrapClass },
    el('span', { class: nameClass, text: name || '' }),
  );
  const badgeNode = badgeEl(badge, { size, onClick });
  if (badgeNode) wrap.append(badgeNode);
  return wrap;
}
