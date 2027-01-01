"""Optional private mirror of original documents on Neon."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from functools import lru_cache
from urllib.parse import urlsplit

from fastapi import HTTPException


@lru_cache(maxsize=1)
def storage_client():
    import boto3
    from botocore.config import Config

    endpoint = os.environ["AWS_ENDPOINT_URL_S3"]
    url = urlsplit(endpoint)
    if url.scheme != "https" or not (url.hostname or "").endswith(".neon.tech"):
        raise ValueError("Expected a Neon HTTPS storage endpoint")
    return boto3.client(
        "s3", endpoint_url=endpoint, region_name=os.environ["AWS_REGION"],
        aws_access_key_id=os.environ["AWS_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["AWS_SECRET_ACCESS_KEY"],
        config=Config(s3={"addressing_style": "path"}, signature_version="s3v4",
                      connect_timeout=5, read_timeout=30, retries={"max_attempts": 2}),
    )


def object_key(user, filename):
    return f"industries/{user['industry_id']}/{user['industry_code']}/{filename}"


def restore_missing(user, filename, path):
    """Recover one validated filename without overwriting a concurrent upload."""
    bucket = os.getenv("NEON_STORAGE_BUCKET")
    if not bucket or os.path.lexists(path):
        return
    try:
        result = storage_client().get_object(Bucket=bucket, Key=object_key(user, filename))
    except Exception as exc:
        if getattr(exc, "response", {}).get("Error", {}).get("Code") == "NoSuchKey":
            return
        raise HTTPException(503, "Document storage unavailable. Retry later.") from None
    body = result["Body"]
    try:
        size = result["ContentLength"]
        if size > 25 * 1024 * 1024:
            raise HTTPException(413, "File is larger than 25 MiB")
        content = body.read(size + 1)
        if len(content) != size:
            raise IOError("Incomplete download")
        with TemporaryDirectory(dir=os.path.dirname(path)) as temp:
            temp_path = Path(temp) / "download"
            temp_path.write_bytes(content)
            try:
                # Windows rename refuses an existing destination. POSIX rename replaces it.
                if os.name == "nt":
                    os.rename(temp_path, path)
                else:
                    os.link(temp_path, path)
            except FileExistsError:
                pass
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, "Document recovery failed. Retry later.") from None
    finally:
        body.close()


def mirror_document(user, filename, *, content=None):
    bucket = os.getenv("NEON_STORAGE_BUCKET")
    if not bucket:
        return
    key = object_key(user, filename)
    try:
        client = storage_client()
        if content is None:
            client.delete_object(Bucket=bucket, Key=key)
        else:
            client.put_object(Bucket=bucket, Key=key, Body=content)
    except Exception:
        raise HTTPException(503, "Document storage unavailable. Retry later.") from None
