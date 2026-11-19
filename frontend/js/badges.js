import { el } from './ui.js?v=20261119c';

/* The only frontend badge map. To add a badge, add one entry here and one
   entry to BADGES in backend/app/status.py. Unknown ids render nothing. */
const BADGE_SVG = {
  star: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='120 156 140 134' role='img' aria-label='Premium'>
  <polygon points='190,230 173.5,207.3 190,160' fill='#FFDA7C'/>
  <polygon points='190,230 190,160 206.5,207.3' fill='#DFA52A'/>
  <polygon points='190,230 206.5,207.3 256.6,208.4' fill='#FFDA7C'/>
  <polygon points='190,230 256.6,208.4 216.6,238.7' fill='#DFA52A'/>
  <polygon points='190,230 216.6,238.7 231.1,286.6' fill='#FFDA7C'/>
  <polygon points='190,230 231.1,286.6 190,258' fill='#DFA52A'/>
  <polygon points='190,230 190,258 148.9,286.6' fill='#FFDA7C'/>
  <polygon points='190,230 148.9,286.6 163.4,238.7' fill='#DFA52A'/>
  <polygon points='190,230 163.4,238.7 123.4,208.4' fill='#FFDA7C'/>
  <polygon points='190,230 123.4,208.4 173.5,207.3' fill='#DFA52A'/>
</svg>`,
  shield: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='-30 -36 60 72' role='img' aria-label='Admin'>
  <path d='M0,-30 L-24,-22 L-24,2 C-24,18 -12,27 0,32Z' fill='#5AB0FF'/>
  <path d='M0,-30 L24,-22 L24,2 C24,18 12,27 0,32Z' fill='#2F7FE0'/>
  <path d='M-10,2 L-3,9 L11,-7' fill='none' stroke='#FFFFFF' stroke-width='5' stroke-linecap='round' stroke-linejoin='round'/>
</svg>`,
};

const BADGE_LABEL = {
  star: 'Premium',
  shield: 'Admin',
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

/* Badge wrapper. `onClick` is only supplied for the viewer's OWN badge so
   that other people's badges stay non-interactive. */
export function badgeEl(badge, { size = 16, onClick = null } = {}) {
  if (!badge || !BADGE_SVG[badge]) return null;
  const label = BADGE_LABEL[badge] || 'Badge';
  const wrap = el('span', {
    class: 'wr-badge' + (onClick ? ' is-tappable' : ''),
    'aria-label': onClick ? `Change your ${label} badge` : label,
    title: label,
  });
  wrap.style.height = `${size}px`;
  wrap.style.marginLeft = '4px';
  wrap.style.pointerEvents = onClick ? 'auto' : 'none';
  wrap.draggable = false;
  wrap.addEventListener('contextmenu', (e) => e.preventDefault());
  wrap.append(svgFor(badge, size));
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
