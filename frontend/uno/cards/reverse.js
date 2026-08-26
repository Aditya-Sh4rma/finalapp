/* REVERSE cards — two clearly SEPARATE opposing arrows (NE / SW), offset to
   opposite sides of the oval with a visible diagonal gap between them,
   matching reference-cards/reverse.png. White arrow bodies, card-color
   casings; white miniature corners. */
import { PALETTE, centerArt, addSvgCorners } from './base.js';

function svgReverse(color) {
  // Arrow A occupies the upper-right side; its 180° mirror (arrow B) lands
  // on the lower-left side. Bands never cross because A is offset ~15 units
  // off-center along the perpendicular diagonal.
  const band = 'M54 68 L72 50';                       // NE-pointing band
  const head = 'M84 38 L80 59 L63 42 Z';              // head at the NE tip
  const arrow = `
    <path d="${band}" stroke="${color}" stroke-width="22" stroke-linecap="round"/>
    <path d="${band}" stroke="#FFFFFF" stroke-width="12" stroke-linecap="round"/>
    <path d="${head}" fill="#FFFFFF" stroke="${color}" stroke-width="6" stroke-linejoin="round"/>`;
  return `<svg viewBox="0 0 100 100" fill="none" aria-hidden="true">`
    + `<g>${arrow}</g>`
    + `<g transform="rotate(180 50 50)">${arrow}</g>`
    + `</svg>`;
}

export function render(face, card) {
  const art = centerArt('center-sym');
  art.innerHTML = svgReverse(PALETTE[card.c]);
  face.append(art);
  addSvgCorners(face, svgReverse('#FFFFFF'));
}
