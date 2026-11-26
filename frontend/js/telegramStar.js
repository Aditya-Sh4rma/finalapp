/* Gold five-point Star used by the Spin wallet/paid-spin UI.
 * Kept separate from the premium badge SVG so the two marks can evolve
 * independently.
 */
export function telegramStarIcon(size = 16) {
  const span = document.createElement('span');
  span.style.cssText = `display:inline-flex;width:${size}px;height:${size}px;line-height:0;flex:0 0 ${size}px`;
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="tg-star-gold" x1="4" y1="2" x2="20" y2="22" gradientUnits="userSpaceOnUse">
        <stop stop-color="#FFE79A"/>
        <stop offset=".48" stop-color="#F8C84F"/>
        <stop offset="1" stop-color="#D99A1D"/>
      </linearGradient>
    </defs>
    <path d="M12 2.35c.38 0 .73.21.91.55l2.63 5.34 5.89.86c.9.13 1.26 1.24.61 1.87l-4.26 4.15 1.01 5.86c.15.9-.79 1.58-1.59 1.16L12 20.4l-5.2 2.74c-.8.42-1.74-.26-1.59-1.16l1.01-5.86-4.26-4.15c-.65-.63-.29-1.74.61-1.87l5.89-.86L11.09 2.9c.18-.34.53-.55.91-.55Z" fill="url(#tg-star-gold)" stroke="#E3A62B" stroke-width=".55" stroke-linejoin="round"/>
    <path d="M12 4.15l2.12 4.3 4.75.69-3.44 3.35.81 4.72L12 15.01l-4.24 2.2.81-4.72-3.44-3.35 4.75-.69L12 4.15Z" fill="#FFF0B4" fill-opacity=".24"/>
  </svg>`;
  return span;
}
