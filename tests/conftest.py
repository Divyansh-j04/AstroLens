"""Shared test setup: lets tests import the backend's `app` package."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))


import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def fresh_chat_limits():
    """Every test starts with empty /chat rate-limit counts, so tests never limit each other."""
    from app.main import chat_limiter

    chat_limiter.reset()
    yield
