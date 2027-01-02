from __future__ import annotations
import io
from contextlib import asynccontextmanager
from upload_jobs import UploadQueue
import logging
from time import monotonic
from threading import Lock
import json
import os
import sys
import base64
from datetime import datetime, timezone
from typing import List, Literal

from fastapi import FastAPI, UploadFile, File, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse, JSONResponse
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from pydantic import BaseModel, Field
from auth.limits import limit
from auth.browser import BrowserSecurity, FRONTEND_ORIGIN


from database import Base, engine
import pg_index
upload_log = logging.getLogger("uvicorn.error")
from document_storage import mirror_document, restore_missing
from operations import operations_router
from catalog import describe, enrich, fingerprint
from auth.auth_routes import router as auth_router
from auth.auth_utils import get_current_user

sys.path.append(os.path.dirname(__file__))
from knowledge_graph.graph_queries import get_flagged_equipment, get_cascading_risk
from knowledge_graph.flag_cache import cached_flags

Base.metadata.create_all(bind=engine)
pg_index.initialize()

@asynccontextmanager
async def lifespan(application):
    uploads.start()
    try:
        yield
    finally:
        uploads.close()


app = FastAPI(title="Industrial Nexus API", lifespan=lifespan)


@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    # FastAPI validation details can contain the original password or reset link.
    if request.url.path.startswith("/auth/"):
        return JSONResponse({"detail": "Check the account details and try again."}, status_code=422)
    return await request_validation_exception_handler(request, exc)


app.add_middleware(BrowserSecurity)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_ORIGIN],
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "PUT", "PATCH"],
    allow_headers=["Content-Type", "X-Nexus-Request"],
    expose_headers=["Retry-After"],
)
app.include_router(auth_router)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# --- Per-industry pipeline/vector-store cache ---
_pipeline_cache: dict[str, RAGPipeline] = {}
_vector_store_cache: dict[str, VectorStoreManager] = {}


def get_pipeline_for_industry(industry_code: str) -> RAGPipeline:
    from chatbot.rag_pipeline import RAGPipeline
    if pg_index.enabled():
        return RAGPipeline(industry_code)
    if industry_code not in _pipeline_cache:
        _pipeline_cache[industry_code] = RAGPipeline(industry_code)
    return _pipeline_cache[industry_code]


def get_vector_store_for_industry(industry_code: str) -> VectorStoreManager:
    from vector_store.embedder import VectorStoreManager
    if industry_code not in _vector_store_cache:
        _vector_store_cache[industry_code] = VectorStoreManager(industry_code)
    return _vector_store_cache[industry_code]


def get_raw_docs_dir(industry_code: str) -> str:
    path = os.path.join(BASE_DIR, "..", "data", "raw_docs", industry_code)
    os.makedirs(path, exist_ok=True)
    return path


def get_processed_dir(industry_code: str) -> str:
    path = os.path.join(BASE_DIR, "..", "data", "processed", industry_code)
    os.makedirs(path, exist_ok=True)
    return path


def get_metadata_path(industry_code: str) -> str:
    return os.path.join(get_processed_dir(industry_code), "documents_metadata.json")


class QueryRequest(BaseModel):
    query: str = Field(min_length=1, max_length=4000)
    n_results: int = Field(default=5, ge=1, le=10)
    graph_depth: int = Field(default=1, ge=0, le=3)


class QueryResponse(BaseModel):
    query: str
    answer: str
    sources: list[str]
    graph_entities: list[str]
    raw_context: str | None = None
    confidence: int = 0
    confidence_reason: str = ""
    compliance_gaps: list[dict] = []


# ---------- Document metadata helpers ----------

def _bootstrap_metadata_from_raw_docs(industry_code: str, records: list[dict]) -> list[dict]:
    raw_docs_dir = get_raw_docs_dir(industry_code)
    known_filenames = {r["filename"] for r in records}

    changed = False
    for fname in sorted(os.listdir(raw_docs_dir)):
        if fname.startswith(".") or not fname.lower().endswith((".pdf", ".txt", ".docx")):
            continue
        if fname not in known_filenames:
            file_path = os.path.join(raw_docs_dir, fname)
            mtime = os.path.getmtime(file_path)
            records.append({
                "filename": fname,
                "upload_date": datetime.fromtimestamp(mtime, tz=timezone.utc).isoformat(),
                "status": "unverified",
            })
            changed = True

    if changed:
        records.sort(key=lambda r: r["upload_date"], reverse=True)
        _save_metadata(industry_code, records)

    return records


def _load_metadata(industry_code: str) -> list[dict]:
    if pg_index.enabled():
        return pg_index.PostgresIndex(industry_code).records()
    metadata_path = get_metadata_path(industry_code)
    if not os.path.exists(metadata_path):
        records = []
    else:
        try:
            with open(metadata_path, "r") as f:
                records = json.load(f)
        except (json.JSONDecodeError, FileNotFoundError):
            records = []

    records = _bootstrap_metadata_from_raw_docs(industry_code, records)
    missing = any(not r.get("digest") for r in records)
    valid = enrich(records, get_raw_docs_dir(industry_code))
    if missing or len(valid) != len(records):
        _save_metadata(industry_code, valid)
    return valid


def _save_metadata(industry_code: str, records: list[dict]):
    from tempfile import NamedTemporaryFile
    path = get_metadata_path(industry_code)
    with NamedTemporaryFile("w", dir=os.path.dirname(path), delete=False) as f:
        json.dump(records, f, indent=2)
    os.replace(f.name, path)


def _register_document(industry_code: str, filename: str, status: str = "indexed", text: str = ""):
    records = _load_metadata(industry_code)
    records = [r for r in records if r["filename"] != filename]
    records.insert(0, {
        **describe(os.path.join(get_raw_docs_dir(industry_code), filename), text),
        "filename": filename,
        "upload_date": datetime.now(timezone.utc).isoformat(),
        "status": status,
    })
    _save_metadata(industry_code, records)


def _remove_document_metadata(industry_code: str, filename: str):
    records = _load_metadata(industry_code)
    records = [r for r in records if r["filename"] != filename]
    _save_metadata(industry_code, records)


def extract_text(filename: str, content: bytes, progress=lambda *args: None) -> str:
    from pdf_text import extract_pdf
    from docx import Document as DocxDocument
    ext = filename.lower().rsplit(".", 1)[-1]

    if ext == "txt":
        return content.decode("utf-8", errors="ignore")

    if ext == "pdf":
        return extract_pdf(content, lambda n, total: progress(
            2 + 26 * n // total, f"Reading page {n} of {total}"))

    if ext == "docx":
        doc = DocxDocument(io.BytesIO(content))
        return "\n\n".join(p.text for p in doc.paragraphs)

    raise ValueError(f"Unsupported file type: .{ext}")


# ---------- Knowledge-graph build helper ----------

def _extend_knowledge_graph(industry_code: str, documents: dict):
    from knowledge_graph.graph_builder import KnowledgeGraphBuilder
    processed_dir = get_processed_dir(industry_code)
    graph_path = os.path.join(processed_dir, "knowledge_graph.json")
    entities_path = os.path.join(processed_dir, "all_entities.json")

    kg = KnowledgeGraphBuilder()
    if os.path.exists(graph_path):
        try:
            kg.load_graph(graph_path)
        except Exception as e:
            raise RuntimeError("Existing graph cannot be loaded") from e

    all_entities = {}
    if os.path.exists(entities_path):
        try:
            with open(entities_path, "r") as f:
                all_entities = json.load(f)
        except (json.JSONDecodeError, FileNotFoundError):
            all_entities = {}

    for doc_name, text in documents.items():
        try:
            from ingestion.entity_extractor import extract_entities
            entities = extract_entities(text)
        except Exception as e:
            kg.remove_document(doc_name)
            all_entities.pop(doc_name, None)
            print(f"Entity extraction failed for {doc_name}: {e}")
            continue
        all_entities[doc_name] = entities
        kg.add_document_entities(doc_name, entities)

    kg.save_graph(graph_path)
    with open(entities_path, "w") as f:
        json.dump(all_entities, f, indent=2)
    _pipeline_cache.pop(industry_code, None)
    return set(documents) - set(all_entities)


def _remove_document_from_knowledge_graph(industry_code: str, filename: str):
    from knowledge_graph.graph_builder import KnowledgeGraphBuilder
    processed_dir = get_processed_dir(industry_code)
    graph_path = os.path.join(processed_dir, "knowledge_graph.json")
    entities_path = os.path.join(processed_dir, "all_entities.json")

    if os.path.exists(entities_path):
        try:
            with open(entities_path, "r") as f:
                all_entities = json.load(f)
            all_entities.pop(filename, None)
            with open(entities_path, "w") as f:
                json.dump(all_entities, f, indent=2)
        except (json.JSONDecodeError, FileNotFoundError):
            pass

    if os.path.exists(graph_path):
        kg = KnowledgeGraphBuilder()
        try:
            kg.load_graph(graph_path)
            if hasattr(kg, "remove_document"):
                kg.remove_document(filename)
                kg.save_graph(graph_path)
        except Exception as e:
            raise RuntimeError("Graph cleanup failed") from e


# ---------- Helper: Gmail Service Connection ----------

def get_gmail_service():
    from googleapiclient.discovery import build
    from google.oauth2.credentials import Credentials
    token_path = os.path.join(BASE_DIR, "token.json")
    if not os.path.exists(token_path):
        raise HTTPException(
            status_code=400,
            detail="Gmail token.json file is missing on server."
        )
    creds = Credentials.from_authorized_user_file(
        token_path,
        ["https://www.googleapis.com/auth/gmail.readonly"]
    )
    return build("gmail", "v1", credentials=creds)


# ---------- Public Endpoints ----------

@app.get("/")
def health_check():
    return {"status": "ok", "message": "Industrial Nexus API is running",
            "release": os.getenv("RENDER_GIT_COMMIT", "")[:7]}


# ---------- Document Upload Endpoint ----------

def validate_filename(name):
    if (not name or name.startswith(".") or any(c in name for c in "/\\:\x00")
            or not name.lower().endswith((".pdf", ".txt", ".docx"))):
        raise HTTPException(400, "Use a plain PDF, TXT or DOCX filename")


def _extract_graph_entities(name, content):
    from knowledge_graph.graph_builder import KnowledgeGraphBuilder
    try:
        from ingestion.entity_extractor import extract_entities
        entities = extract_entities(content)
        KnowledgeGraphBuilder().add_document_entities(name, entities)
        return entities
    except Exception:
        return None


def _index_postgres(code, name, content, upload_date=None, progress=lambda *args: None):
    started = monotonic()
    progress(35, "Extracting graph entities")
    entities = _extract_graph_entities(name, content)
    upload_log.info("Indexing: graph extraction finished in %.2fs", monotonic() - started)
    status = "partial" if entities is None else "indexed"
    path = os.path.join(get_raw_docs_dir(code), name)
    info = dict(describe(path, content), filename=name, status=status,
                upload_date=upload_date or datetime.now(timezone.utc).isoformat())
    try:
        pg_index.PostgresIndex(code).replace(info, content, entities or {}, progress)
    except Exception as exc:
        upload_log.error("Indexing failed after %.2fs (%s)", monotonic() - started, type(exc).__name__)
        raise HTTPException(503, "File saved but indexing failed. Retry the upload.") from None
    upload_log.info("Indexing complete in %.2fs", monotonic() - started)
    return {"filename": name, "status": status}


_upload_lock = Lock()


def _log_upload_memory(stage):
    if sys.platform.startswith("linux"):
        import resource
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
        upload_log.info("Upload %s: process peak RSS %.1f MiB", stage, peak)


def _validate_upload(files, user):
    limit("upload_documents", user["user_id"], 6)
    if len(files) > 10 or sum(f.size or 0 for f in files) > 25 * 1024 * 1024:
        raise HTTPException(413, "Upload at most 10 files and 25 MiB per request")
    for item in files:
        validate_filename(item.filename)


def _index_job(row, progress):
    user = dict(industry_code=row["workspace"], industry_id=row["industry"], user_id=row["owner"])
    file = UploadFile(io.BytesIO(row["payload"]), filename=row["filename"])
    with _upload_lock:
        return _process_upload([file], user, progress)["results"][0]


uploads = UploadQueue(engine, _index_job)


@app.post("/uploads", status_code=202)
def enqueue_upload(files: List[UploadFile] = File(...), user: dict = Depends(get_current_user)):
    _validate_upload(files, user)
    return uploads.submit(user, files)


@app.get("/uploads")
def upload_status(user: dict = Depends(get_current_user)):
    return {"results": uploads.list(user)}


@app.post("/upload")
def upload_documents(files: List[UploadFile] = File(...), user: dict = Depends(get_current_user)):
    _validate_upload(files, user)
    for file in files:
        uploads.check_idle(user["industry_code"], file.filename)
    if not _upload_lock.acquire(blocking=False):
        raise HTTPException(429, "Another upload is processing. Please retry shortly.")
    try:
        _log_upload_memory("started")
        return _process_upload(files, user)
    finally:
        _upload_lock.release()
        _log_upload_memory("finished")


def _process_upload(files, user, progress=lambda *args: None):
    industry_code = user["industry_code"]
    raw_docs_dir = get_raw_docs_dir(industry_code)

    results = []
    records = _load_metadata(industry_code)
    known = {r["digest"]: r["filename"] for r in records if r["status"] == "indexed"}
    documents = {}
    pending = {}

    processed = set()
    for file in files:
        _log_upload_memory("before parsing")
        content = file.file.read()
        digest = fingerprint(content)
        if digest in known:
            results.append({"filename": file.filename, "status": "duplicate",
                            "message": f"Same content as {known[digest]}"})
            continue
        if file.filename in processed:
            results.append({"filename": file.filename, "status": "error",
                            "message": "Repeated filename in this batch"})
            continue
        try:
            text = extract_text(file.filename, content, progress)
            if not text.strip():
                results.append({
                    "filename": file.filename,
                    "status": "error",
                    "message": "No extractable text found",
                })
                continue

        except Exception:
            results.append({"filename": file.filename, "status": "error",
                            "message": "Unable to read this file"})
            continue

        name = file.filename
        processed.add(name)
        if pg_index.enabled():
            progress(30, "Saving original")
            _log_upload_memory("after parsing")
            upload_log.info("Upload: text extracted, saving original (%d bytes)", len(content))
            mirror_document(user, name, content=content)
            with open(os.path.join(raw_docs_dir, name), "wb") as f:
                f.write(content)
            del content
            _log_upload_memory("before indexing")
            upload_log.info("Upload: original saved, starting indexing")
            try:
                results.append(_index_postgres(industry_code, name, text, progress=progress))
            except HTTPException as exc:
                results.append({"filename": name, "status": "error", "message": exc.detail})
                continue
            finally:
                del text
        else:
            pending[name] = content
            documents[name] = text
        known[digest] = name

    if documents:
        for name, content in pending.items():
            mirror_document(user, name, content=content)
        progress(40, "Indexing text")
        get_vector_store_for_industry(industry_code).add_documents(documents)
        progress(95, "Updating knowledge graph")
        for name, content in pending.items():
            with open(os.path.join(raw_docs_dir, name), "wb") as f:
                f.write(content)
        failed = _extend_knowledge_graph(industry_code, documents)
        for name, text in documents.items():
            status = "partial" if name in failed else "indexed"
            _register_document(industry_code, name, status=status, text=text)
            results.append({"filename": name, "status": status})

    return {"results": results}


app.include_router(operations_router(get_pipeline_for_industry, _load_metadata))


# ---------- Protected Endpoints ----------

class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class StreamRequest(QueryRequest):
    history: list[ChatTurn] = Field(default_factory=list, max_length=8)


@app.post("/ask/stream")
def stream_question(request: StreamRequest, user: dict = Depends(get_current_user)):
    limit("ask_question", user["user_id"], 20)

    def events():
        try:
            pipeline = get_pipeline_for_industry(user["industry_code"])
            history = [turn.model_dump() for turn in request.history]
            for event in pipeline.stream(request.query, history, request.n_results, request.graph_depth):
                yield json.dumps(event) + "\n"
        except Exception as exc:
            import traceback
            frames = traceback.extract_tb(exc.__traceback__)
            location = " > ".join(f"{os.path.basename(f.filename)}:{f.lineno}" for f in frames[-5:])
            upload_log.error("Copilot stream failed: %s at %s", type(exc).__name__, location)
            yield '{"type":"error","message":"Copilot could not complete this request. Check the server logs for the Copilot stream error."}\n'

    return StreamingResponse(events(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@app.post("/ask", response_model=QueryResponse)
def ask_question(request: QueryRequest, user: dict = Depends(get_current_user)):
    limit("ask_question", user["user_id"], 20)
    pipeline = get_pipeline_for_industry(user["industry_code"])
    result = pipeline.ask(
        query=request.query,
        n_results=request.n_results,
        graph_depth=request.graph_depth
    )
    return {
        "query": result["query"],
        "answer": result["answer"],
        "sources": result["sources"],
        "graph_entities": result["graph_entities"],
        "raw_context": result["raw_context"],
        "confidence": result["confidence"],
        "confidence_reason": str(result.get("confidence_reason") or ""),
        "compliance_gaps": result["compliance_gaps"],
    }


@app.get("/flags")
def get_flags(user: dict = Depends(get_current_user)):
    if pg_index.enabled():
        return {"flags": get_flagged_equipment(user["industry_code"])}
    return {"flags": cached_flags(user["industry_code"], get_flagged_equipment)}


@app.get("/graph")
def get_graph(user: dict = Depends(get_current_user)):
    if pg_index.enabled():
        return pg_index.PostgresIndex(user["industry_code"]).graph()
    graph_path = os.path.join(BASE_DIR, "..", "data", "processed", user["industry_code"], "knowledge_graph.json")
    if not os.path.exists(graph_path):
        return {"nodes": [], "edges": []}
    with open(graph_path, "r") as f:
        data = json.load(f)
    if "edges" not in data and "links" in data:
        data["edges"] = data["links"]
    return data


@app.get("/cascade/{node_id}")
def cascade_risk(node_id: str, depth: int = 2, user: dict = Depends(get_current_user)):
    return get_cascading_risk(node_id, user["industry_code"], max_depth=depth)


@app.get("/documents")
def list_documents(user: dict = Depends(get_current_user)):
    return {
        "documents": [{k: v for k, v in row.items() if k != "digest"}
                      for row in _load_metadata(user["industry_code"])]
    }


@app.get("/files/{filename}")
def get_file(filename: str, user: dict = Depends(get_current_user)):
    validate_filename(filename)
    raw_docs_dir = get_raw_docs_dir(user["industry_code"])
    file_path = os.path.join(raw_docs_dir, filename)
    restore_missing(user, filename, file_path)
    if not os.path.isfile(file_path) or os.path.islink(file_path):
        raise HTTPException(404, "File not found")
    return FileResponse(file_path, filename=filename, headers={"X-Content-Type-Options": "nosniff"})


@app.post("/documents/{filename}/reindex")
def reindex_document(filename: str, user: dict = Depends(get_current_user)):
    limit("upload_documents", user["user_id"], 6)
    uploads.check_idle(user["industry_code"], filename)
    validate_filename(filename)
    code = user["industry_code"]
    path = os.path.join(get_raw_docs_dir(code), filename)
    restore_missing(user, filename, path)
    if not os.path.isfile(path) or os.path.islink(path):
        raise HTTPException(404, "File not found")
    if os.path.getsize(path) > 25 * 1024 * 1024:
        raise HTTPException(413, "File is larger than 25 MiB")
    with open(path, "rb") as source:
        try:
            text = extract_text(filename, source.read())
        except Exception as exc:
            raise HTTPException(422, "Unable to read this file") from exc
    if not text.strip():
        raise HTTPException(422, "No extractable text")
    if pg_index.enabled():
        date = next((r["upload_date"] for r in _load_metadata(code)
                     if r["filename"] == filename and r["digest"] == describe(path)["digest"]), None)
        return _index_postgres(code, filename, text, date)
    docs = {filename: text}
    get_vector_store_for_industry(code).add_documents(docs)
    failed = _extend_knowledge_graph(code, docs)
    records = _load_metadata(code)
    status = "partial" if filename in failed else "indexed"
    for record in records:
        if record["filename"] == filename:
            record.update(describe(path, text), status=status)
    _save_metadata(code, records)
    return {"filename": filename, "status": status}


@app.delete("/documents/{filename}")
def delete_document(filename: str, user: dict = Depends(get_current_user)):
    uploads.check_idle(user["industry_code"], filename)
    validate_filename(filename)
    industry_code = user["industry_code"]
    safe_filename = os.path.basename(filename)

    raw_docs_dir = get_raw_docs_dir(industry_code)
    file_path = os.path.join(raw_docs_dir, safe_filename)

    restore_missing(user, safe_filename, file_path)
    if not os.path.isfile(file_path) or os.path.islink(file_path):
        raise HTTPException(404, "File not found")

    try:
        if pg_index.enabled():
            pg_index.PostgresIndex(industry_code).delete_document(safe_filename)
        else:
            get_vector_store_for_industry(industry_code).delete_document(safe_filename)
            _remove_document_from_knowledge_graph(industry_code, safe_filename)
        mirror_document(user, safe_filename)
        os.remove(file_path)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(500, "Could not finish removal. Retry or reindex this file.") from exc
    if not pg_index.enabled():
        _remove_document_metadata(industry_code, safe_filename)
    _pipeline_cache.pop(industry_code, None)

    return {"status": "deleted", "filename": safe_filename}


@app.post("/graph/rebuild")
def rebuild_graph(user: dict = Depends(get_current_user)):
    limit("rebuild_graph", user["user_id"], 2)
    industry_code = user["industry_code"]
    if pg_index.enabled():
        records = _load_metadata(industry_code)
        updates = []
        for record in records:
            name = record["filename"]
            validate_filename(name)
            path = os.path.join(get_raw_docs_dir(industry_code), name)
            restore_missing(user, name, path)
            if not os.path.isfile(path) or os.path.islink(path):
                raise HTTPException(409, "Missing source file. Restore it before rebuilding.")
            with open(path, "rb") as source:
                content = source.read(25 * 1024 * 1024 + 1)
            if fingerprint(content) != record["digest"]:
                raise HTTPException(409, "Source changed. Reindex the file first.")
            entities = _extract_graph_entities(name, extract_text(name, content))
            if entities is None:
                raise HTTPException(503, "Extraction failed. Existing graph retained.")
            updates.append((record, entities))
        if updates:
            pg_index.PostgresIndex(industry_code).update_graph(updates)
        return {"status": "rebuilt" if records else "no_documents", "count": len(records)}
    raw_docs_dir = get_raw_docs_dir(industry_code)

    documents = {}
    for fname in sorted(os.listdir(raw_docs_dir)):
        if fname.startswith(".") or not fname.lower().endswith((".pdf", ".txt", ".docx")):
            continue
        file_path = os.path.join(raw_docs_dir, fname)
        with open(file_path, "rb") as f:
            content = f.read()
        try:
            documents[fname] = extract_text(fname, content)
        except Exception as e:
            print(f"Skipping {fname}: {e}")

    if not documents:
        return {"status": "no_documents", "count": 0}

    processed_dir = get_processed_dir(industry_code)
    graph_path = os.path.join(processed_dir, "knowledge_graph.json")
    entities_path = os.path.join(processed_dir, "all_entities.json")
    if os.path.exists(graph_path):
        os.remove(graph_path)
    if os.path.exists(entities_path):
        os.remove(entities_path)

    failed = _extend_knowledge_graph(industry_code, documents)
    records = _load_metadata(industry_code)
    for record in records:
        if record["status"] == "partial" and record["filename"] in documents and record["filename"] not in failed:
            record["status"] = "indexed"
    _save_metadata(industry_code, records)
    return {"status": "rebuilt", "count": len(documents)}


# ---------- GMAIL SYNC ENDPOINT ----------

# Keep mailbox ingestion unregistered pending per-workspace OAuth.
async def gmail_sync(user: dict = Depends(get_current_user)):
    industry_code = user["industry_code"]
    raw_docs_dir = get_raw_docs_dir(industry_code)
    vector_store = get_vector_store_for_industry(industry_code)

    try:
        service = get_gmail_service()

        query = "has:attachment filename:pdf"
        results = service.users().messages().list(userId="me", q=query, maxResults=10).execute()
        messages = results.get("messages", [])

        if not messages:
            return {
                "success": True,
                "message": "No new emails with PDF attachments found.",
                "synced_files": []
            }

        synced_documents = {}
        synced_filenames = []

        for msg_ref in messages:
            msg_id = msg_ref["id"]
            message = service.users().messages().get(userId="me", id=msg_id).execute()
            payload = message.get("payload", {})
            parts = payload.get("parts", [])

            for part in parts:
                filename = part.get("filename")
                body = part.get("body", {})
                attachment_id = body.get("attachmentId")

                if filename and filename.lower().endswith(".pdf") and attachment_id:
                    attachment = service.users().messages().attachments().get(
                        userId="me", messageId=msg_id, id=attachment_id
                    ).execute()

                    file_bytes = base64.urlsafe_b64decode(attachment["data"].encode("UTF-8"))
                    safe_filename = os.path.basename(filename)

                    dest_path = os.path.join(raw_docs_dir, safe_filename)
                    with open(dest_path, "wb") as f:
                        f.write(file_bytes)

                    try:
                        text = extract_text(safe_filename, file_bytes)
                        if text.strip():
                            synced_documents[safe_filename] = text
                            synced_filenames.append(safe_filename)
                            _register_document(industry_code, safe_filename, status="indexed")
                    except Exception as ext_err:
                        print(f"Could not extract text from {safe_filename}: {ext_err}")

        if synced_documents:
            vector_store.add_documents(synced_documents)
            _extend_knowledge_graph(industry_code, synced_documents)

        return {
            "success": True,
            "message": f"Successfully synced {len(synced_filenames)} PDF(s) from Gmail.",
            "synced_files": synced_filenames
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Gmail sync failed: {str(e)}")
