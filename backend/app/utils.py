from datetime import datetime, timezone


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


def serialize_doc(doc: dict, skip=("_id",)) -> dict:
    out = {}
    for k, v in doc.items():
        if k in skip:
            continue
        out[k] = serialize_value(v)
    return out


def serialize_value(v):
    if isinstance(v, datetime):
        return iso(v)
    if isinstance(v, dict):
        return {k: serialize_value(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [serialize_value(x) for x in v]
    return v


def oid_str(doc: dict) -> dict:
    if doc and "_id" in doc:
        doc["id"] = str(doc["_id"])
    return doc


class ApiError(Exception):
    def __init__(self, status_code: int, code: str, detail: str):
        self.status_code = status_code
        self.code = code
        self.detail = detail
        super().__init__(detail)
