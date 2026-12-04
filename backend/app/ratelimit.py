"""A small in-memory rate limiter for /chat, so nobody can use up the shared Groq allowance.

Three limits, all counted in this server process (a restart clears them):
- per visitor per minute (stops rapid-fire scripts),
- per visitor per day,
- for everyone together per day (the real guard on the Groq quota, even if a visitor changes address).
A "day" is a UTC calendar day.
"""

import math
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass


@dataclass
class Verdict:
    allowed: bool
    message: str = ""
    retry_after_s: int = 0


def seconds_to_utc_midnight(now: float) -> int:
    return max(1, math.ceil(86_400 - now % 86_400))


class RateLimiter:
    def __init__(self, per_minute: int, per_day: int, global_per_day: int,
                 clock: Callable[[], float] = time.time) -> None:
        self.per_minute = per_minute
        self.per_day = per_day
        self.global_per_day = global_per_day
        self.clock = clock
        self._lock = threading.Lock()
        self.reset()

    def reset(self) -> None:
        self._day = int(self.clock() // 86_400)
        self._recent: dict[str, deque[float]] = {}  # visitor -> times of their requests in the last minute
        self._today: dict[str, int] = {}  # visitor -> requests today
        self._total_today = 0

    def check(self, visitor: str) -> Verdict:
        """Count one request from `visitor` if it is within the limits; otherwise say why not."""
        with self._lock:
            now = self.clock()
            if int(now // 86_400) != self._day:  # a new day: start the daily counts again
                self.reset()
                now = self.clock()
            if self._total_today >= self.global_per_day:
                return Verdict(False, "The chat has answered as many questions as it can today. "
                                      "Please come back tomorrow; photos and typed commands still work.",
                               seconds_to_utc_midnight(now))
            if self._today.get(visitor, 0) >= self.per_day:
                return Verdict(False, f"You have asked {self.per_day} questions today, the daily limit. "
                                      "Please come back tomorrow.", seconds_to_utc_midnight(now))
            recent = self._recent.setdefault(visitor, deque())
            while recent and now - recent[0] >= 60:
                recent.popleft()
            if len(recent) >= self.per_minute:
                wait = max(1, math.ceil(60 - (now - recent[0])))
                return Verdict(False, f"You're asking quickly. Please wait {wait} seconds and try again.", wait)
            recent.append(now)
            self._today[visitor] = self._today.get(visitor, 0) + 1
            self._total_today += 1
            return Verdict(True)
