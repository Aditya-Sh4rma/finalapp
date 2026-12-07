/* Telegram/WebKit can show a native "Copy Image/Link" callout for <img> tags,
   even with -webkit-touch-callout. Keep the real URL out of the image source:
   the <img> carries a tiny transparent SVG, while the artwork is painted as a
   CSS background. The image box, classes, alt text and existing load/error
   logic all stay intact. */

const SHIELD_ATTR = 'data-media-shield';
const TRANSPARENT_PREFIX = 'data:image/svg+xml';
const realSources = new WeakMap();
const loaders = new WeakMap();
const shielded = new WeakSet();
const ROOT_MARGIN = '600px 0px';

function svgSource(width = 1, height = 1) {
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"></svg>`;
  return `${TRANSPARENT_PREFIX};charset=utf-8,${encodeURIComponent(svg)}`;
}

function isTransparent(src) {
  return typeof src === 'string' && src.startsWith(TRANSPARENT_PREFIX);
}

function cssUrl(url) {
  return `url(${JSON.stringify(String(url))})`;
}

function backgroundFit(computed) {
  switch (computed.objectFit) {
    case 'cover':
      return 'cover';
    case 'contain':
    case 'scale-down':
      return 'contain';
    case 'none':
      return 'auto';
    default:
      return '100% 100%';
  }
}

function setTransparent(img, width, height) {
  const next = svgSource(width, height);
  if (img.getAttribute('src') !== next) img.setAttribute('src', next);
}

function applyNaturalSize(img, width, height) {
  if (!width || !height) return;
  const key = `${width}x${height}`;
  if (img.dataset.mediaNatural === key) return;
  img.dataset.mediaNatural = key;
  setTransparent(img, width, height);
}

let viewportObserver = null;

function observeWhenNear(img) {
  if (!('IntersectionObserver' in window)) {
    startLoad(img, realSources.get(img));
    return;
  }
  if (!viewportObserver) {
    viewportObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const node = entry.target;
        viewportObserver.unobserve(node);
        node.dataset.mediaVisible = '1';
        startLoad(node, realSources.get(node));
      });
    }, { rootMargin: ROOT_MARGIN });
  }
  viewportObserver.observe(img);
}

function applyLoaded(img, src, loader) {
  if (realSources.get(img) !== src) return;
  loader.onload = null;
  loader.onerror = null;
  img.style.backgroundImage = cssUrl(src);
  img.dataset.mediaLoaded = '1';
  applyNaturalSize(img, loader.naturalWidth, loader.naturalHeight);
  img.dispatchEvent(new Event('media:loaded'));
}

function startLoad(img, src) {
  if (!src || realSources.get(img) !== src) return;
  const current = loaders.get(img);
  if (current && current.mediaSrc === src) {
    /* Re-applying the same source must repaint even though the request is
       already cached (or finished). */
    if (current.complete && current.naturalWidth) {
      applyLoaded(img, src, current);
      return;
    }
    if (!current.complete) return;
    loaders.delete(img);
  }

  const loader = new Image();
  loader.mediaSrc = src;
  loader.decoding = 'async';
  loader.referrerPolicy = 'no-referrer';
  loaders.set(img, loader);

  loader.onload = () => applyLoaded(img, src, loader);
  loader.onerror = () => {
    loader.onload = null;
    loader.onerror = null;
    if (loaders.get(img) === loader) loaders.delete(img);
    if (realSources.get(img) !== src) return;
    delete img.dataset.mediaLoaded;
    img.style.backgroundImage = '';
    /* Let the page's existing <img> error handler advance to its fallback. */
    img.dispatchEvent(new Event('error'));
  };
  loader.src = src;
}

function setSource(img, src) {
  if (!src) {
    realSources.delete(img);
    loaders.delete(img);
    delete img.dataset.mediaLoaded;
    img.style.backgroundImage = '';
    setTransparent(img, 1, 1);
    return;
  }

  if (realSources.get(img) === src && img.dataset.mediaLoaded === '1'
      && img.style.backgroundImage) {
    return;
  }

  realSources.set(img, src);
  delete img.dataset.mediaLoaded;
  img.style.backgroundImage = '';

  const rect = img.getBoundingClientRect();
  setTransparent(img, rect.width || img.width, rect.height || img.height);

  if (img.dataset.mediaVisible === '1' || img.getAttribute('loading') !== 'lazy') {
    startLoad(img, src);
  } else {
    observeWhenNear(img);
  }
}

function shieldImage(img) {
  if (!(img instanceof HTMLImageElement)) return;
  if (shielded.has(img)) {
    const existing = realSources.get(img);
    if (existing && !img.style.backgroundImage) startLoad(img, existing);
    return;
  }
  shielded.add(img);
  img.setAttribute(SHIELD_ATTR, '1');
  img.removeAttribute('srcset');
  img.removeAttribute('sizes');

  const computed = getComputedStyle(img);
  img.style.backgroundRepeat = 'no-repeat';
  img.style.backgroundPosition = computed.objectPosition || '50% 50%';
  img.style.backgroundSize = backgroundFit(computed);

  const src = img.getAttribute('src') || '';
  if (src) setSource(img, src);
  else setTransparent(img, 1, 1);
}

function scan(node) {
  if (!(node instanceof Element)) return;
  if (node.tagName === 'IMG') shieldImage(node);
  node.querySelectorAll('img').forEach(shieldImage);
}

function initMediaShield() {
  document.querySelectorAll('img').forEach(shieldImage);

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'childList') {
        m.addedNodes.forEach(scan);
        continue;
      }
      if (m.type !== 'attributes' || m.attributeName !== 'src') continue;
      const img = m.target;
      if (!(img instanceof HTMLImageElement)) continue;
      if (!shielded.has(img)) {
        shieldImage(img);
        continue;
      }
      const src = img.getAttribute('src') || '';
      if (!isTransparent(src)) setSource(img, src);
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src'],
  });
}

export function mediaSource(img) {
  return img ? (realSources.get(img) || '') : '';
}

export { initMediaShield };
