/* DRAW TWO (+2) — two overlapping card-colored mini-cards with black
   outlines on the white oval; "+2" text corners. */
import { PALETTE, centerArt, addTextCorners } from './base.js';

export function render(face, card) {
  const color = PALETTE[card.c];
  const stack = centerArt('d2-stack');
  for (const pos of ['back', 'front']) {
    const mini = document.createElement('i');
    mini.className = `d2-mini ${pos}`;
    mini.style.background = color;
    stack.append(mini);
  }
  face.append(stack);
  addTextCorners(face, '+2');
}
