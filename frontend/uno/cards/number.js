/* NUMBER cards (0–9) — big card-colored numeral on the white oval,
   matching white corner numerals. */
import { addNumeral, addTextCorners } from './base.js';

export function render(face, card) {
  addNumeral(face, card);
  addTextCorners(face, card.v);
}
