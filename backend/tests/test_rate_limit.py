from starlette.requests import Request

import backend.app.main as main


def _request(peer="127.0.0.1", forwarded=None):
    headers = []
    if forwarded is not None:
        headers.append((b"x-forwarded-for", forwarded.encode()))
    return Request({
        "type": "http",
        "method": "GET",
        "path": "/api/v1/me",
        "headers": headers,
        "query_string": b"",
        "client": (peer, 1234),
    })


def test_rate_limit_classes():
    assert main._rate_limit_for("/api/v1/me") == 120
    assert main._rate_limit_for("/api/v1/users/search") == 20
    assert main._rate_limit_for("/healthz") is None
    assert main._rate_limit_for("/api/v1/healthz") is None


def test_rate_limit_exempts_media_and_websockets():
    for path in (
        "/api/v1/users/42/avatar",
        "/api/v1/characters/7/image",
        "/api/v1/chat/stickers/file/abc",
        "/api/v1/music/stream/video",
        "/api/v1/music/ws",
        "/api/v1/mafia/ws",
    ):
        assert main._rate_limit_for(path) is None, path


def test_client_ip_trusts_forwarded_hop_only_from_loopback():
    assert main._client_ip(_request("127.0.0.1", "203.0.113.1, 10.0.0.2")) \
        == "203.0.113.1"
    assert main._client_ip(_request("198.51.100.5", "203.0.113.1")) \
        == "198.51.100.5"
    assert main._client_ip(_request("127.0.0.1", None)) == "127.0.0.1"
