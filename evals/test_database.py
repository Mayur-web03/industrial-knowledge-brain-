import sys
import unittest
from pathlib import Path
from unittest.mock import patch


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        backend = str(Path(__file__).resolve().parents[1] / "backend")
        self.enterContext(patch.object(sys, "path", [backend, *sys.path]))
        from database import build_engine
        self.build = build_engine

    def test_neon_url(self):
        engine = self.build("postgresql://role:a%40b@ep-demo-pooler.example.neon.tech/db?channel_binding=require")
        self.addCleanup(engine.dispose)
        self.assertEqual(engine.driver, "psycopg")
        self.assertEqual(engine.url.password, "a@b")
        self.assertEqual(engine.url.query["channel_binding"], "require")
        self.assertEqual(engine.url.query["sslmode"], "require")

    def test_preserve_verification(self):
        engine = self.build("postgres://db.example.org/db?sslmode=verify-full")
        self.addCleanup(engine.dispose)
        self.assertEqual(engine.url.query["sslmode"], "verify-full")

    def test_reject_insecure_remote(self):
        with self.assertRaisesRegex(ValueError, "TLS"):
            self.build("postgresql://db.example.org/db?sslmode=disable")
