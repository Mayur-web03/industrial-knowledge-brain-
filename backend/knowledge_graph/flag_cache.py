"""Optional Redis acceleration for graph-derived flags. Set REDIS_URL to enable."""
import json
import logging
import os
from functools import lru_cache
from pathlib import Path

from redis import Redis, RedisError

log = logging.getLogger(__name__)
ROOT = Path(__file__).resolve().parents[2] / "data" / "processed"


@lru_cache(maxsize=1)
def _client(url):
    return Redis.from_url(url, socket_connect_timeout=0.4, socket_timeout=0.4)


def cached_flags(industry_code, compute):
    url = os.getenv("REDIS_URL")
    if not url:
        return compute(industry_code)
    try:
        info = (ROOT / industry_code / "knowledge_graph.json").stat()
    except FileNotFoundError:
        return compute(industry_code)
    key = f"nexus:flags:v1:{industry_code}:{info.st_mtime_ns}:{info.st_size}"
    try:
        client = _client(url)
        raw = client.get(key)
        if raw is not None:
            flags = json.loads(raw)
            if isinstance(flags, list) and all(isinstance(item, dict) for item in flags):
                return flags
    except (RedisError, ValueError):
        log.warning("Flag cache read failed, computing directly")
        return compute(industry_code)

    flags = compute(industry_code)
    try:
        client.set(key, json.dumps(flags), ex=300)
    except RedisError:
        log.warning("Flag cache write failed")
    return flags
