"""The /chat rate limiter: per visitor per minute, per visitor per day, and for everyone per day."""

from fastapi.testclient import TestClient

from app import main
from app.nlp import chat as chat_module
from app.ratelimit import RateLimiter


class Clock:
    def __init__(self, t: float = 1_000_000.0) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


def test_per_minute_limit_then_frees_up_after_a_minute():
    clock = Clock()
    rl = RateLimiter(per_minute=3, per_day=100, global_per_day=100, clock=clock)
    assert all(rl.check("a").allowed for _ in range(3))
    blocked = rl.check("a")
    assert not blocked.allowed and "wait" in blocked.message and 1 <= blocked.retry_after_s <= 60
    assert rl.check("b").allowed  # another visitor is not affected
    clock.t += 60
    assert rl.check("a").allowed


def test_per_day_limit_resets_at_utc_midnight():
    clock = Clock(86_400 * 20 + 100)
    rl = RateLimiter(per_minute=100, per_day=2, global_per_day=100, clock=clock)
    assert rl.check("a").allowed and rl.check("a").allowed
    blocked = rl.check("a")
    assert not blocked.allowed and "tomorrow" in blocked.message
    assert blocked.retry_after_s == 86_400 - 100
    clock.t = 86_400 * 21  # next UTC day
    assert rl.check("a").allowed


def test_global_limit_applies_to_everyone():
    rl = RateLimiter(per_minute=100, per_day=100, global_per_day=2, clock=Clock())
    assert rl.check("a").allowed and rl.check("b").allowed
    blocked = rl.check("c")
    assert not blocked.allowed and "photos and typed commands still work" in blocked.message


def test_blocked_requests_are_not_counted():
    clock = Clock()
    rl = RateLimiter(per_minute=1, per_day=100, global_per_day=100, clock=clock)
    assert rl.check("a").allowed
    for _ in range(5):
        assert not rl.check("a").allowed
    clock.t += 60
    assert rl.check("a").allowed


def test_chat_endpoint_returns_429_with_retry_after(monkeypatch):
    monkeypatch.setattr(chat_module, "call_llm", lambda messages: "Mars is red [1].")
    monkeypatch.setattr(main, "chat_limiter", RateLimiter(per_minute=2, per_day=100, global_per_day=100))
    client = TestClient(main.app)
    body = {"message": "Why is it red?", "object_id": "mars"}
    assert client.post("/chat", json=body).status_code == 200
    assert client.post("/chat", json=body).status_code == 200
    r = client.post("/chat", json=body)
    assert r.status_code == 429
    assert "wait" in r.json()["detail"] and int(r.headers["retry-after"]) >= 1
    # a different visitor behind the host's proxy is counted separately
    assert client.post("/chat", json=body, headers={"X-Forwarded-For": "203.0.113.9, 10.0.0.1"}).status_code == 200


def test_navigate_and_health_are_not_limited(monkeypatch):
    monkeypatch.setattr(main, "chat_limiter", RateLimiter(per_minute=1, per_day=1, global_per_day=1))
    client = TestClient(main.app)
    for _ in range(5):
        assert client.get("/health").status_code == 200
        assert client.post("/navigate", json={"text": "mars"}).status_code == 200
