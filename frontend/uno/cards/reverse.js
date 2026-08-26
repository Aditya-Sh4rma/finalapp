/* REVERSE card
   Reference-style UNO Reverse artwork:
   - Card keeps its own vivid color
   - Large white tilted oval
   - Two separate solid card-color opposing arrows inside the oval
   - Small solid-white Reverse symbols in top-left and bottom-right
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
 * This SVG contains ONLY the two green/red/blue/yellow
 * opposing arrows.
 * --------------------------------------------------------------- */

function svgReverse(color) {
  return `
    <svg
      viewBox="0 0 100 100"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >

      <!-- UPPER-RIGHT ARROW -->
      <path
        d="
          M24 58
          C22 54 23 50 26 47
          L55 19
          L55 29
          L68 29
          L68 16
          L82 30
          L82 43
          C82 47 79 50 75 50
          L63 50
          L63 59
          L35 85
          C31 89 25 88 22 84
          C19 80 20 74 24 70
          L38 57
          Z
        "
        fill="${color}"
      />

      <!-- LOWER-LEFT ARROW -->
      <path
        d="
          M76 42
          C78 46 77 50 74 53
          L45 81
          L45 71
          L32 71
          L32 84
          L18 70
          L18 57
          C18 53 21 50 25 50
          L37 50
          L37 41
          L65 15
          C69 11 75 12 78 16
          C81 20 80 26 76 30
          L62 43
          Z
        "
        fill="${color}"
      />

    </svg>
  `;
}


/* ---------------------------------------------------------------
 * Small corner Reverse artwork
 *
 * Corners must be WHITE because they sit directly on the
 * colored card background.
 * --------------------------------------------------------------- */

function svgCornerReverse() {
  return `
    <svg
      viewBox="0 0 100 100"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >

      <!-- upper-right small arrow -->
      <path
        d="
          M27 56
          C25 53 26 50 29 47
          L48 28
          L48 35
          L57 35
          L57 25
          L67 35
          L67 44
          C67 47 65 49 62 49
          L53 49
          L53 56
          L35 74
          C32 77 28 76 26 73
          C24 70 24 66 27 63
          L37 53
          Z
        "
        fill="#FFFFFF"
      />

      <!-- lower-left small arrow -->
      <path
        d="
          M73 44
          C75 47 74 50 71 53
          L52 72
          L52 65
          L43 65
          L43 75
          L33 65
          L33 56
          C33 53 35 51 38 51
          L47 51
          L47 44
          L65 26
          C68 23 72 24 74 27
          C76 30 76 34 73 37
          L63 47
          Z
        "
        fill="#FFFFFF"
      />

    </svg>
  `;
}


/* ---------------------------------------------------------------
 * Card renderer
 * --------------------------------------------------------------- */

export function render(face, card) {
  const color = PALETTE[card.c];

  /*
   * IMPORTANT:
   * Use the existing shared oval infrastructure from base.js.
   * Do not create a separate oval implementation here.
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
