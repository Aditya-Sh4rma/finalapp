import os
import tempfile

import pytest
from PIL import Image

from backend.app.services import char_images


@pytest.mark.asyncio
async def test_web_variant_resizes_and_caches_webp():
    cid = 987654321
    with tempfile.NamedTemporaryFile(suffix='.jpg', delete=False) as fh:
        src = fh.name
    try:
        Image.new('RGB', (1200, 900), (90, 40, 55)).save(src, 'JPEG')
        out = await char_images.web_variant(src, cid, 800)
        assert out and os.path.exists(out)
        with Image.open(out) as im:
            assert im.format == 'WEBP'
            assert im.width == 800
        # Second call reuses the cache file.
        again = await char_images.web_variant(src, cid, 800)
        assert again == out
    finally:
        try: os.unlink(src)
        except OSError: pass
        target = os.path.join(char_images.CACHE_DIR, 'variants', f'{cid}-w800.webp')
        try: os.unlink(target)
        except OSError: pass


@pytest.mark.asyncio
async def test_small_source_is_not_recompressed():
    cid = 987654322
    with tempfile.NamedTemporaryFile(suffix='.jpg', delete=False) as fh:
        src = fh.name
    try:
        Image.new('RGB', (400, 600), (10, 20, 30)).save(src, 'JPEG')
        assert await char_images.web_variant(src, cid, 1200) is None
    finally:
        try: os.unlink(src)
        except OSError: pass
        target = os.path.join(char_images.CACHE_DIR, 'variants', f'{cid}-w1200.webp')
        try: os.unlink(target)
        except OSError: pass
