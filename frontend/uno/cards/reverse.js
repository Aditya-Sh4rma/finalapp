/* REVERSE cards — two interlocking diagonal arrows (NE/SW) in white with
   the card color as casing, mirrored 180°; white mini corners. */
import { PALETTE, centerArt, addSvgCorners } from './base.js';

function svgReverse(color) {
  const band = 'M34 64 L62 36';
  const head = 'M82 22 L72 46 L58 30 Z';
  const arrow = `
    <path d="${band}" stroke="${color}" stroke-width="24" stroke-linecap="round"/>
    <path d="${band}" stroke="#FFFFFF" stroke-width="13" stroke-linecap="round"/>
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
