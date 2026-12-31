"""Run the FastAPI auth routes with isolated SQLite and no AI credentials."""
import os
import secrets
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool


class AuthTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.enterClassContext(patch.object(sys, "path", [
            str(Path(__file__).resolve().parents[1] / "backend"), *sys.path
        ]))
        cls.enterClassContext(patch.dict(os.environ, {"JWT_SECRET": secrets.token_hex(32), "REDIS_URL": ""}))
        import database
        engine = create_engine("sqlite://", poolclass=StaticPool,
                               connect_args={"check_same_thread": False})
        cls.addClassCleanup(engine.dispose)
        cls.enterClassContext(patch.object(database, "engine", engine))
        cls.enterClassContext(patch.object(database, "SessionLocal", database.sessionmaker(bind=engine)))
        import app
        cls.client = cls.enterClassContext(TestClient(app.app))
        cls.creds = {"email": "plant@example.org", "password": secrets.token_urlsafe(20)}
        cls.signup = dict(cls.creds, industry_name="Test", industry_code="PLANT42")

    def test_login_and_workspace(self):
        response = self.client.post("/auth/signup", json=self.signup)
        self.assertEqual(response.status_code, 200)
        result = self.client.post("/auth/login", json=self.creds)
        self.assertEqual(result.status_code, 200)
        headers = {"Authorization": "Bearer " + result.json()["token"]}
        self.assertEqual(self.client.get("/auth/me", headers=headers).json()["industry_code"], "PLANT42")
        duplicate = dict(self.signup, email="second@example.org", industry_code="plant42")
        self.assertEqual(self.client.post("/auth/signup", json=duplicate).status_code, 409)
        self.assertEqual(self.client.post("/upload", headers=headers,
                                          files={"files": ("bad.exe", b"test")}).status_code, 400)

        self.assertNotIn("session_id", self.client.get("/auth/me", headers=headers).json())
        self.assertEqual(self.client.post("/auth/logout", headers=headers).status_code, 204)
        self.assertEqual(self.client.get("/auth/me", headers=headers).status_code, 401)
        original = {"Authorization": "Bearer " + response.json()["token"]}
        self.assertEqual(self.client.get("/auth/me", headers=original).status_code, 200)

    def test_limits(self):
        from auth import limits
        with patch.object(limits, "_counts", {}), patch.object(limits, "time") as clock:
            clock.time.return_value = 123
            for _ in range(8):
                limits.limit("login-account", self.creds["email"], 8)
            blocked = self.client.post("/auth/login", json=self.creds)
            self.assertEqual(blocked.status_code, 429)
            self.assertEqual(blocked.headers["retry-after"], "57")
            limits.limit("login-account", "another@example.org", 8)
            clock.time.return_value = 180
            limits.limit("login-account", self.creds["email"], 8)

    def test_stream_endpoint(self):
        import json
        from unittest.mock import Mock
        res = self.client.post("/auth/signup", json=dict(self.signup, email="chat@example.org",
                                                        industry_code="CHAT01"))
        headers = {"Authorization": "Bearer " + res.json()["token"]}
        self.assertIn(self.client.post("/ask/stream", json={"query": "Q"}).status_code, (401, 403))
        turn = {"role": "user", "content": "Pump"}
        for history in [[turn] * 9, [dict(turn, role="system")]]:
            bad = self.client.post("/ask/stream", headers=headers, json={"query": "Q", "history": history})
            self.assertEqual(bad.status_code, 422)
        service = Mock()
        service.stream.return_value = iter([{"type": "delta", "text": "A"}, {"type": "done", "answer": "A"}])
        with patch("app.get_pipeline_for_industry", return_value=service) as factory:
            response = self.client.post("/ask/stream", headers=headers, json={"query": "Q", "history": [turn]})
            factory.assert_called_once_with("CHAT01")
            service.stream.assert_called_once_with("Q", [turn], 5, 1)
            self.assertEqual([json.loads(x)["type"] for x in response.iter_lines()], ["delta", "done"])
            self.assertEqual(response.headers["cache-control"], "no-store")
            service.stream.side_effect = RuntimeError("private detail")
            failed = self.client.post("/ask/stream", headers=headers, json={"query": "Q"})
            self.assertEqual(failed.json()["type"], "error")
            self.assertNotIn("private detail", failed.text)

    def test_reserved_workspace(self):
        payload = dict(self.signup, industry_code="IND0001")
        self.assertEqual(self.client.post("/auth/signup", json=payload).status_code, 409)

    def test_private_upload_and_disabled_routes(self):
        response = self.client.post("/upload", files={"files": ("note.txt", b"test")})
        self.assertIn(response.status_code, (401, 403))
        for route in ("/auth/forgot-password", "/gmail/sync"):
            self.assertEqual(self.client.post(route).status_code, 404)

    def test_lightweight_startup(self):
        for name in ("chromadb", "torch", "chatbot.llm_client"):
            self.assertNotIn(name, sys.modules)
