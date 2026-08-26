/* WILD DRAW FOUR — four overlapping WHITE mini-cards with colored insets
   (blue → red → yellow → green cascade) on the white oval;
   "+4" text corners. Visually distinct from the plain Colour Change card. */
import { PALETTE, centerArt, addTextCorners } from './base.js';

export function render(face) {
  const stack = centerArt('w4-stack');
  for (const c of ['b', 'r', 'y', 'g']) {          // back → front, like reference
    const mini = document.createElement('i');
    mini.className = `w4-mini ${c}`;
    const inset = document.createElement('i');
    inset.className = 'w4-inset';
    inset.style.background = PALETTE[c];
    mini.append(inset);
    stack.append(mini);
  }
  face.append(stack);
  addTextCorners(face, '+4');
}
