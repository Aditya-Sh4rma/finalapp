/* WILD DRAW FOUR — four overlapping WHITE mini-cards with colored insets
   (blue → red → yellow → green cascade) on the white oval;
   "+4" text corners. Visually distinct from the plain Colour Change card.

   Geometry matches reference-cards/wild4.png:
   - one large white oval (provided by the shared oval system)
   - four portrait mini-cards, each = white body + thin black outline +
     rounded colored inner panel
   - arranged in an overlapping fan: blue upper-center (back), red left,
     yellow lower-center, green right (front)
   - all tilted -30°, parallel to the oval's long axis
*/
import { PALETTE, centerArt, addTextCorners } from './base.js';

/* mini-card: white body + black outline + colored inset (SVG units) */
function miniCard(color, x, y) {
  return `
    <g transform="translate(${x} ${y}) rotate(-30)">
      <rect x="-14" y="-20" width="28" height="40" rx="6"
            fill="#FFFFFF" stroke="#1F1F1F" stroke-width="2.5"/>
      <rect x="-9.5" y="-15" width="19" height="30" rx="4.5"
            fill="${color}"/>
    </g>`;
}

export function render(face) {
  /* back → front: blue upper-center, red left, yellow lower-center, green right */
  const stack = centerArt('w4-stack');
  stack.innerHTML = `
    <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      ${miniCard(PALETTE.b, 63, 40)}
      ${miniCard(PALETTE.r, 40, 56)}
      ${miniCard(PALETTE.y, 56, 74)}
      ${miniCard(PALETTE.g, 79, 59)}
    </svg>`;
  face.append(stack);
  addTextCorners(face, '+4');
}
