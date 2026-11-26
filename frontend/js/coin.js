/* The one coin mark used across Waifu Realm.
 *
 * Geometry, colours and layer order are fixed by design. Do not redraw or
 * "improve" the SVG. Only the clipPath id is generated per instance so that
 * several coins can live on one screen without clashing.
 */

let seq = 0;

export function coinMarkup(size = 24, sparkles = false) {
  const id = `coinFace${++seq}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="88 38 204 204" width="${size}" height="${size}" aria-hidden="true">
<defs><clipPath id="${id}"><circle cx="190" cy="140" r="80"/></clipPath></defs>
<circle cx="190" cy="140" r="100" fill="#9A560A"/>
<circle cx="190" cy="140" r="97" fill="#F5B82E"/>
<path d="M260.5 80.8 A92 92 0 0 1 130.9 210.5" fill="none" stroke="#D98E0C" stroke-width="6" stroke-linecap="round"/>
<path d="M119.5 199.2 A92 92 0 0 1 249.1 69.5" fill="none" stroke="#FFE9A0" stroke-width="6" stroke-linecap="round"/>
<circle cx="190" cy="140" r="84" fill="#E39A10"/>
<circle cx="190" cy="140" r="80" fill="#FFD35A" stroke="#B8741A" stroke-width="2"/>
<circle cx="190" cy="140" r="75" fill="none" stroke="#C9801A" stroke-width="2.5" stroke-dasharray="0.1 7.3" stroke-linecap="round"/>
<circle cx="190" cy="140" r="66" fill="#FFC93C" stroke="#E39A10" stroke-width="2.5"/>
<g clip-path="url(#${id})">
<polygon points="155,50 185,50 125,230 95,230" fill="#FFFFFF" opacity="0.2"/>
<polygon points="195,50 207,50 147,230 135,230" fill="#FFFFFF" opacity="0.2"/>
</g>
<polygon transform="translate(2 3)" points="190,94 201.76,125.82 235.65,127.17 209.02,148.18 218.21,180.83 190,162 161.79,180.83 170.98,148.18 144.35,127.17 178.24,125.82" fill="#B8741A" opacity="0.45"/>
<polygon points="190,94 201.76,125.82 235.65,127.17 209.02,148.18 218.21,180.83 190,162 161.79,180.83 170.98,148.18 144.35,127.17 178.24,125.82" fill="#E8920A"/>
<g fill="#FFEFA0">
<polygon points="190,142 190,94 178.24,125.82"/>
<polygon points="190,142 235.65,127.17 201.76,125.82"/>
<polygon points="190,142 218.21,180.83 209.02,148.18"/>
<polygon points="190,142 161.79,180.83 190,162"/>
<polygon points="190,142 144.35,127.17 170.98,148.18"/>
</g>
<polygon points="190,94 201.76,125.82 235.65,127.17 209.02,148.18 218.21,180.83 190,162 161.79,180.83 170.98,148.18 144.35,127.17 178.24,125.82" fill="none" stroke="#9A560A" stroke-width="2.5" stroke-linejoin="round"/>
${sparkles ? `<polygon points="272,46 275,55 284,58 275,61 272,70 269,61 260,58 269,55" fill="#FFE48A"/>
<polygon points="100,210 102,216 108,218 102,220 100,226 98,220 92,218 98,216" fill="#FFE48A"/>
<polygon points="122,69 124.25,75.75 131,78 124.25,80.25 122,87 119.75,80.25 113,78 119.75,75.75" fill="#FFFFFF"/>` : ''}
</svg>`;
}

function coinEl(size, sparkles) {
  const span = document.createElement('span');
  span.className = 'coin-svg';
  span.style.cssText = `display:inline-flex;flex:0 0 ${size}px;width:${size}px;height:${size}px;line-height:0`;
  span.innerHTML = coinMarkup(size, sparkles);
  return span;
}

export function Coin({ size = 24, sparkles = false } = {}) {
  return coinEl(size, sparkles);
}

/* Lower-case alias used by the existing vanilla modules. */
export function coin(size = 24, sparkles = false) {
  if (typeof sparkles === 'object' && sparkles !== null) {
    sparkles = !!sparkles.sparkles;
  }
  return coinEl(size, sparkles);
}
