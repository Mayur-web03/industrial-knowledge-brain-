import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from redis import RedisError
from backend.knowledge_graph import flag_cache as cache


class FlagCacheTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.enterContext(patch.object(cache, "ROOT", root))
        for code in ("A", "B"):
            (root / code).mkdir()
            (root / code / "knowledge_graph.json").write_text("{}")
        self.enterContext(patch.dict(os.environ, {"REDIS_URL": "redis://localhost"}))
        self.compute = Mock(return_value=[{"equipment": "pump"}])

    def test_disabled(self):
        os.environ["REDIS_URL"] = ""
        with patch.object(cache, "_client") as client:
            self.assertEqual(cache.cached_flags("A", self.compute), self.compute.return_value)
            client.assert_not_called()

    def test_outage_and_bad_data(self):
        with patch.object(cache, "_client") as client, self.assertLogs(cache.log):
            client.return_value.get.side_effect = [RedisError(), b"invalid", None]
            client.return_value.set.side_effect = RedisError()
            for _ in range(3):
                self.assertEqual(cache.cached_flags("A", self.compute), self.compute.return_value)
            self.assertEqual(self.compute.call_count, 3)

    def check_versions(self):
        cache.cached_flags("A", self.compute)
        self.assertEqual(cache.cached_flags("A", self.compute), self.compute.return_value)
        self.compute.assert_called_once_with("A")
        cache.cached_flags("B", self.compute)
        self.compute.assert_called_with("B")
        (cache.ROOT / "A" / "knowledge_graph.json").write_text('{"nodes":[]}')
        cache.cached_flags("A", self.compute)
        self.assertEqual(self.compute.call_count, 3)

    def test_versions(self):
        entries = {}
        with patch.object(cache, "_client") as client:
            client.return_value.get.side_effect = entries.get
            client.return_value.set.side_effect = lambda k, v, ex: entries.update({k: v})
            self.check_versions()
            self.assertEqual(client.return_value.set.call_args.kwargs["ex"], 300)

    @unittest.skipUnless(os.getenv("TEST_REDIS_URL"), "requires integration Redis")
    def test_real_redis(self):
        os.environ["REDIS_URL"] = os.environ["TEST_REDIS_URL"]
        self.check_versions()
