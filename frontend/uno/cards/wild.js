/* WILD / COLOUR CHANGE — four-color quadrant ellipse (red/blue/green/yellow
   reference colors) with miniature four-color disc corners.
   Contains NO "+4" / "+2" text — this is the plain color-change card. */
import { addQuadCorners } from './base.js';

export function render(face) {
  // the quad oval itself is applied by the registry via addOval(face, true);
  // this module only owns the corner artwork.
  addQuadCorners(face);
}
