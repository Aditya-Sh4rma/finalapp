import { Coin } from './coin.js?v=20261209b';

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v !== undefined && v !== null && v !== false) {
      node.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

const I = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h5v-6h4v6h5V9.5"/>',
  house: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  'gamepad-2': '<line x1="6" x2="10" y1="11" y2="11"/><line x1="8" x2="8" y1="9" y2="13"/><line x1="15" x2="15.01" y1="12" y2="12"/><line x1="18" x2="18.01" y1="10" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"/>',
  'shopping-cart': '<path d="m2.05 2.05 1.099-.028a1 1 0 0 1 1.008.815l2.69 14.347A1 1 0 0 0 7.83 18H18"/><path d="M4.563 5h16.435a1 1 0 0 1 .981 1.204l-1.026 6.226A2 2 0 0 1 18.962 14H6.25"/><circle cx="18" cy="20" r="2"/><circle cx="8" cy="20" r="2"/>',
  'user-round': '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  'notebook-pen': '<path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4"/><path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><path d="M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z"/>',
  menu: '<path d="M4 5h16"/><path d="M4 12h16"/><path d="M4 19h16"/>',
  ellipsis: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
  'refresh-cw': '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M3 21v-5h5"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  'music-2': '<path d="m19 6-5.2-3.9a.5.5 0 0 0-.8.4V18"/><circle cx="9" cy="18" r="4"/>',
  'plus-circle': '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/><path d="M12 8v8"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  'user-plus': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>',
  crown: '<path d="M3 8l4.5 3L12 4l4.5 7L21 8l-1.5 11h-15z"/><path d="M5 19h14"/>',
  zap: '<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5z"/>',
  gavel: '<path d="M14 4l6 6"/><path d="M11 7l6 6"/><path d="M13 5 5.5 12.5a2.1 2.1 0 0 0 3 3L16 8"/><path d="M3 21h9"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/>',
  chat: '<path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1L3 21l1.6-4.2A8.5 8.5 0 1 1 21 12z"/>',
  bell: '<path d="M18 9a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  heart: '<path d="M12 21C7 16.6 3 13.3 3 9.3 3 6.4 5.2 4 8 4c1.6 0 3 .8 4 2 1-1.2 2.4-2 4-2 2.8 0 5 2.4 5 5.3 0 4-4 7.3-9 11.7z"/>',
  'heart-filled': '<path fill="currentColor" stroke="none" d="M12 21C7 16.6 3 13.3 3 9.3 3 6.4 5.2 4 8 4c1.6 0 3 .8 4 2 1-1.2 2.4-2 4-2 2.8 0 5 2.4 5 5.3 0 4-4 7.3-9 11.7z"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>',
  arrowUp: '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
  arrowDown: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  'key-round': '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  headphones: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06A2 2 0 1 1 7.08 4.2l.06.06a1.7 1.7 0 0 0 1.87.34h.08a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55h.09a1.7 1.7 0 0 0 1.86-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.08a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trophy: '<path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v6a5 5 0 0 1-10 0z"/><path d="M7 6H4a2 2 0 0 0 2 4"/><path d="M17 6h3a2 2 0 0 1-2 4"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h6M14 18h6"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="12" cy="18" r="2"/>',
  tag: '<path d="M12 2H2v10l9.3 9.3a2 2 0 0 0 2.8 0l7.2-7.2a2 2 0 0 0 0-2.8z"/><circle cx="7" cy="7" r="1.2"/>',
  swap: '<path d="M17 3l4 4-4 4"/><path d="M21 7H8"/><path d="M7 21l-4-4 4-4"/><path d="M3 17h13"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  keyboard: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.001M10 8h.001M14 8h.001M18 8h.001M8 12h.001M12 12h.001M16 12h.001M7 16h10"/>',
  gift: '<rect x="3" y="8" width="18" height="4"/><path d="M12 8v13"/><path d="M19 12v9H5v-9"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  'badge-check': '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  camera: '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/>',
  'star-filled': '<path fill="currentColor" stroke="none" d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  coins: '<circle cx="9" cy="9" r="6"/><path d="M14.5 5.3A6 6 0 1 1 8.3 14.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  gem: '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M12 3l-4 6 4 12 4-12-4-6"/>',
  volumeOn: '<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
  volumeOff: '<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M22 9l-6 6M16 9l6 6"/>',
  sticker:
    '<circle cx="12" cy="12" r="8.5"/><circle cx="9.2" cy="10.2" r="1.05" fill="currentColor" stroke="none"/><circle cx="14.8" cy="10.2" r="1.05" fill="currentColor" stroke="none"/><path d="M8.8 14.4C9.55 15.65 10.7 16.25 12 16.25C13.3 16.25 14.45 15.65 15.2 14.4"/>',
  reply:
    '<path d="M9 17l-6-6 6-6"/><path d="M3 11h13a6 6 0 0 1 6 6v2"/>',
  smile:
    '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
  users_online:
    '<circle cx="9" cy="7" r="4"/><path d="M2 21c0-3.5 3-6 7-6"/><circle cx="17" cy="12" r="3"/><path d="M22 19c0-2-1.5-4-4-4"/>',
  fire: '<path d="M12 22c4.4 0 7-2.8 7-6.7 0-3.3-2-5.6-3.5-7.3C14 6.3 13 4.5 13 2c-3 2-4.2 4.6-4.2 6.9 0 1.2.3 2.2.7 3-1.5-.4-2.4-1.7-2.7-3C5.6 10.4 5 12.3 5 14.3 5 19.2 7.6 22 12 22z"/>',
  sofa: '<path d="M20 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v3"/><path d="M2 16a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0z"/><path d="M4 18v2"/><path d="M20 18v2"/><path d="M12 4v9"/>',
  market: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
};

export function icon(name, cls = '', strokeWidth = 2) {
  const span = el('span', { class: `ic ${cls}`.trim(), style: 'display:inline-flex;line-height:0' });
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${I[name] || ''}</svg>`;
  return span;
}

export function fmt(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  return Number(n).toLocaleString('en-US');
}

export function timeAgo(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 604800) return `${Math.floor(s / 86400)}d ago`;
  return d.toLocaleDateString();
}

export function fmtTime(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function countdownParts(msLeft) {
  const t = Math.max(0, Math.floor(msLeft / 1000));
  return {
    d: Math.floor(t / 86400),
    h: Math.floor((t % 86400) / 3600),
    m: Math.floor((t % 3600) / 60),
    s: t % 60,
    done: t <= 0,
  };
}

export function coinIcon(size = 18) {
  return Coin(size);
}

/* Hand-cut gem used everywhere rarity is shown. Keeps the colour coding
   but replaces the mixed-platform emoji with one crisp vector mark. */
export function rarityGem(color, size = 10) {
  const gem = el('span', {
    class: 'rarity-gem',
    style: `--rc:${color || '#9691AE'};--rg:${size}px`,
    'aria-hidden': 'true',
  });
  gem.innerHTML = '<svg viewBox="0 0 12 12" fill="none">'
    + '<path d="M6 1.05 10.95 6 6 10.95 1.05 6Z" fill="currentColor"/>'
    + '<path d="M6 1.05 10.95 6 6 10.95 1.05 6Z" stroke="rgba(255,255,255,.55)" stroke-width=".7"/>'
    + '<path d="M3.35 6h5.3M6 3.35v5.3" stroke="rgba(255,255,255,.55)" stroke-width=".65" stroke-linecap="round"/>'
    + '</svg>';
  return gem;
}

export function rarityBadge(rarityName, rarityEmoji, rarityColor) {
  return el('span', {
    class: 'rarity-badge',
    style: `--rc:${rarityColor || '#9691AE'}`,
  },
    rarityGem(rarityColor, 9),
    el('span', { text: rarityName }),
  );
}

/* Compact crest used by the topbar and the launch gate. */
export function brandMark(size = 32) {
  const mark = el('span', {
    class: 'brand-mark',
    style: `--bm:${size}px`,
    'aria-hidden': 'true',
  });
  mark.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" '
    + 'stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M6.4 8.1 5.2 3.6l4.3 2.5"/>'
    + '<path d="M17.6 8.1l1.2-4.5-4.3 2.5"/>'
    + '<path d="M5.45 9.15c.12 4.9 2.72 8.35 6.55 11.15 3.83-2.8 6.43-6.25 6.55-11.15-2.02-.86-4.2-1.29-6.55-1.29s-4.53.43-6.55 1.29Z"/>'
    + '<path d="M8.2 11.65c.82-.53 1.72-.53 2.42 0M13.38 11.65c.82-.53 1.72-.53 2.42 0"/>'
    + '<path d="m12 13.55.9 1.35h-1.8z" fill="currentColor" stroke="none"/>'
    + '<path d="M8.85 16.25c1.9 1.18 4.4 1.18 6.3 0"/>'
    + '</svg>';
  return mark;
}

export function charCard(c, { count = null, onClick = null, sub = null } = {}) {
  const card = el('div', { class: 'char-card' });
  const art = buildCharArt(c);
  if (count !== null && count !== undefined) {
    art.append(el('span', { class: 'count-chip', text: `x${count}` }));
  }
  if (sub) {
    art.append(el('span', {
      class: 'count-chip',
      style: 'left:8px;right:auto;top:8px;background:' + sub.color,
      text: sub.text,
    }));
  }

  const info = el('div', { class: 'char-info' },
    el('div', { class: 'char-name', title: c.name, text: c.name }),
    el('div', { class: 'char-sub' },
      el('span', { text: `ID #${c.id}` }),
      el('span', {
        class: 'char-rarity',
        style: `--rc:${c.rarity_color || '#9691AE'}`,
      },
        rarityGem(c.rarity_color, 8),
        el('span', { text: c.rarity_name || '' }),
      ),
    ),
    el('div', { class: 'char-sub' },
      el('span', { class: 'char-anime', text: c.anime || '' }),
      c.value ? el('span', { class: 'gold fw-700', text: `≈${fmt(c.value)}` }) : null,
    ),
  );

  card.append(art, info);
  if (onClick) card.addEventListener('click', onClick);
  return card;
}

export function artImg(c, className = '', style = '') {
  const rc = c?.rarity_color || '#9691AE';
  const initial = (c?.name || '?').trim()[0] || '?';
  const mkFallback = () => el('div',
    { class: `art-fallback ${className}`.trim(), style: `--rc:${rc};${style}` },
    el('div', { class: 'af-glyph', text: initial }),
    el('div', { class: 'af-name', text: c?.name || '' }),
  );

  const ver = window.__IMG_VER || '1';
  const sources = [];
  if (c?.id != null)
    sources.push(`/api/v1/characters/${c.id}/image${ver ? '?v=' + ver : ''}`);
  if (c?.img_url) sources.push(c.img_url);
  if (c?.img_url && c.img_url.includes('graph.org/file/'))
    sources.push(c.img_url.replace('graph.org', 'telegra.ph'));
  if (!sources.length) return mkFallback();

  let idx = 0;
  const img = el('img', {
    class: className,
    src: sources[0],
    loading: 'lazy',
    decoding: 'async',
    alt: c?.name || '',
    referrerpolicy: 'no-referrer',
    style,
  });
  img.addEventListener('error', () => {
    idx += 1;
    if (idx < sources.length) img.src = sources[idx];
    else img.replaceWith(mkFallback());
  });
  return img;
}

export function buildCharArt(c, { aspect = null } = {}) {
  const rc = c.rarity_color || '#9691AE';
  const style = `--rc:${rc}` + (aspect ? `;aspect-ratio:${aspect}` : '');
  const art = el('div', { class: 'char-art rarity-ring', style });
  const initial = (c.name || '?').trim()[0] || '?';

  const fallback = () => {
    const fb = el('div', { class: 'art-fallback' },
      el('div', { class: 'af-glyph', text: initial }),
      el('div', { class: 'af-name', text: c.name || '' }),
      el('div', { class: 'af-anime', text: c.anime || '' }),
    );
    /* Replace only the image. Clearing the whole frame used to wipe the
       count chip, favourite heart and locked/ready badges. */
    if (img.isConnected && img.parentNode === art) img.replaceWith(fb);
    else if (!art.querySelector('.art-fallback')) art.prepend(fb);
  };

  const ver = window.__IMG_VER || '1';
  const sources = [];
  if (c.id != null)
    sources.push(`/api/v1/characters/${c.id}/image${ver ? '?v=' + ver : ''}`);
  if (c.img_url) sources.push(c.img_url);
  if (c.img_url && c.img_url.includes('graph.org/file/'))
    sources.push(c.img_url.replace('graph.org', 'telegra.ph'));

  let idx = 0;
  const advance = () => {
    idx += 1;
    if (idx < sources.length) img.src = sources[idx];
    else fallback();
  };

  const img = el('img', {
    src: sources[0] || '',
    loading: 'lazy',
    decoding: 'async',
    alt: c.name || '',
    referrerpolicy: 'no-referrer',
  });
  img.addEventListener('error', advance);
  img.addEventListener('load', () => { if (!img.naturalWidth) advance(); });

  if (!sources.length) fallback();
  else art.append(img);
  return art;
}

export function skeletonGrid(n = 6) {
  const grid = el('div', { class: 'skel-grid' });
  for (let i = 0; i < n; i++) {
    grid.append(el('div', { class: 'skel-card' },
      el('div', { class: 'skeleton skel-img' }),
      el('div', { class: 'skeleton skel-line' }),
      el('div', { class: 'skeleton skel-line', style: 'width:60%' }),
    ));
  }
  return grid;
}

export function emptyState(iconName, title, subtitle, actionEl = null) {
  return el('div', { class: 'empty-state' },
    iconName ? el('div', { class: 'es-icon' }, icon(iconName)) : null,
    el('h3', { text: title }),
    el('p', { text: subtitle }),
    actionEl,
  );
}

export function toast(message, type = '') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const t = el('div', { class: `toast ${type}`, text: message });
  root.append(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 260);
  }, 2600);
}

export function copyText(value, message = 'Copied') {
  const text = String(value ?? '');
  const done = () => toast(message);
  const fallback = () => {
    const ta = el('textarea', { readonly: '', value: text });
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { /* noop */ }
    ta.remove();
    if (ok) done(); else toast('Could not copy', 'error');
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done, fallback);
  } else {
    fallback();
  }
}

export function openSheet(contentEl, {
  onClose = null,
  closable = true,
  sheetClass = '',
  snap = false,
  peekRatio = 0.58,
  fullRatio = 0.92,
} = {}) {
  const overlayRoot = document.getElementById('overlay-root');
  if (!overlayRoot) return null;
  const overlay = el('div', {
    class: 'overlay',
    role: 'dialog',
    'aria-modal': 'true',
  });
  const grip = closable
    ? el('div', {
        class: 'sheet-grip',
        role: 'button',
        'aria-label': 'Drag to resize or dismiss',
      }, el('span', { class: 'grabber' }))
    : null;

  let snapState = null;
  if (snap && closable) {
    const vh = window.visualViewport?.height || window.innerHeight
      || document.documentElement.clientHeight;
    const full = Math.round(Math.min(vh * fullRatio, vh - 28));
    const peek = Math.round(Math.min(full - 60, Math.max(280, vh * peekRatio)));
    snapState = { peek, full, expanded: false };
  }

  const sheet = el('div', { class: 'sheet' + (sheetClass ? ' ' + sheetClass : '') },
    grip,
    contentEl,
  );
  if (snapState) {
    sheet.classList.add('sheet-snap');
    sheet.style.height = `${snapState.peek}px`;
    sheet.style.maxHeight = `${snapState.full}px`;
  }
  overlay.append(sheet);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    liveSheets.delete(overlay);
    document.removeEventListener('keydown', onKey);
    sheet.style.animation = 'none';
    overlay.style.animation = 'none';
    sheet.classList.add('sheet-closing');
    overlay.style.transition = 'opacity .24s ease';
    overlay.style.pointerEvents = 'none';
    void sheet.offsetHeight;
    requestAnimationFrame(() => {
      overlay.style.opacity = '0';
      sheet.style.transform = 'translateY(100%)';
    });
    setTimeout(() => {
      overlay.remove();
      onClose && onClose();
    }, 320);
  };
  const onKey = (e) => {
    if (closable && e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);

  if (closable) {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
  }

  /* Drag the grip up/down. Normal sheets slide away; snap sheets toggle
     between a comfortable peek height and near-full height. */
  let drag = null;
  const startDrag = (e) => {
    if (closed || !closable) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    drag = {
      id: e.pointerId,
      startY: e.clientY,
      startH: sheet.getBoundingClientRect().height,
      lastY: e.clientY,
      lastT: performance.now(),
      vy: 0,
      moved: false,
    };
    sheet.classList.add('dragging');
    sheet.style.animation = 'none';
    try { grip.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
    e.preventDefault();
  };

  const moveDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastT);
    drag.vy = (e.clientY - drag.lastY) / dt;
    drag.lastY = e.clientY;
    drag.lastT = now;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dy) > 3) drag.moved = true;

    if (snapState) {
      const minH = 230;
      const next = Math.max(minH, Math.min(snapState.full, drag.startH - dy));
      sheet.style.height = `${next}px`;
    } else {
      const offset = Math.max(0, dy);
      sheet.style.transform = `translateY(${offset}px)`;
      const h = sheet.getBoundingClientRect().height || 500;
      overlay.style.opacity = String(Math.max(0.28, 1 - offset / h));
    }
    e.preventDefault();
  };

  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.startY;
    const vy = drag.vy;
    const moved = drag.moved;
    drag = null;
    sheet.classList.remove('dragging');

    if (snapState) {
      const h = sheet.getBoundingClientRect().height;
      const { peek, full } = snapState;
      const fastDown = vy > 0.9 && dy > 18;
      if (h < peek * 0.8 || (fastDown && h < peek * 0.95)) {
        close(true);
        return;
      }
      let target;
      if (!moved) target = snapState.expanded ? peek : full;
      else if (fastDown) target = peek;
      else if (vy < -0.45) target = full;
      else target = h > (peek + full) / 2 ? full : peek;
      snapState.expanded = target === full;
      sheet.style.height = `${target}px`;
      overlay.style.opacity = '';
    } else if (dy > 96 || (vy > 0.75 && dy > 24)) {
      close(true);
      return;
    } else {
      sheet.style.transform = '';
      overlay.style.opacity = '';
    }
    e.preventDefault();
  };

  if (closable) {
    grip.addEventListener('pointerdown', startDrag);
    grip.addEventListener('pointermove', moveDrag);
    grip.addEventListener('pointerup', endDrag);
    grip.addEventListener('pointercancel', endDrag);
  }

  overlay.close = close;
  overlay.refreshSnap = () => {
    if (!snapState || closed) return;
    const natural = sheet.scrollHeight;
    const nextPeek = Math.max(280, Math.min(snapState.peek, natural));
    snapState.peek = Math.min(nextPeek, snapState.full - 40);
    if (!snapState.expanded) sheet.style.height = `${snapState.peek}px`;
  };
  liveSheets.add(overlay);
  overlayRoot.append(overlay);
  return overlay;
}

export function confirmDialog({ title, body, confirmText = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const content = el('div', {},
      el('div', { class: 'sheet-title', text: title }),
      el('p', { class: 'sheet-sub', html: body }),
      el('div', { class: 'row mt-16' },
        el('button', {
          class: 'btn btn-ghost grow',
          onclick: () => { ov.close(); resolve(false); },
          text: 'Cancel',
        }),
        el('button', {
          class: `btn grow ${danger ? 'btn-danger' : 'btn-primary'}`,
          onclick: () => { ov.close(); resolve(true); },
          text: confirmText,
        }),
      ),
    );
    const ov = openSheet(content, { onClose: () => resolve(false) });
  });
}

export function coinDot(size = 16) {
  return Coin(size);
}

export function avatarEl(name, url = null, size = 38) {
  const initials = () => {
    const ch = (name || '?').trim()[0] || '?';
    return el('span', {
      class: 'avatar',
      style: `width:${size}px;height:${size}px;font-size:${Math.round(size * .42)}px`,
      text: ch.toUpperCase(),
    });
  };
  if (url) {
    const img = el('img', {
      class: 'avatar',
      src: url,
      alt: '',
      loading: 'lazy',
      decoding: 'async',
      referrerpolicy: 'no-referrer',
      style: `width:${size}px;height:${size}px`,
    });
    img.addEventListener('error', () => img.replaceWith(initials()));
    return img;
  }
  return initials();
}

const liveTimers = new Set();
const liveSheets = new Set();

export function cdTimer(endsAtIso, { compact = false } = {}) {
  const wrap = el('div', { class: 'cd-timer' });
  const segs = {};
  ['d', 'h', 'm', 's'].forEach((u) => {
    segs[u] = el('div', { class: 'cd-seg' },
      el('b', { text: '0' }),
      el('span', { text: u === 'd' ? 'days' : ({ h: 'hrs', m: 'min', s: 'sec' })[u] }),
    );
    wrap.append(segs[u]);
  });
  const tick = () => {
    let left = new Date(endsAtIso).getTime() - Date.now();
    if (left <= 0) {
      left = 0;
      wrap.classList.add('urgent');
    }
    const t = Math.floor(left / 1000);
    segs.d.querySelector('b').textContent = String(Math.floor(t / 86400));
    segs.h.querySelector('b').textContent = String(Math.floor((t % 86400) / 3600)).padStart(2, '0');
    segs.m.querySelector('b').textContent = String(Math.floor((t % 3600) / 60)).padStart(2, '0');
    segs.s.querySelector('b').textContent = String(t % 60).padStart(2, '0');
    if (left < 5 * 60000) wrap.classList.add('urgent');
  };
  let iv = setInterval(tick, 1000);
  liveTimers.add(iv);
  wrap.stop = () => { clearInterval(iv); liveTimers.delete(iv); };
  tick();
  return wrap;
}

export function stopAllPageTimers() {
  liveTimers.forEach(clearInterval);
  liveTimers.clear();
  liveSheets.forEach((s) => { try { s.close(); } catch (_) {} });
  liveSheets.clear();
}
