/* UNO card registry — single entry point for rendering any card.
 *
 * Each card type lives in its own module under frontend/uno/cards/:
 *   number.js  digits 0–9        skip.js    prohibition symbol
 *   reverse.js dual arrows       draw2.js   +2 stacked minis
 *   wild.js    colour change     wild4.js   +4 stacked minis
 *
 * Shared geometry, palette, corners and the card back live in
 * cards/base.js — card modules own only their specific artwork.
 *
 * Public API (unchanged, consumed by room.js / entry.js):
 *   cardEl(card, opts), backEl(cls), PALETTE, NUM_COLOR, RING_HEX
 */
import * as base from './cards/base.js';
import * as number from './cards/number.js';
import * as skip from './cards/skip.js';
import * as reverse from './cards/reverse.js';
import * as draw2 from './cards/draw2.js';
import * as wild from './cards/wild.js';
import * as wild4 from './cards/wild4.js';

export const PALETTE = base.PALETTE;
export const NUM_COLOR = base.NUM_COLOR;
export const RING_HEX = base.RING_HEX;
export const backEl = base.backEl;

/* value → dedicated renderer; digits fall through to number.js */
const RENDERERS = {
  S: skip,
  R: reverse,
  D2: draw2,
  W: wild,
  W4: wild4,
};

/**
 * Build a card element.
 * card : {c:'r'|'y'|'g'|'b'|'w', v:'0'..'9'|'S'|'R'|'D2'|'W'|'W4'}
 * opts : { size:'sm'|'lg'|'xs', classes:[], idx }
 */
export function cardEl(card, opts = {}) {
  const face = base.makeFace(card, opts);
  base.addOval(face, card.v === 'W');       // Colour Change gets the quad oval
  const renderer = RENDERERS[card.v] ?? number;
  renderer.render(face, card, base);
  return face;
}
