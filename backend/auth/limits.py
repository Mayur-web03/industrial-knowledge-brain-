"""Fixed windows. REDIS_URL shares counters across workers."""
import hashlib
import os
import time
from functools import lru_cache
from threading import Lock

from fastapi import HTTPException
from redis import Redis, RedisError

_lock = Lock()
_counts = {}
_window = None


@lru_cache(maxsize=1)
def _redis(url):
    return Redis.from_url(url, socket_connect_timeout=0.4, socket_timeout=0.4)


def _count(key, window):
    global _window
    url = os.getenv("REDIS_URL")
    if url:
        try:
            with _redis(url).pipeline(transaction=True) as pipe:
                return pipe.incr(key).expire(key, 120).execute()[0]
        except (RedisError, ValueError) as error:
            raise HTTPException(503, "Rate limit service unavailable",
                                headers={"Retry-After": "10"}) from error
    with _lock:
        if window != _window:
            _counts.clear()
            _window = window
        if len(_counts) >= 50000 and key not in _counts:
            raise HTTPException(503, "Server busy")
        _counts[key] = _counts.get(key, 0) + 1
        return _counts[key]


def limit(scope, identity, maximum):
    window, elapsed = divmod(int(time.time()), 60)
    digest = hashlib.sha256(str(identity).casefold().encode()).hexdigest()
    key = f"nexus:limit:{scope}:{window}:{digest}"
    if _count(key, window) > maximum:
        raise HTTPException(429, "Too many requests. Try again shortly.",
                            headers={"Retry-After": str(60 - elapsed)})


def limit_auth(request, email, signup=False):
    # Use the ASGI peer. Forwarded addresses must be resolved by a trusted proxy.
    peer = request.client.host if request.client else "unknown"
    limit("signup-ip" if signup else "login-ip", peer, 5 if signup else 20)
    if not signup:
        limit("login-account", email, 8)
