/* Shared card infrastructure — geometry, scaffolding, corner builders.
   Card-type modules own only their specific artwork; everything reusable
   lives here so per-card files stay small and duplication-free. */

/* Reference palette (sampled from reference-cards/*.png) */
export const PALETTE = {
  r: '#F2544B',        // vivid red
  y: '#FBA919',        // amber yellow
  g: '#3DA639',        // vivid green
  b: '#5B5FEF',        // vivid royal blue
};

/* center numerals sit on the white oval in the CARD's own color */
export const NUM_COLOR = PALETTE;

/* bright ring colors for the discard current-color indicator */
export const RING_HEX = {
  r: '#FF6B62', y: '#FFBE2E', g: '#4CCB4A', b: '#7B7FFF',
};

/* ------------------------------------------------------------------ *
 * Face scaffold
 * ------------------------------------------------------------------ */

/** Create the outer card element (white frame + size/classes). */
export function makeFace(card, opts = {}) {
  const { size = 'sm', classes = [], idx = 0 } = opts;
  const face = document.createElement('div');
  face.className = `uo-card sz-${size} c-${card.c} ${classes.join(' ')}`.trim();
  face.style.setProperty('--i', String(idx));
  return face;
}

/** The signature tilted white oval. quad=true → four-color (Colour Change).
    Idempotent: card modules may also call this — only one oval is added. */
export function addOval(face, quad = false) {
  if (face._oval) return face._oval;
  const oval = document.createElement('span');
  oval.className = 'oval' + (quad ? ' quad' : '');
  face.append(oval);
  face._oval = oval;
  return oval;
}

/** Center container for SVG artwork (tilts with the oval via CSS). */
export function centerArt(className) {
  const s = document.createElement('span');
  s.className = `sym ${className}`;
  return s;
}

/** Big central numeral in the card's own color (number cards). */
export function addNumeral(face, card) {
  face.insertAdjacentHTML('beforeend',
    `<span class="big num" style="color:${PALETTE[card.c]}">${card.v}</span>`);
}

/* ------------------------------------------------------------------ *
 * Corner builders — LARGE white artwork, tl upright / br rotated 180°
 * ------------------------------------------------------------------ */

/** Text corners ("7", "+2", "+4"). */
export function addTextCorners(face, text) {
  for (const pos of ['tl', 'br']) {
    const cnr = document.createElement('span');
    cnr.className = `cnr ${pos}`;
    cnr.textContent = text;
    face.append(cnr);
  }
}

/** Miniature SVG corners (white artwork on the colored panel). */
export function addSvgCorners(face, svg) {
  for (const pos of ['tl', 'br']) {
    const cnr = document.createElement('span');
    cnr.className = `cnr ${pos} mini-svg`;
    cnr.innerHTML = svg;
    face.append(cnr);
  }
}

/** Colour Change corners: miniature four-color ellipse discs. */
export function addQuadCorners(face) {
  for (const pos of ['tl', 'br']) {
    const cnr = document.createElement('span');
    cnr.className = `cnr ${pos} quad-mini`;
    face.append(cnr);
  }
}

/* ------------------------------------------------------------------ *
 * Card back (draw pile) — dark base, white oval ring, 4-color accents.
 * Never renders any count or text.
 * ------------------------------------------------------------------ */
export function backEl(cls = '') {
  const b = document.createElement('span');
  b.className = `backface ${cls}`.trim();
  b.innerHTML =
    '<i class="bf-oval"></i>' +
    '<i class="bf-stripe"></i>' +
    '<i class="bf-dot d-r"></i><i class="bf-dot d-y"></i>' +
    '<i class="bf-dot d-g"></i><i class="bf-dot d-b"></i>';
  return b;
}
