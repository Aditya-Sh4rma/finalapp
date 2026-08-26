/* REVERSE card
   Two clearly separated opposing arrows.
   The arrows sit on opposite diagonal sides of the center oval,
   with a clean visible gap between them.
*/

import { PALETTE, centerArt, addSvgCorners } from './base.js';

function svgReverse(color) {
  const arrowTop = `
    <!-- Upper-right arrow -->
    <path
      d="M29 42 C38 32 49 26 64 25"
      stroke="${color}"
      stroke-width="20"
      stroke-linecap="round"
      stroke-linejoin="round"
    />

    <path
      d="M29 42 C38 32 49 26 64 25"
      stroke="#FFFFFF"
      stroke-width="11"
      stroke-linecap="round"
      stroke-linejoin="round"
    />

    <path
      d="M60 14 L78 25 L60 37"
      fill="#FFFFFF"
      stroke="${color}"
      stroke-width="5"
      stroke-linejoin="round"
    />
  `;

  const arrowBottom = `
    <!-- Lower-left arrow -->
    <path
      d="M71 58 C62 68 51 74 36 75"
      stroke="${color}"
      stroke-width="20"
      stroke-linecap="round"
      stroke-linejoin="round"
    />

    <path
      d="M71 58 C62 68 51 74 36 75"
      stroke="#FFFFFF"
      stroke-width="11"
      stroke-linecap="round"
      stroke-linejoin="round"
    />

    <path
      d="M40 86 L22 75 L40 63"
      fill="#FFFFFF"
      stroke="${color}"
      stroke-width="5"
      stroke-linejoin="round"
    />
  `;

  return `
    <svg
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      ${arrowTop}
      ${arrowBottom}
    </svg>
  `;
}

export function render(face, card) {
  const art = centerArt('center-sym');

  art.innerHTML = svgReverse(PALETTE[card.c]);

  face.append(art);

  addSvgCorners(face, svgReverse('#FFFFFF'));
}
