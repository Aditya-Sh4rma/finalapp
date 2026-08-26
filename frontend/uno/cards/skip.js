/* SKIP cards — prohibition ring + slash in the card's own color,
   white miniature skip symbols in the corners. */
import { PALETTE, centerArt, addSvgCorners } from './base.js';

function svgSkip(color) {
  return `<svg viewBox="0 0 100 100" fill="none" aria-hidden="true">`
    + `<circle cx="50" cy="50" r="32" stroke="${color}" stroke-width="15"/>`
    + `<line x1="30" y1="30" x2="70" y2="70" `
    + `stroke="${color}" stroke-width="15" stroke-linecap="round"/>`
    + `</svg>`;
}

export function render(face, card) {
  const art = centerArt('center-sym');
  art.innerHTML = svgSkip(PALETTE[card.c]);
  face.append(art);
  addSvgCorners(face, svgSkip('#FFFFFF'));
}
