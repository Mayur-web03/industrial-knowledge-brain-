"""Workspace document metadata derived from source files, without model calls."""
import hashlib
import re
from pathlib import Path

TYPES = (
    ("Incident", r"incident|near miss|accident"),
    ("Inspection", r"inspection|survey"),
    ("Maintenance", r"maintenance|work order|repair"),
    ("Procedure", r"procedure|sop|protocol"),
    ("Compliance", r"regulatory|guideline|audit|compliance"),
    ("Manual", r"manual|datasheet|specification"),
)


def category(name, text=""):
    for value in (Path(name).stem, text[:240]):
        label = re.sub(r"[_-]+", " ", value.lower())
        for kind, pattern in TYPES:
            if re.search(pattern, label):
                return kind
    return "General"


def fingerprint(content):
    return hashlib.sha256(content).hexdigest()


def describe(path, text=""):
    path = Path(path)
    with path.open("rb") as file:
        checksum = hashlib.file_digest(file, "sha256").hexdigest()
    return {"category": category(path.name, text), "size": path.stat().st_size,
            "digest": checksum}


def enrich(records, directory):
    root = Path(directory)
    valid = []
    for record in records:
        name = record["filename"]
        path = root / name
        if path.name != name or not path.is_file() or path.is_symlink():
            continue
        if not record.get("digest"):
            record.update(describe(path))
        valid.append(record)
    return valid
