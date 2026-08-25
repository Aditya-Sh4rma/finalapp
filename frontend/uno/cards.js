/* UNO card visuals — single source of truth.
   Flat authentic UNO-style artwork: solid fills, white oval centers,
   custom vector symbols. No gradients, no emoji, no textures.
   Used by: game board (hand/discard), draw-pile back, Game-page entry post. */

export const PALETTE = {
  r: '#EF3B3B',        // vivid red
  y: '#FFC400',        // vivid yellow
  g: '#1FBF57',        // vivid green
  b: '#2F80ED',        // vivid blue
};

/* dark tones used for numerals sitting on the white oval */
export const NUM_COLOR = {
  r: '#C62828', y: '#B8860B', g: '#127A3E', b: '#1D4FD8',
};
/* bright ring colors for the discard current-color indicator */
export const RING_HEX = { r: '#FF5A60', y: '#FFC53D', g: '#3DD68C', b: '#7A93FF' };
const OUTLINE = '#202020';   // dark outline for center symbols

/* ---------------- vector symbols ---------------- */

// circle with diagonal slash — drawn in the given stroke color
function svgSkip(stroke) {
  return `<svg viewBox="0 0 100 100" fill="none" stroke="${stroke}">` +
    '<circle cx="50" cy="50" r="32" stroke-width="13"/>' +
    '<line x1="27" y1="27" x2="73" y2="73" stroke-width="13" stroke-linecap="round"/></svg>';
}

// two bold curved arrows pointing opposite directions
function svgReverse(fill, outline) {
  return `<svg viewBox="0 0 100 100">` +
    `<g stroke="${outline}" stroke-width="7" stroke-linejoin="round" fill="${fill}">` +
    '<path d="M18 36 C30 22, 52 20, 66 30 L74 22 L76 44 L54 42 L60 37 C50 31, 36 33, 28 42 Z"/>' +
    '<path d="M82 64 C70 78, 48 80, 34 70 L26 78 L24 56 L46 58 L40 63 C50 69, 64 67, 72 58 Z"/>' +
    '</g></svg>';
}

/**
 * Build a card element.
 * card : {c:'r'|'y'|'g'|'b'|'w', v:'0'..'9'|'S'|'R'|'D2'|'W'|'W4'}
 * opts : { size:'sm'|'lg'|'xs', classes:[], idx }
 */
export function cardEl(card, opts = {}) {
  const { size = 'sm', classes = [], idx = 0 } = opts;
  const face = document.createElement('div');
  face.className = `uo-card sz-${size} c-${card.c} ${classes.join(' ')}`.trim();
  face.style.setProperty('--i', String(idx));

  // signature white oval (or four-color oval on wilds)
  const oval = document.createElement('span');
  oval.className = 'oval';
  face.append(oval);

  const cornerText =
    card.v === 'D2' ? '+2' : card.v === 'W4' ? '+4'
    : /^[0-9]$/.test(card.v) ? card.v : '';

  /* --- central artwork --- */
  if (card.v === 'W') {
    // normal Wild / color change: four-color quadrant oval, no +4 anywhere
    oval.classList.add('quad');
  } else if (card.v === 'W4') {
    // Wild Draw Four: pure WHITE oval + four overlapping colored mini-cards
    face.append(wildStack());
  } else if (/^[0-9]$/.test(card.v)) {
    face.insertAdjacentHTML('beforeend',
      `<span class="big num" style="color:${NUM_COLOR[card.c]}">${card.v}</span>`);
  } else if (card.v === 'D2') {
    face.insertAdjacentHTML('beforeend',
      `<span class="big num" style="color:${NUM_COLOR[card.c]}">+2</span>`);
  } else if (card.v === 'S') {
    face.insertAdjacentHTML('beforeend',
      `<span class="sym center-sym">${svgSkip(OUTLINE)}</span>`);
  } else if (card.v === 'R') {
    face.insertAdjacentHTML('beforeend',
      `<span class="sym center-sym">${svgReverse('#FFFFFF', OUTLINE)}</span>`);
  }

  /* --- corner indices (top-left + rotated bottom-right) --- */
  if (card.c === 'w') {
    for (const pos of ['tl', 'br']) {
      if (card.v === 'W4') {
        face.insertAdjacentHTML('beforeend',
          `<span class="cnr ${pos} w4-cnr">${pos === 'tl' ? '' : ''}<b>+4</b></span>`);
      } else {
        const mini = document.createElement('span');
        mini.className = `cnr ${pos} quad-mini`;
        face.append(mini);
      }
    }
  } else if (cornerText || card.v === 'S' || card.v === 'R') {
    for (const pos of ['tl', 'br']) {
      const cnr = document.createElement('span');
      cnr.className = `cnr ${pos}`;
      if (cornerText) cnr.textContent = cornerText;
      else if (card.v === 'S') { cnr.classList.add('mini-svg'); cnr.innerHTML = svgSkip('#FFFFFF'); }
      else if (card.v === 'R') { cnr.classList.add('mini-svg'); cnr.innerHTML = svgReverse('#FFFFFF', 'rgba(0,0,0,.45)'); }
      face.append(cnr);
    }
  }
  return face;
}

/* Wild Draw Four center: four overlapping colored mini-cards */
function wildStack() {
  const wrap = document.createElement('span');
  wrap.className = 'sym w4-stack';
  for (const c of ['r', 'b', 'y', 'g']) {
    const m = document.createElement('i');
    m.className = `w4-mini ${c}`;
    wrap.append(m);
  }
  return wrap;
}

/** Original UNO-inspired card back (no count, no text). */
export function backEl(cls = '') {
  const b = document.createElement('span');
  b.className = `backface ${cls}`.trim();
  b.innerHTML =
    '<i class="bf-hatch"></i><i class="bf-oval"></i>' +
    '<i class="bf-stripe"></i>' +
    '<i class="bf-dot d-r"></i><i class="bf-dot d-y"></i>' +
    '<i class="bf-dot d-g"></i><i class="bf-dot d-b"></i>';
  return b;
}
