"""Backfill missing Neon originals from a paused PostgreSQL workspace."""
import argparse
import os
import re
from pathlib import Path

from catalog import fingerprint
from document_storage import object_key, storage_client


def backfill_one(client, bucket, user, root, record, apply=False):
    name = record["filename"]
    if not name or name in (".", "..") or any(c in name for c in "/\\:"):
        return "invalid filename"
    params = dict(Bucket=bucket, Key=object_key(user, name))
    try:
        client.head_object(**params)
        return "present"
    except Exception as exc:
        code = getattr(exc, "response", {}).get("Error", {}).get("Code")
        if code not in ("404", "NoSuchKey"):
            raise

    path = root / name
    if root.is_symlink() or root.is_junction() or path.is_symlink() or not path.is_file():
        return "missing or unsafe source"
    limit = 25 * 1024 * 1024
    with path.open("rb") as source:
        content = source.read(limit + 1)
    if len(content) > limit or fingerprint(content) != record.get("digest"):
        return "size or checksum failure"
    if not apply:
        return "would upload"
    client.put_object(**params, Body=content, IfNoneMatch="*")
    return "uploaded"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    code = args.workspace
    if not re.fullmatch(r"[A-Z0-9][A-Z0-9_-]{0,63}", code):
        parser.error("Use the uppercase workspace code")
    import pg_index
    from database import SessionLocal
    from auth.models import Industry

    bucket = os.getenv("NEON_STORAGE_BUCKET")
    if not bucket or not pg_index.enabled():
        parser.error("Configure PostgreSQL and NEON_STORAGE_BUCKET")
    with SessionLocal() as db:
        industry = db.query(Industry).filter_by(industry_code=code).one_or_none()
        if industry is None:
            parser.error("Unknown workspace")
        user = dict(industry_id=industry.id, industry_code=code)
    root = Path(__file__).resolve().parents[1] / "data" / "raw_docs" / code
    client = storage_client()
    failed = 0
    records = pg_index.PostgresIndex(code).records()
    for record in records:
        try:
            result = backfill_one(client, bucket, user, root, record, args.apply)
        except Exception as exc:
            result = type(exc).__name__
        print(ascii(record.get("filename")), result)
        failed += result not in ("present", "would upload", "uploaded")
    print(len(records), "records,", failed, "failures")
    return int(bool(failed))


if __name__ == "__main__":
    raise SystemExit(main())
