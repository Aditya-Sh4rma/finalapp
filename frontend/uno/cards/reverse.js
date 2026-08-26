/* REVERSE card
   Reference-style UNO Reverse artwork:
   - Card keeps its own vivid color
   - Large white tilted oval
   - Two separate solid card-color opposing ribbon arrows inside the oval
   - Small solid-white Reverse symbols in top-left and bottom-right

   Arrow geometry (viewBox 100×100, oval spans y≈27..73):
     Arrow 1 → head points RIGHT (reads upper-right after the -30° tilt).
               Centerline y=40, rounded tail at x=26, apex at x=80.
     Arrow 2 → head points LEFT (reads lower-left). Centerline y=60,
               rounded tail at x=74, apex at x=20.
     Both bodies are 13 units thick with a gentle ribbon bow; centerlines
     are 20 units apart → a consistent ~5-unit white diagonal gap between
     the two ribbons. Every arrow is positioned independently — no shared
     centerline, no rotate-about-center trick.
*/

import {
  PALETTE,
  addOval,
  centerArt,
  addSvgCorners,
} from './base.js';


/* ---------------------------------------------------------------
 * Main Reverse artwork
 *
 * The white oval is provided by addOval().
 * This SVG contains ONLY the two red/blue/green/yellow
 * opposing ribbon arrows — thick solid fills, no strokes.
 * --------------------------------------------------------------- */

function svgReverse(color) {
  // Arrow 1: rounded tail lower-left → sharp head upper-right
  const arrowRight = `
      <path
        d="
          M26 33.5
          C36 31.8 46 31.8 56 33.5
          L56 28
          L80 40
          L56 52
          L56 46.5
          C46 48.2 36 48.2 26 46.5
          A6.5 6.5 0 0 1 26 33.5
          Z
        "
        fill="${color}"
      />`;

  // Arrow 2: rounded tail upper-right → sharp head lower-left
  // (independent coordinates — offset one body-width + gap from Arrow 1)
  const arrowLeft = `
      <path
        d="
          M74 53.5
          C64 51.8 54 51.8 44 53.5
          L44 48
          L20 60
          L44 72
          L44 66.5
          C54 68.2 64 68.2 74 66.5
          A6.5 6.5 0 0 1 74 53.5
          Z
        "
        fill="${color}"
      />`;

  return `
    <svg
      viewBox="0 0 100 100"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      ${arrowRight}
      ${arrowLeft}
    </svg>
  `;
}


/* ---------------------------------------------------------------
 * Small corner Reverse artwork
 *
 * Corners must be WHITE because they sit directly on the
 * colored card background. Same ribbon construction and
 * proportions as the main symbol, only scaled down.
 * --------------------------------------------------------------- */

function svgCornerReverse() {
  return svgReverse('#FFFFFF');
}


/* ---------------------------------------------------------------
 * Card renderer
 * --------------------------------------------------------------- */

export function render(face, card) {
  const color = PALETTE[card.c];

  /*
   * IMPORTANT:
   * Use the existing shared oval infrastructure from base.js.
   * (addOval is idempotent — safe even though the registry also calls it.)
   */
  addOval(face);

  /*
   * Main Reverse symbol.
   * The SVG itself is transparent and sits over the white oval.
   */
  const art = centerArt('center-sym');

  art.innerHTML = svgReverse(color);

  face.append(art);

  /*
   * Existing shared corner system.
   * Corners are automatically placed at TL and BR and rotated
   * by the existing CSS infrastructure.
   */
  addSvgCorners(face, svgCornerReverse());
}
