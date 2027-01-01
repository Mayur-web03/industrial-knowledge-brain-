"""Durable per-file queue. Only the worker reads a staged binary payload."""
import logging
import threading
import time
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import (Column, Float, Integer, LargeBinary, MetaData, String,
                        Table, UniqueConstraint, delete, func, insert, select, update)
from sqlalchemy.exc import IntegrityError

metadata = MetaData()
jobs = Table("nexus_upload_jobs", metadata,
    Column("id", String, primary_key=True),
    Column("workspace", String, nullable=False, index=True),
    Column("industry", Integer, nullable=False),
    Column("owner", Integer, nullable=False),
    Column("filename", String, nullable=False),
    Column("active", Integer),
    Column("payload", LargeBinary),
    Column("created", Float, nullable=False),
    Column("updated", Float, nullable=False),
    Column("lease", String),
    Column("status", String, nullable=False),
    Column("message", String, nullable=False),
    Column("percent", Integer, nullable=False),
    UniqueConstraint("workspace", "filename", "active"))
c = jobs.c
log = logging.getLogger("uvicorn.error")


class UploadQueue:
    def __init__(self, engine, process):
        self.engine = engine
        self.process = process
        self.wake = threading.Event()
        self.stop = threading.Event()
        metadata.create_all(engine)

    def submit(self, user, files):
        now = time.time()
        results = []
        try:
            with self.engine.begin() as db:
                db.execute(delete(jobs).where(c.active.is_(None), c.updated < now - 86400))
                count = db.scalar(select(func.count()).select_from(jobs).where(
                    c.workspace == user["industry_code"], c.active == 1))
                if count + len(files) > 30:
                    raise HTTPException(429, "Workspace queue full. Wait for current uploads to finish.")
                for file in files:
                    row = dict(id=uuid4().hex, filename=file.filename, status="queued",
                               message="Queued", percent=0)
                    db.execute(insert(jobs).values(**row, workspace=user["industry_code"],
                        industry=user["industry_id"], owner=user["user_id"], active=1,
                        payload=file.file.read(), created=time.time(), updated=now))
                    results.append(row)
        except IntegrityError:
            raise HTTPException(409, "A file with this name is already processing. Check Documents.") from None
        self.wake.set()
        return {"results": results}

    def check_idle(self, code, name):
        with self.engine.connect() as db:
            if db.scalar(select(c.id).where(c.workspace == code, c.filename == name, c.active == 1)):
                raise HTTPException(409, "This file is still being indexed.")

    def list(self, user):
        with self.engine.connect() as db:
            query = select(c.id, c.filename, c.status, c.message, c.percent).where(
                c.workspace == user["industry_code"], c.owner == user["user_id"],
                (c.active == 1) | (c.updated > time.time() - 3600)
            ).order_by(c.created.desc())
            return [dict(row) for row in db.execute(query).mappings()]

    def run_one(self):
        now = time.time()
        lease = uuid4().hex
        ready = (c.active == 1) & ((c.lease.is_(None)) | (c.updated < now - 300))
        with self.engine.begin() as db:
            job_id = db.scalar(select(c.id).where(ready).order_by(c.created).limit(1))
            if not job_id:
                return False
            claim = update(jobs).where(c.id == job_id, ready).values(
                lease=lease, updated=now, status="running", message="Reading file", percent=1)
            if not db.execute(claim).rowcount:
                return False
            row = db.execute(select(jobs).where(c.id == job_id)).mappings().one()

        def save(**values):
            with self.engine.begin() as db:
                result = db.execute(update(jobs).where(c.id == job_id, c.lease == lease)
                                    .values(updated=time.time(), **values))
                if not result.rowcount:
                    raise RuntimeError("Job lease expired")

        last = 0
        def progress(percent, message):
            nonlocal last
            if time.monotonic() - last >= 2 or percent in (30, 35, 95):
                save(percent=percent, message=message)
                last = time.monotonic()

        try:
            result = self.process(row, progress)
        except Exception as exc:
            log.error("Upload job %s failed (%s)", job_id, type(exc).__name__)
            result = dict(status="error", message=exc.detail if isinstance(exc, HTTPException)
                          else "Indexing failed. Retry this file.")
        save(status=result["status"], message=result.get("message", ""), percent=100,
             payload=None, active=None, lease=None)
        return True

    def run(self):
        while not self.stop.is_set():
            self.wake.clear()
            try:
                if self.run_one():
                    continue
                # Avoid waking a serverless database when the queue is empty.
                with self.engine.connect() as db:
                    active = db.scalar(select(c.id).where(c.active == 1).limit(1))
                if not active and not self.stop.is_set():
                    self.wake.wait()
                    continue
            except Exception as exc:
                log.error("Upload worker unavailable (%s)", type(exc).__name__)
            self.wake.wait(60)

    def start(self):
        self.stop.clear()
        self.thread = threading.Thread(target=self.run, daemon=True, name="upload-indexer")
        self.thread.start()

    def close(self):
        self.stop.set()
        self.wake.set()
        self.thread.join(timeout=3)
