import os
from io import BytesIO
from tempfile import TemporaryDirectory
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException


class MirrorTests(unittest.TestCase):
    def setUp(self):
        backend = str(Path(__file__).resolve().parents[1] / "backend")
        self.enterContext(patch.object(sys, "path", [backend, *sys.path]))
        import document_storage
        self.mirror = document_storage.mirror_document
        self.restore = document_storage.restore_missing
        self.client = self.enterContext(patch.object(document_storage, "storage_client")).return_value
        self.enterContext(patch.dict(os.environ, NEON_STORAGE_BUCKET="nexus-documents"))
        self.user = dict(industry_id=72, industry_code="PLANT")

    def test_private_mirror(self):
        self.mirror(self.user, "manual.pdf", content=b"sample")
        self.mirror(self.user, "manual.pdf")
        params = dict(Bucket="nexus-documents", Key="industries/72/PLANT/manual.pdf")
        self.client.put_object.assert_called_once_with(**params, Body=b"sample")
        self.client.delete_object.assert_called_once_with(**params)

    def test_storage_failure(self):
        self.client.put_object.side_effect = RuntimeError("private details")
        with self.assertRaises(HTTPException) as error:
            self.mirror(self.user, "log.txt", content=b"test")
        self.assertEqual(error.exception.status_code, 503)
        self.assertNotIn("private details", error.exception.detail)

    def test_restore_missing_only(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "log.txt"
            self.client.get_object.return_value = dict(Body=BytesIO(b"log"), ContentLength=3)
            self.restore(self.user, path.name, path)
            self.assertEqual(path.read_bytes(), b"log")
            self.restore(self.user, path.name, path)
            self.client.get_object.assert_called_once_with(
                Bucket="nexus-documents", Key="industries/72/PLANT/log.txt")

    def test_incomplete_download(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "log.txt"
            self.client.get_object.return_value = dict(Body=BytesIO(b"x"), ContentLength=3)
            with self.assertRaises(HTTPException):
                self.restore(self.user, path.name, path)
            self.assertFalse(path.exists())
