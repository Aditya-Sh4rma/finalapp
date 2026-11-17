"""Private Backblaze B2 storage for Mini App profile media.

Only object keys and image metadata ever reach MongoDB. Every response URL is a
short-lived presigned GET URL generated on demand; the bucket stays private.
"""
import asyncio
import io
import logging
import time
import uuid
from collections import OrderedDict
from functools import lru_cache

from backend.app.config import settings
from backend.app.utils import ApiError

logger = logging.getLogger(__name__)

MAX_UPLOAD_BYTES = 8 * 1024 * 1024
MAX_PIXELS = 20_000_000
MIN_SIDE = 32
MAX_SIDE = 6000

AVATAR_SIZE = (640, 640)
BANNER_SIZE = (1680, 600)
ANNOUNCEMENT_MAX = (1600, 1600)
WALLPAPER_MAX = (2000, 2000)

_ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}
_ALLOWED_KINDS = {"avatar", "banner", "announcement", "wallpaper"}

# Reuse presigned URLs for their lifetime. Regenerating on every profile read
# changes the query string, which makes browsers treat the same image as a new
# resource and download it again on every visit.
_PRESIGN_CACHE: OrderedDict[str, tuple[str, float]] = OrderedDict()
_PRESIGN_CACHE_MAX = 1024


def is_configured() -> bool:
    return bool(
        settings.B2_KEY_ID
        and settings.B2_APPLICATION_KEY
        and settings.B2_ENDPOINT_URL
        and settings.B2_REGION
        and settings.B2_BUCKET_NAME
    )


@lru_cache(maxsize=1)
def _client():
    if not is_configured():
        raise ApiError(503, "MEDIA_UNAVAILABLE", "Image storage is not configured")
    try:
        import boto3
        from botocore.config import Config
    except ImportError:
        raise ApiError(503, "MEDIA_UNAVAILABLE", "Image storage is not available")

    return boto3.client(
        "s3",
        endpoint_url=settings.B2_ENDPOINT_URL,
        region_name=settings.B2_REGION,
        aws_access_key_id=settings.B2_KEY_ID,
        aws_secret_access_key=settings.B2_APPLICATION_KEY,
        config=Config(
            signature_version="s3v4",
            retries={"max_attempts": 2, "mode": "standard"},
            connect_timeout=8,
            read_timeout=20,
        ),
    )


def _object_key(user_id: int, kind: str) -> str:
    if kind not in _ALLOWED_KINDS:
        raise ValueError("invalid media kind")
    if kind == "announcement":
        return f"announcements/{int(user_id)}/{uuid.uuid4().hex}.webp"
    if kind == "wallpaper":
        return f"announcements/wallpaper/{uuid.uuid4().hex}.webp"
    return f"profiles/{int(user_id)}/{kind}/{uuid.uuid4().hex}.webp"


def _process_image(data: bytes, kind: str) -> tuple[bytes, int, int]:
    if not data:
        raise ApiError(400, "INVALID_IMAGE", "Choose an image to upload")
    if len(data) > MAX_UPLOAD_BYTES:
        raise ApiError(413, "IMAGE_TOO_LARGE", "Image must be 8 MB or smaller")

    try:
        from PIL import Image, ImageOps, UnidentifiedImageError
    except ImportError:
        raise ApiError(503, "MEDIA_UNAVAILABLE", "Image processing is not available")

    try:
        with Image.open(io.BytesIO(data)) as probe:
            fmt = (probe.format or "").upper()
            width, height = probe.size
            if fmt not in _ALLOWED_FORMATS:
                raise ApiError(400, "INVALID_IMAGE", "Upload a JPEG, PNG, or WebP image")
            if (width < MIN_SIDE or height < MIN_SIDE
                    or width > MAX_SIDE or height > MAX_SIDE
                    or width * height > MAX_PIXELS):
                raise ApiError(
                    400,
                    "INVALID_IMAGE_DIMENSIONS",
                    "Image dimensions are not supported",
                )
            probe.verify()

        img = Image.open(io.BytesIO(data))
        img.load()
        if getattr(img, "n_frames", 1) > 1:
            img.seek(0)
        img = ImageOps.exif_transpose(img)

        if kind == "announcement":
            # Keep the full composition for channel media instead of cropping
            # it to a fixed ratio.
            img.thumbnail(ANNOUNCEMENT_MAX, Image.Resampling.LANCZOS)
        elif kind == "wallpaper":
            img.thumbnail(WALLPAPER_MAX, Image.Resampling.LANCZOS)
        else:
            target = AVATAR_SIZE if kind == "avatar" else BANNER_SIZE
            centering = (0.5, 0.4) if kind == "avatar" else (0.5, 0.5)
            img = ImageOps.fit(
                img,
                target,
                method=Image.Resampling.LANCZOS,
                centering=centering,
            )

        if img.mode in ("RGBA", "LA") or (
                img.mode == "P" and "transparency" in img.info):
            alpha = img.convert("RGBA").getchannel("A")
            base = Image.new("RGB", img.size, (255, 255, 255))
            base.paste(img.convert("RGBA"), mask=alpha)
            img = base
        else:
            img = img.convert("RGB")

        out = io.BytesIO()
        img.save(out, "WEBP", quality=84 if kind in ("avatar", "announcement") else 82, method=6)
        return out.getvalue(), img.width, img.height
    except ApiError:
        raise
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError,
            Image.DecompressionBombError):
        raise ApiError(400, "INVALID_IMAGE", "Upload a valid JPEG, PNG, or WebP image")


def _upload_sync(key: str, payload: bytes) -> None:
    _client().put_object(
        Bucket=settings.B2_BUCKET_NAME,
        Key=key,
        Body=payload,
        ContentType="image/webp",
        CacheControl="private, max-age=3600",
    )


async def upload_image(user_id: int, kind: str, data: bytes) -> dict:
    payload, width, height = _process_image(data, kind)
    key = _object_key(user_id, kind)
    try:
        await asyncio.to_thread(_upload_sync, key, payload)
    except ApiError:
        raise
    except Exception as exc:
        logger.warning("B2 upload failed (%s)", type(exc).__name__)
        raise ApiError(502, "MEDIA_UPLOAD_FAILED", "Could not store the image. Try again.")

    return {
        "key": key,
        "width": width,
        "height": height,
        "bytes": len(payload),
        "content_type": "image/webp",
    }


def presigned_get_url(key: str | None) -> str | None:
    if not key or not is_configured():
        return None
    ttl = max(60, int(settings.B2_PRESIGN_TTL))
    now = time.time()
    cached = _PRESIGN_CACHE.get(key)
    if cached and cached[1] > now:
        _PRESIGN_CACHE.move_to_end(key)
        return cached[0]
    try:
        url = _client().generate_presigned_url(
            "get_object",
            Params={"Bucket": settings.B2_BUCKET_NAME, "Key": key},
            ExpiresIn=ttl,
        )
        # Refresh a little before the signature actually expires.
        _PRESIGN_CACHE[key] = (url, now + max(30, ttl - 120))
        _PRESIGN_CACHE.move_to_end(key)
        while len(_PRESIGN_CACHE) > _PRESIGN_CACHE_MAX:
            _PRESIGN_CACHE.popitem(last=False)
        return url
    except Exception as exc:
        logger.warning("B2 presign failed (%s)", type(exc).__name__)
        return None


def _delete_sync(key: str) -> None:
    """Permanently remove an object and every version behind it.

    The bucket has versioning enabled. A plain delete_object would only add a
    delete marker and keep the old payload forever, which silently fills B2.
    """
    client = _client()
    targets = []
    try:
        pages = client.get_paginator("list_object_versions").paginate(
            Bucket=settings.B2_BUCKET_NAME, Prefix=key)
        for page in pages:
            for item in (page.get("Versions") or []) + (page.get("DeleteMarkers") or []):
                if item.get("Key") == key and item.get("VersionId"):
                    targets.append({"Key": key, "VersionId": item["VersionId"]})
    except Exception as exc:
        logger.warning("B2 version list failed (%s)", type(exc).__name__)
        targets = []

    if targets:
        failed = []
        for start in range(0, len(targets), 1000):
            res = client.delete_objects(
                Bucket=settings.B2_BUCKET_NAME,
                Delete={"Objects": targets[start:start + 1000], "Quiet": True},
            )
            failed.extend(res.get("Errors") or [])
        if failed:
            raise RuntimeError(f"{len(failed)} object versions were not deleted")
        return

    # Unversioned bucket (or an already missing object): avoid creating a new
    # delete marker by checking existence first.
    try:
        client.head_object(Bucket=settings.B2_BUCKET_NAME, Key=key)
    except Exception:
        return
    client.delete_object(Bucket=settings.B2_BUCKET_NAME, Key=key)


async def delete_image(key: str | None) -> bool:
    if not key:
        return True
    if not is_configured():
        logger.warning("B2 delete skipped: storage is not configured")
        return False
    for attempt in range(2):
        try:
            await asyncio.to_thread(_delete_sync, key)
            return True
        except Exception as exc:
            logger.warning("B2 delete failed (%s, attempt %d)",
                           type(exc).__name__, attempt + 1)
    return False
