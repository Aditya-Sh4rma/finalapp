/* Telegram/WebKit can show a native "Copy Image/Link" callout for <img> tags,
   even with -webkit-touch-callout. Keep the real URL out of the image source:
   the <img> carries a tiny transparent SVG, while the artwork is painted as a
   CSS background from a blob: URL. The request itself is made with
   `fetch(..., { referrerPolicy: 'no-referrer' })`, so the CDN sees no referrer,
   the WebView cannot copy the underlying URL, and the artwork is not fetched
   twice. If fetch is blocked (CORS / old WebView) we fall back to the previous
   no-referrer <img> loader. */

const SHIELD_ATTR = 'data-media-shield';
const TRANSPARENT_PREFIX = 'data:image/svg+xml';
const ROOT_MARGIN = '600px 0px';

const realSources = new WeakMap();
const loaders = new WeakMap();
const blobUrls = new WeakMap();
const controllers = new WeakMap();
const shielded = new WeakSet();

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

function stale(img, src) {
  return realSources.get(img) !== src;
}

function releaseBlob(img) {
  const url = blobUrls.get(img);
  if (!url) return;
  blobUrls.delete(img);
  try { URL.revokeObjectURL(url); } catch (_) {}
}

function cancelFetch(img) {
  const ctrl = controllers.get(img);
  if (!ctrl) return;
  controllers.delete(img);
  try { ctrl.abort(); } catch (_) {}
}

function cleanup(img) {
  cancelFetch(img);
  releaseBlob(img);
  loaders.delete(img);
}

function finish(img, src, width, height) {
  if (stale(img, src)) return;
  img.dataset.mediaLoaded = '1';
  applyNaturalSize(img, width, height);
  img.dispatchEvent(new Event('media:loaded'));
}

function fail(img, src, loader) {
  if (loader) {
    loader.onload = null;
    loader.onerror = null;
  }
  if (loaders.get(img) === loader) loaders.delete(img);
  if (stale(img, src)) return;
  delete img.dataset.mediaLoaded;
  img.style.backgroundImage = '';
  /* Let the page's existing <img> error handler advance to its fallback. */
  img.dispatchEvent(new Event('error'));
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

/* Fallback loader: no fetch/CORS (or an opaque CDN). The Image request still
   carries referrerPolicy=no-referrer, and the real URL only reaches CSS. */
function startImageLoad(img, src) {
  if (!src || stale(img, src)) return;
  const loader = new Image();
  loader.mediaSrc = src;
  loader.decoding = 'async';
  loader.referrerPolicy = 'no-referrer';
  loaders.set(img, loader);

  loader.onload = () => {
    if (stale(img, src)) return;
    loader.onload = null;
    loader.onerror = null;
    img.style.backgroundImage = cssUrl(src);
    finish(img, src, loader.naturalWidth, loader.naturalHeight);
  };
  loader.onerror = () => fail(img, src, loader);
  loader.src = src;
}

function paintBlob(img, src, blob) {
  if (stale(img, src)) return;
  releaseBlob(img);

  let url;
  try {
    url = URL.createObjectURL(blob);
  } catch (_) {
    startImageLoad(img, src);
    return;
  }
  blobUrls.set(img, url);

  /* Decode via <img> so the transparent placeholder keeps the real aspect
     ratio, and a corrupt blob still reaches the page's error fallback. */
  const loader = new Image();
  loader.mediaSrc = src;
  loader.decoding = 'async';
  loaders.set(img, loader);

  loader.onload = () => {
    if (stale(img, src)) { releaseBlob(img); return; }
    loader.onload = null;
    loader.onerror = null;
    img.style.backgroundImage = cssUrl(url);
    finish(img, src, loader.naturalWidth, loader.naturalHeight);
  };
  loader.onerror = () => {
    releaseBlob(img);
    fail(img, src, loader);
  };
  loader.src = url;
}

function paintRetainedBlob(img, src, url) {
  const loader = new Image();
  loader.mediaSrc = src;
  loader.decoding = 'async';
  loaders.set(img, loader);

  loader.onload = () => {
    if (stale(img, src)) return;
    loader.onload = null;
    loader.onerror = null;
    img.style.backgroundImage = cssUrl(url);
    finish(img, src, loader.naturalWidth, loader.naturalHeight);
  };
  loader.onerror = () => {
    releaseBlob(img);
    fail(img, src, loader);
  };
  loader.src = url;
}

function startLoad(img, src) {
  if (!src || stale(img, src)) return;

  const current = loaders.get(img);
  if (current && current.mediaSrc === src) {
    if (current.complete && current.naturalWidth) {
      /* Same source re-applied: repaint from the retained blob, or from the
         HTTP cache for the legacy fallback. */
      const blob = blobUrls.get(img);
      if (blob) {
        img.style.backgroundImage = cssUrl(blob);
        finish(img, src, current.naturalWidth, current.naturalHeight);
      } else {
        img.style.backgroundImage = cssUrl(src);
      }
      return;
    }
    if (!current.complete) return;
    loaders.delete(img);
  }

  const retained = blobUrls.get(img);
  if (retained) {
    paintRetainedBlob(img, src, retained);
    return;
  }

  cancelFetch(img);

  const canFetch = typeof fetch === 'function'
    && typeof AbortController === 'function'
    && !src.startsWith('data:')
    && !src.startsWith('blob:');
  if (!canFetch) {
    startImageLoad(img, src);
    return;
  }

  const state = {
    mediaSrc: src,
    complete: false,
    naturalWidth: 0,
    naturalHeight: 0,
  };
  loaders.set(img, state);

  const ctrl = new AbortController();
  controllers.set(img, ctrl);

  fetch(src, {
    signal: ctrl.signal,
    referrerPolicy: 'no-referrer',
    credentials: 'same-origin',
    mode: 'cors',
  }).then((resp) => {
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.blob();
  }).then((blob) => {
    if (controllers.get(img) === ctrl) controllers.delete(img);
    if (!blob || !blob.size) throw new Error('empty media');
    paintBlob(img, src, blob);
  }).catch((err) => {
    if (controllers.get(img) === ctrl) controllers.delete(img);
    if (err && err.name === 'AbortError') return;
    if (stale(img, src)) return;
    if (loaders.get(img) === state) loaders.delete(img);
    /* CORS / offline fallback — still strips the referrer. */
    startImageLoad(img, src);
  });
}

function setSource(img, src) {
  if (!src) {
    cancelFetch(img);
    releaseBlob(img);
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

  if (realSources.get(img) !== src) cleanup(img);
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
  /* The Home wallpaper is decorative full-bleed chrome, not copyable card
     artwork: shielding it would replace the real source with a 1x1 SVG and
     route a 250 KB image through a blob/CSS background for no benefit. */
  if (img.classList.contains('home-bg-img')) return;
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

function unshieldNode(node) {
  if (!(node instanceof Element)) return;
  const images = node.tagName === 'IMG'
    ? [node]
    : Array.from(node.querySelectorAll('img'));
  for (const img of images) cleanup(img);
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
        m.removedNodes.forEach(unshieldNode);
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
