import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool


class OperationTests(unittest.TestCase):
    def setUp(self):
        import os
        import secrets
        self.enterContext(patch.object(sys, "path", [str(Path(__file__).resolve().parents[1] / "backend"), *sys.path]))
        self.enterContext(patch.dict(os.environ, JWT_SECRET=secrets.token_hex(32), REDIS_URL=""))
        import operations
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        operations.Base.metadata.create_all(engine)
        self.enterContext(patch.object(operations, "SessionLocal", sessionmaker(bind=engine)))
        graph = {"nodes": [{"id": "P1", "type": "equipment"}],
                 "edges": [{"source": "report.pdf", "target": "P1"}]}
        self.enterContext(patch.object(operations, "load_graph", return_value=graph))
        self.user = {"user_id": 33, "industry_id": 1, "industry_code": "A"}
        self.service = Mock()
        api = FastAPI()
        api.include_router(operations.operations_router(self.service, lambda code: [
            {"filename": "report.pdf", "upload_date": "original"}, {"filename": "other.pdf"}]))
        self.client = self.enterContext(TestClient(api))
        self.assertIn(self.client.get("/operations").status_code, (401, 403))
        api.dependency_overrides[operations.get_current_user] = lambda: self.user

    def post(self, **fields):
        return self.client.post("/operations", json={"asset": "P1", **fields})

    def test_readings_and_scope(self):
        sample = dict(kind="reading", observed="2025-01-02", metric="pressure", value=1, threshold=2)
        self.assertEqual(self.post(**sample).status_code, 201)
        for invalid in [dict(value=-1), dict(observed="2999-01-01"), dict(threshold=0), dict(industry_id=2)]:
            self.assertEqual(self.post(**{**sample, **invalid}).status_code, 422)
        self.assertEqual(self.post(**sample, asset="unknown").status_code, 404)
        self.assertEqual(len(self.client.get("/operations").json()["entries"]), 1)
        self.user.update(industry_id=2, industry_code="B")
        self.assertEqual(self.client.get("/operations").json()["entries"], [])

    def test_review_requires_linked_source(self):
        review = dict(kind="review", state="reviewed", check="service", owner="M", note="Checked", due="2026-01-01")
        self.assertEqual(self.post(**review).status_code, 422)
        self.assertEqual(self.post(**review, source="other.pdf").status_code, 422)
        saved = self.post(**review, source="report.pdf")
        self.assertEqual(saved.status_code, 201)
        self.assertEqual(saved.json()["source_date"], "original")

    def test_stream_to_reviewed_lesson(self):
        stream = self.service.return_value.stream
        stream.return_value = iter([{"type":"delta","text":"Draft"},
                                    {"type":"done","answer":"Draft [1]","citations":[{"source":"report.pdf","number":1}]}])
        res = self.client.post("/operations/analysis", json={"asset":"P1","symptom":"Vibration"})
        draft = json.loads(list(res.iter_lines())[-1])["entry"]
        self.assertEqual(stream.call_args.kwargs["sources"], {"report.pdf"})
        self.assertEqual(draft["kind"], "analysis")
        lesson = dict(kind="lesson", title="Repair", finding="Verified", action="Logged",
                      source="report.pdf", analysis_id=draft["id"])
        self.assertEqual(self.post(**lesson, verified=False).status_code, 422)
        self.assertEqual(self.post(**lesson, verified=True).status_code, 201)
        self.user.update(industry_id=2, industry_code="B")
        self.assertEqual(self.post(**lesson, verified=True).status_code, 404)

    def test_no_evidence_no_saved_analysis(self):
        self.service.return_value.stream.return_value = iter([{"type":"done","answer":"Unknown","citations":[]}])
        res = self.client.post("/operations/analysis", json={"asset":"P1","symptom":"Vibration"})
        self.assertEqual(res.json()["answer"], "Unknown")
        self.assertEqual(self.client.get("/operations").json()["entries"], [])
