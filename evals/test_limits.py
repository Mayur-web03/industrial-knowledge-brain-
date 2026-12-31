import os
import secrets
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from redis import RedisError
from backend.auth import limits


class LimitTests(unittest.TestCase):
    def test_redis_outage(self):
        with patch.dict(os.environ, REDIS_URL="redis://localhost"), patch.object(
            limits, "_redis", side_effect=RedisError()
        ), self.assertRaises(HTTPException) as error:
            limits.limit("login-ip", "example", 5)
        self.assertEqual(error.exception.status_code, 503)

    @unittest.skipUnless(os.getenv("TEST_REDIS_URL"), "requires integration Redis")
    def test_shared_redis(self):
        identity = secrets.token_hex(16)
        with patch.dict(os.environ, REDIS_URL=os.environ["TEST_REDIS_URL"]), patch.object(
            limits, "time"
        ) as clock:
            clock.time.return_value = 123
            limits.limit("login-account", identity, 1)
            limits._redis.cache_clear()
            with self.assertRaises(HTTPException) as error:
                limits.limit("login-account", identity.upper(), 1)
            self.assertEqual(error.exception.status_code, 429)
            clock.time.return_value = 180
            limits.limit("login-account", identity, 1)
