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
        cls.enterClassContext(patch.dict(os.environ, {"FRONTEND_ORIGIN": "https://app.example.org", "JWT_SECRET": secrets.token_hex(32), "REDIS_URL": ""}))
        cls.enterClassContext(patch.dict(os.environ, NEON_STORAGE_BUCKET=""))
        import database
        if os.getenv("TEST_POSTGRES_URL"):
            engine = database.build_engine(os.environ["TEST_POSTGRES_URL"])
        else:
            engine = create_engine("sqlite://", poolclass=StaticPool,
                                   connect_args={"check_same_thread": False})
        cls.addClassCleanup(engine.dispose)
        cls.enterClassContext(patch.object(database, "engine", engine))
        cls.enterClassContext(patch.object(database, "SessionLocal", database.sessionmaker(bind=engine)))
        import app
        cls.client = cls.enterClassContext(TestClient(
            app.app, base_url="https://api.example.org",
            headers={"Origin": "https://app.example.org", "X-Nexus-Request": "1"},
        ))
        cls.creds = {"email": "plant@example.org", "password": secrets.token_urlsafe(20)}
        cls.signup = dict(cls.creds, industry_name="Test", industry_code="PLANT42")

    def setUp(self):
        self.client.cookies.clear()

    def session_headers(self, result):
        self.assertEqual(result.status_code, 200)
        self.assertNotIn("token", result.json())
        cookie = result.headers["set-cookie"]
        for flag in ("HttpOnly", "Secure", "SameSite=strict", "Path=/", "Max-Age=28800"):
            self.assertIn(flag, cookie)
        self.assertNotIn("Domain=", cookie)
        self.assertEqual(result.headers["cache-control"], "no-store")
        self.client.cookies.clear()
        return {"Cookie": "__Host-nexus=" + result.cookies["__Host-nexus"]}

    def test_request_origin(self):
        for invalid in ({"Origin": "https://other.example.org"}, {"Origin": "null"},
                        {"X-Nexus-Request": ""}):
            self.assertEqual(self.client.post("/auth/login", headers=invalid, json={}).status_code, 403)
        with TestClient(self.client.app, base_url="https://api.example.org") as anonymous:
            self.assertEqual(anonymous.post("/auth/login", json={}).status_code, 403)
            self.assertEqual(anonymous.post("/auth/login", headers={"X-Nexus-Request":"1"}).status_code, 403)
            self.assertEqual(anonymous.post("/auth/login", headers={"Origin":"https://app.example.org"}).status_code, 403)

    def test_invalid_password_is_not_echoed(self):
        response = self.client.post("/auth/signup", json=dict(self.signup, password="short-test"))
        self.assertEqual(response.status_code, 422)
        self.assertNotIn("short-test", response.text)

    def test_login_and_workspace(self):
        response = self.client.post("/auth/signup", json=self.signup)
        self.assertEqual(response.status_code, 200)
        from database import SessionLocal
        from auth.models import User
        from auth.auth_utils import verify_password
        with SessionLocal() as db:
            stored = db.query(User).filter_by(email=self.creds["email"]).one().hashed_password
            self.assertTrue(stored.startswith("$2"))
            self.assertTrue(verify_password(self.creds["password"], stored))
            self.assertFalse(verify_password("incorrect", stored))
            self.assertNotIn(stored, response.text)
            self.assertNotIn(self.creds["password"], response.text)
        result = self.client.post("/auth/login", json=self.creds)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.client.get("/auth/me").status_code, 200)
        headers = self.session_headers(result)
        self.assertEqual(self.client.get("/auth/me", headers=headers).json()["industry_code"], "PLANT42")
        duplicate = dict(self.signup, email="second@example.org", industry_code="plant42")
        self.assertEqual(self.client.post("/auth/signup", json=duplicate).status_code, 409)
        self.assertEqual(self.client.post("/upload", headers=headers,
                                          files={"files": ("bad.exe", b"test")}).status_code, 400)

        self.assertNotIn("session_id", self.client.get("/auth/me", headers=headers).json())
        legacy = {"Authorization": "Bearer " + result.cookies["__Host-nexus"]}
        self.assertEqual(self.client.get("/auth/me", headers=legacy).status_code, 401)
        denied = self.client.post("/auth/logout", headers={**headers, "Origin": "https://evil.example.org"})
        self.assertEqual(denied.status_code, 403)
        logout = self.client.post("/auth/logout", headers=headers)
        self.assertEqual(logout.status_code, 204)
        self.assertIn("Max-Age=0", logout.headers["set-cookie"])
        self.assertEqual(self.client.get("/auth/me", headers=headers).status_code, 401)
        original = self.session_headers(response)
        self.assertEqual(self.client.get("/auth/me", headers=original).status_code, 200)
        from auth import auth_utils
        import time
        now = time.time()
        with patch.object(auth_utils, "time") as clock:
            clock.time.return_value = now + auth_utils.SESSION_SECONDS + 1
            self.assertEqual(self.client.get("/auth/me", headers=original).status_code, 401)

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
        headers = self.session_headers(res)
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

    @unittest.skipUnless(os.getenv("TEST_POSTGRES_URL"), "requires disposable pgvector")
    def test_postgres_index(self):
        import tempfile
        from unittest.mock import Mock
        import app
        import pg_index
        from vector_store.retriever import HybridRetriever
        signup = dict(self.signup, email="vector@example.org", industry_code="VECTOR")
        token = self.client.post("/auth/signup", json=signup)
        headers = self.session_headers(token)
        extract = Mock()
        extract.extract_entities.return_value = {"equipment": ["P1", "P2"]}
        def encode(texts):
            return [str([1, 0] + [0] * 382) if "pump" in t else str([0, 1] + [0] * 382)
                    for t in texts]
        with tempfile.TemporaryDirectory() as tmp, patch.object(
            app, "BASE_DIR", str(Path(tmp) / "backend")
        ), patch.dict(sys.modules, {"ingestion.entity_extractor": extract}), patch.object(
            pg_index, "encode", side_effect=encode
        ):
            (Path(tmp) / "backend").mkdir()
            name = "manual.txt"
            def upload(content):
                result = self.client.post("/upload", headers=headers, files={"files": (name, content)})
                self.assertEqual(result.json()["results"][0]["status"], "indexed")
            upload(b"valve\n\npump")
            index = HybridRetriever("VECTOR").vs
            self.assertEqual(index.search("pump")[0]["text"], "pump")
            self.assertEqual(index.search("pump", sources={"other"}), [])
            self.assertEqual(len(index.search("pump", sources={name})), 2)
            self.assertFalse(pg_index.PostgresIndex("OTHER").search("pump"))
            self.assertFalse(pg_index.PostgresIndex("OTHER").graph()["nodes"])
            with patch.object(app, "BASE_DIR", str(Path(tmp) / "cold")):
                self.assertEqual(self.client.get("/documents", headers=headers).json()["documents"][0]["filename"], name)
                self.assertEqual(len(self.client.get("/graph", headers=headers).json()["nodes"]), 3)
            extract.extract_entities.return_value = {"equipment": ["P3"]}
            upload(b"new pump")
            self.assertEqual(len(index.search("pump")), 1)
            self.assertEqual(set(HybridRetriever("VECTOR").nodes), {name, "P3"})
            extract.extract_entities.side_effect = ValueError("offline")
            self.assertEqual(self.client.post("/graph/rebuild", headers=headers).status_code, 503)
            self.assertIn("P3", HybridRetriever("VECTOR").nodes)
            extract.extract_entities.side_effect = None
            extract.extract_entities.return_value = {"equipment": ["P4"]}
            self.assertEqual(self.client.post("/graph/rebuild", headers=headers).status_code, 200)
            self.assertIn("P4", HybridRetriever("VECTOR").nodes)
            self.assertEqual(self.client.delete("/documents/" + name, headers=headers).status_code, 200)
            self.assertFalse(index.search("pump"))
            self.assertFalse(index.graph()["nodes"])
            pdf = Path(__file__).resolve().parents[1] / "data/raw_docs/IND0001/Maintenance_Report_Pump101.pdf"
            name = pdf.name
            with app._upload_lock:
                busy = self.client.post("/upload", headers=headers, files={"files": (name, pdf.read_bytes())})
                self.assertEqual(busy.status_code, 429)
            upload(pdf.read_bytes())
            self.assertEqual(index.search("pump")[0]["page"], 1)
            self.assertEqual(self.client.get("/files/" + name, headers=headers).content, pdf.read_bytes())

    @unittest.skipIf(os.getenv("TEST_POSTGRES_URL"), "local Chroma lifecycle")
    def test_document_lifecycle(self):
        import tempfile
        from unittest.mock import Mock
        import app
        extract = Mock()
        extract.extract_entities.return_value = {"equipment": ["P1"], "procedures": ["SP1"]}
        store = Mock()
        user = {"industry_code": "WORK01", "user_id": 808}
        with tempfile.TemporaryDirectory() as tmp, patch.object(
            app, "BASE_DIR", str(Path(tmp) / "backend")
        ), patch.dict(app.app.dependency_overrides, {app.get_current_user: lambda: user}), patch.object(
            app, "get_vector_store_for_industry", return_value=store
        ), patch.dict(sys.modules, {"ingestion.entity_extractor": extract}):
            (Path(tmp) / "backend").mkdir()

            def upload(name, content):
                response = self.client.post("/upload", files={"files": (name, content)})
                self.assertEqual(response.status_code, 200)
                return response.json()["results"][0]["status"]

            self.assertEqual(upload("report.txt", b"Maintenance report"), "indexed")
            self.assertEqual(upload("copy.txt", b"Maintenance report"), "duplicate")
            store.add_documents.assert_called_once()
            records = self.client.get("/documents").json()["documents"]
            self.assertEqual(len(records), 1)
            self.assertEqual(records[0]["category"], "Maintenance")
            self.assertNotIn("digest", records[0])
            self.assertEqual(len(self.client.get("/graph").json()["nodes"]), 3)
            user["industry_code"] = "WORK02"
            self.assertEqual(self.client.get("/documents").json()["documents"], [])
            user["industry_code"] = "WORK01"
            extract.extract_entities.side_effect = ValueError("offline")
            self.assertEqual(upload("report.txt", b"Inspection report"), "partial")
            self.assertEqual(self.client.get("/graph").json()["nodes"], [])
            extract.extract_entities.side_effect = None
            before = self.client.get("/documents").json()["documents"][0]["upload_date"]
            retry = self.client.post("/documents/report.txt/reindex")
            self.assertEqual(retry.json()["status"], "indexed")
            self.assertEqual(self.client.get("/documents").json()["documents"][0]["upload_date"], before)
            self.assertEqual(self.client.post("/documents/missing.txt/reindex").status_code, 404)
            store.delete_document.side_effect = RuntimeError("unavailable")
            self.assertEqual(self.client.delete("/documents/report.txt").status_code, 500)
            self.assertEqual(len(self.client.get("/documents").json()["documents"]), 1)
            store.delete_document.reset_mock(side_effect=True)
            self.assertEqual(self.client.delete("/documents/report.txt").status_code, 200)
            self.assertEqual(self.client.get("/documents").json()["documents"], [])
            self.assertEqual(self.client.get("/graph").json()["nodes"], [])
            store.delete_document.assert_called_once_with("report.txt")

    def test_reserved_workspace(self):
        payload = dict(self.signup, industry_code="IND0001")
        self.assertEqual(self.client.post("/auth/signup", json=payload).status_code, 409)

    def test_private_upload_and_disabled_routes(self):
        response = self.client.post("/upload", files={"files": ("note.txt", b"test")})
        self.assertIn(response.status_code, (401, 403))
        self.assertIn(self.client.get("/uploads").status_code, (401, 403))
        self.assertIn(self.client.post("/uploads", files={"files": ("note.txt", b"test")}).status_code, (401, 403))
        self.assertEqual(self.client.post("/gmail/sync").status_code, 404)

    def test_lightweight_startup(self):
        for name in ("chromadb", "torch", "chatbot.llm_client"):
            self.assertNotIn(name, sys.modules)

    def test_verified_recovery(self):
        from auth import limits, recovery
        from auth.models import PasswordReset
        self.enterContext(patch.object(limits, "_counts", {}))
        self.enterContext(patch.dict(os.environ, RECOVERY_ORIGIN="https://app.example.org",
                                    RESEND_API_KEY="test", RECOVERY_FROM="team@example.org"))
        mail = self.enterContext(patch.object(recovery.httpx, "post"))
        account = dict(self.signup, email="recover@example.org", industry_code="RECOVER")
        session = self.client.post("/auth/signup", json=account)
        headers = self.session_headers(session)
        forgot = "/auth/forgot-password"
        unknown = self.client.post(forgot, json={"email": "unknown@example.org"})
        mail.assert_not_called()
        email = {"email": account["email"]}

        def request_link():
            response = self.client.post(forgot, json=email)
            self.assertEqual(response.status_code, 202)
            self.assertEqual(response.json(), unknown.json())
            message = mail.call_args.kwargs["json"]
            self.assertEqual(message["to"], [account["email"]])
            return message["text"].split("https://app.example.org/auth#reset=")[1].split()[0]

        password = secrets.token_urlsafe(18)

        def change(token, value=password):
            return self.client.post("/auth/reset-password", json={"token": token, "password": value}).status_code

        first = request_link()
        with recovery.SessionLocal() as db:
            row = db.query(PasswordReset).filter_by(digest=recovery.digest(first)).one()
            row.expires = 1
            db.commit()
        self.assertEqual(change(first), 400)
        latest = request_link()
        with patch.object(limits, "_counts", {}):
            for _ in range(2):
                limits.limit("recovery-account", account["email"], 2)
            self.assertEqual(self.client.post(forgot, json=email).status_code, 429)
        self.assertEqual(change(first), 400)
        self.assertEqual(change(latest, "short"), 422)
        self.assertEqual(change(latest, chr(30028) * 25), 422)
        self.assertEqual(self.client.get("/auth/me", headers=headers).status_code, 200)
        self.assertEqual(change(latest), 200)
        self.assertEqual(change(latest), 400)
        self.assertEqual(self.client.get("/auth/me", headers=headers).status_code, 401)
        for value, status in [(account["password"], 401), (password, 200)]:
            result = self.client.post("/auth/login", json=dict(email, password=value))
            self.assertEqual(result.status_code, status)
        self.assertEqual(mail.call_count, 3)
        with patch.dict(os.environ, RESEND_API_KEY=""):
            self.assertEqual(self.client.post(forgot, json={"email": "other@example.org"}).status_code, 503)

    def test_workspace_invitations(self):
        from auth import limits, invitations
        from auth.models import Invitation
        self.enterContext(patch.object(limits, "_counts", {}))
        self.enterContext(patch.dict(os.environ, RECOVERY_ORIGIN="https://app.example.org",
                                    RESEND_API_KEY="test", RECOVERY_FROM="onboarding@resend.dev"))
        mail = self.enterContext(patch.object(invitations, "send_email", return_value=True))
        path = "/auth/invitations"

        def headers(route, payload):
            return self.session_headers(self.client.post(route, json=payload))

        owner = headers("/auth/signup", dict(self.signup, email="boss@example.org", industry_code="BOSS"))
        other = headers("/auth/signup", dict(self.signup, email="other@example.org", industry_code="OTHER"))
        target = {"email": "member@example.org"}

        def issue(address):
            res = self.client.post(path, headers=owner, json=address)
            self.assertEqual(res.status_code, 200, res.text)
            token = mail.call_args.args[2].split("/auth#invite=")[1].split()[0]
            self.assertNotIn(token, res.text)
            return token

        def accept(token, address=target):
            return self.client.post(path + "/accept", json=dict(address, token=token,
                password=self.creds["password"], role="owner", industry_id=999)).status_code

        first = issue(target)
        self.assertEqual(self.client.get(path, headers=other).json()["pending"], [])
        self.client.post(path + "/revoke", headers=other, json=target)
        listing = self.client.get(path, headers=owner).json()
        self.assertTrue(listing["sandbox"])
        self.assertEqual(listing["pending"][0]["email"], target["email"])
        latest = issue(target)
        self.assertEqual(accept(first), 400)
        self.assertEqual(accept(latest, {"email": "wrong@example.org"}), 400)
        self.assertEqual(accept(latest), 200)
        self.assertEqual(accept(latest), 400)
        member = headers("/auth/login", dict(target, password=self.creds["password"]))
        me = self.client.get("/auth/me", headers=member).json()
        self.assertEqual((me["industry_code"], me["role"]), ("BOSS", "member"))
        self.assertEqual(self.client.post(path, headers=member, json=target).status_code, 403)
        self.assertEqual(self.client.get(path, headers=member).status_code, 403)
        self.assertEqual(self.client.post(path + "/revoke", headers=member, json=target).status_code, 403)
        second = {"email": "second-invite@example.org"}
        revoked = issue(second)
        self.client.post(path + "/revoke", headers=owner, json=second)
        self.assertEqual(accept(revoked, second), 400)
        expired = issue(second)
        with invitations.SessionLocal() as db:
            db.query(Invitation).filter_by(email=second["email"]).update({"expires": 1})
            db.commit()
        self.assertEqual(accept(expired, second), 400)
        mail.return_value = False
        res = self.client.post(path, headers=owner, json={"email": "fail@example.org"})
        self.assertEqual(res.status_code, 502)
        self.assertEqual(self.client.get(path, headers=owner).json()["pending"], [])
