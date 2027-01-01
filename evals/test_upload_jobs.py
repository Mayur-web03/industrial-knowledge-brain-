import sys
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException, UploadFile
from sqlalchemy import create_engine, select, update


class UploadJobsTests(unittest.TestCase):
    def setUp(self):
        path = str(Path(__file__).resolve().parents[1] / "backend")
        self.enterContext(patch.object(sys, "path", [path, *sys.path]))
        from upload_jobs import UploadQueue, jobs
        self.engine = create_engine("sqlite://")
        self.addCleanup(self.engine.dispose)
        self.jobs = jobs
        self.user = dict(user_id=7, industry_code="TEST01", industry_id=1)
        self.queue = UploadQueue(self.engine, self.process)

    def process(self, row, progress):
        progress(35, "Graph")
        active = next(j for j in self.queue.list(self.user) if j["id"] == row["id"])
        self.assertEqual(active["percent"], 35)
        if row["payload"] == b"bad":
            raise ValueError("private message")
        return dict(status="indexed")

    def submit(self, name, data=b"sample"):
        file = UploadFile(BytesIO(data), filename=name)
        return self.queue.submit(self.user, [file])["results"][0]

    def test_receipt_isolation_recovery_and_cleanup(self):
        job = self.submit("a.pdf")
        self.assertEqual(job["status"], "queued")
        for field, value in [("industry_code", "TEST02"), ("user_id", 8)]:
            self.assertEqual(self.queue.list({**self.user, field:value}), [])
        with self.assertRaises(HTTPException) as error:
            self.submit("a.pdf")
        self.assertEqual(error.exception.status_code, 409)
        with self.engine.begin() as db:
            db.execute(update(self.jobs).values(lease="lost", updated=0))
        restarted = type(self.queue)(self.engine, self.process)
        self.assertTrue(restarted.run_one())
        self.assertFalse(restarted.run_one())
        self.assertEqual(restarted.list(self.user)[0]["status"], "indexed")
        with self.engine.connect() as db:
            self.assertIsNone(db.scalar(select(self.jobs.c.payload)))
        self.submit("a.pdf")

    def test_failed_file_does_not_block_next(self):
        self.submit("bad.pdf", b"bad")
        self.submit("good.pdf")
        self.queue.run_one()
        self.queue.run_one()
        results = self.queue.list(self.user)
        self.assertEqual({r["status"] for r in results}, {"error", "indexed"})
        self.assertNotIn("private message", str(results))
