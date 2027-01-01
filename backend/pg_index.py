"""Postgres document catalog, graph evidence and exact cosine retrieval."""
import json
from threading import Lock
from functools import lru_cache

from sqlalchemy import text

import database


def enabled():
    return database.engine.dialect.name == "postgresql"


def initialize():
    if not enabled():
        return
    with database.engine.begin() as db:
        db.exec_driver_sql("CREATE EXTENSION IF NOT EXISTS vector")
        db.exec_driver_sql("""
            CREATE TABLE IF NOT EXISTS nexus_documents (
                workspace text REFERENCES industries(industry_code),
                filename text, info jsonb NOT NULL, entities jsonb NOT NULL,
                PRIMARY KEY (workspace, filename)
            )""")
        db.exec_driver_sql("""
            CREATE TABLE IF NOT EXISTS nexus_chunks (
                workspace text, filename text, ordinal integer, page integer,
                body text NOT NULL, embedding vector(384) NOT NULL,
                PRIMARY KEY (workspace, filename, ordinal),
                FOREIGN KEY (workspace, filename)
                    REFERENCES nexus_documents(workspace, filename) ON DELETE CASCADE
            )""")


@lru_cache(maxsize=1)
def model():
    from chromadb.utils.embedding_functions import ONNXMiniLM_L6_V2
    return ONNXMiniLM_L6_V2()


_inference = Lock()


def encode(strings):
    # Serialize lazy model download and inference on memory-constrained workers.
    if not _inference.acquire(timeout=30):
        raise TimeoutError("Embedding worker busy")
    try:
        return [json.dumps(v.tolist(), allow_nan=False) for v in model()(strings)]
    finally:
        _inference.release()


def chunks(filename, content):
    for page, body in enumerate(content.split("\f"), 1):
        for paragraph in body.split("\n\n"):
            words = paragraph.split()
            for start in range(0, len(words), 160):
                yield (page if filename.lower().endswith(".pdf") else None,
                       " ".join(words[start:start + 160]))


class PostgresIndex:
    def __init__(self, code):
        self.code = code

    def records(self):
        with database.engine.connect() as db:
            return list(db.scalars(text("""
                SELECT info FROM nexus_documents WHERE workspace=:code
                ORDER BY info->>'upload_date' DESC, filename
            """), {"code": self.code}))

    def graph(self):
        # The builder derives all edges from each document's persisted entities.
        import networkx as nx
        from knowledge_graph.graph_builder import KnowledgeGraphBuilder
        builder = KnowledgeGraphBuilder()
        with database.engine.connect() as db:
            for name, entities in db.execute(text("""
                SELECT filename, entities FROM nexus_documents
                WHERE workspace=:code AND info->>'status'='indexed' ORDER BY filename
            """), {"code": self.code}):
                builder.add_document_entities(name, entities)
        return nx.node_link_data(builder.graph, edges="edges")

    def replace(self, info, content, entities):
        name = info["filename"]
        parts = list(chunks(name, content))
        if not parts:
            raise ValueError("No indexable content")
        rows = []
        for start in range(0, len(parts), 4):
            batch = parts[start:start + 4]
            vectors = encode([body for _, body in batch])
            for (page, body), vector in zip(batch, vectors, strict=True):
                rows.append(dict(code=self.code, name=name, ordinal=len(rows),
                                 page=page, body=body, vector=vector))
        with database.engine.begin() as db:
            db.execute(text("""
                INSERT INTO nexus_documents(workspace, filename, info, entities)
                VALUES (:code, :name, CAST(:info AS jsonb), CAST(:entities AS jsonb))
                ON CONFLICT (workspace, filename) DO UPDATE
                SET info=excluded.info, entities=excluded.entities
            """), dict(code=self.code, name=name, info=json.dumps(info),
                       entities=json.dumps(entities)))
            db.execute(text("DELETE FROM nexus_chunks WHERE workspace=:code AND filename=:name"),
                       dict(code=self.code, name=name))
            db.execute(text("""
                INSERT INTO nexus_chunks(workspace,filename,ordinal,page,body,embedding)
                VALUES (:code,:name,:ordinal,:page,:body,CAST(:vector AS vector))
            """), rows)

    def update_graph(self, updates):
        # Reject concurrent replacements and keep the whole previous graph on failure.
        with database.engine.begin() as db:
            for record, entities in updates:
                result = db.execute(text("""
                    UPDATE nexus_documents
                    SET entities=CAST(:entities AS jsonb), info=CAST(:info AS jsonb)
                    WHERE workspace=:code AND filename=:name
                    AND info=CAST(:previous AS jsonb)
                """), dict(code=self.code, name=record["filename"], previous=json.dumps(record),
                           info=json.dumps(dict(record, status="indexed")), entities=json.dumps(entities)))
                if result.rowcount != 1:
                    raise RuntimeError("Document changed while rebuilding graph")

    def delete_document(self, name):
        with database.engine.begin() as db:
            db.execute(text("DELETE FROM nexus_documents WHERE workspace=:code AND filename=:name"),
                       dict(code=self.code, name=name))

    def search(self, query, n_results=3, sources=None):
        if sources is not None and not sources:
            return []
        params = dict(code=self.code, vector=encode([query])[0], count=n_results)
        sql = """SELECT body AS text, filename AS source, page,
                        embedding <=> CAST(:vector AS vector) AS distance
                 FROM nexus_chunks WHERE workspace=:code"""
        if sources is not None:
            sql += " AND filename=ANY(CAST(:sources AS text[]))"
            params["sources"] = sorted(sources)
        sql += " ORDER BY distance, filename, ordinal LIMIT :count"
        with database.engine.connect() as db:
            return [dict(row) for row in db.execute(text(sql), params).mappings()]
