"""Plant operations journal. All reads and writes are scoped by the authenticated industry."""
from datetime import date, datetime, timezone
import json
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import Column, ForeignKey, Integer, JSON, String

from auth.auth_utils import get_current_user
from auth.limits import limit
from database import Base, SessionLocal
from knowledge_graph.graph_queries import load_graph


class Entry(Base):
    __tablename__ = "operations_journal"
    id = Column(Integer, primary_key=True)
    industry_id = Column(Integer, ForeignKey("industries.id"), index=True, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created = Column(String, nullable=False)
    payload = Column(JSON, nullable=False)


class AssetInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)
    asset: str = Field(min_length=1, max_length=256)


class Reading(AssetInput):
    kind: Literal["reading"]
    metric: Literal["vibration", "temperature", "pressure"]
    observed: date
    value: float = Field(ge=-273.15, le=1000000)
    threshold: float = Field(gt=0, le=1000000)

    @model_validator(mode="after")
    def valid_sample(self):
        if self.observed > datetime.now(timezone.utc).date():
            raise ValueError("Future readings are not allowed")
        if self.metric != "temperature" and self.value < 0:
            raise ValueError("Expected a nonnegative reading")
        return self


class Review(AssetInput):
    kind: Literal["review"]
    check: Literal["procedure", "service", "index"]
    state: Literal["open", "assigned", "reviewed"]
    owner: str = Field(min_length=1, max_length=120)
    due: date
    note: str = Field(min_length=1, max_length=1600)
    source: str = Field(default="", max_length=255)


class Lesson(AssetInput):
    kind: Literal["lesson"]
    title: str = Field(min_length=1, max_length=160)
    finding: str = Field(min_length=1, max_length=3000)
    action: str = Field(min_length=1, max_length=2000)
    source: str = Field(min_length=1, max_length=255)
    analysis_id: int | None = Field(default=None, gt=0)
    verified: Literal[True]


class Investigation(AssetInput):
    symptom: str = Field(min_length=3, max_length=1200)


Record = Annotated[Reading | Review | Lesson, Field(discriminator="kind")]


def public(row):
    return {**row.payload, "id": row.id, "created": row.created, "author": row.user_id}


def append(user, payload, documents):
    with SessionLocal() as db:
        if payload.get("analysis_id"):
            parent = db.query(Entry).filter_by(id=payload["analysis_id"], industry_id=user["industry_id"]).first()
            if not parent or parent.payload["kind"] != "analysis" or parent.payload["asset"] != payload["asset"]:
                raise HTTPException(404, "Investigation unavailable")
        if payload.get("source"):
            doc = next((d for d in documents if d["filename"] == payload["source"]), None)
            if not doc:
                raise HTTPException(422, "Select an existing workspace document")
            payload["source_date"] = doc.get("upload_date")
        row = Entry(industry_id=user["industry_id"], user_id=user["user_id"],
                    created=datetime.now(timezone.utc).isoformat(), payload=payload)
        db.add(row)
        db.flush()
        result = public(row)
        db.commit()
        return result


def require_asset(user, asset):
    graph = load_graph(user["industry_code"])
    nodes = graph["nodes"]
    if not any(n["id"] == asset and n.get("type", "").lower() == "equipment" for n in nodes):
        raise HTTPException(404, "Equipment unavailable in this workspace")
    return {e["source"] if e["target"] == asset else e["target"]
            for e in graph.get("edges", graph.get("links", []))
            if asset in (e["source"], e["target"])}


def operations_router(pipeline_for, documents_for):
    router = APIRouter(prefix="/operations", tags=["Plant operations"])

    @router.get("")
    def journal(user: dict = Depends(get_current_user)):
        with SessionLocal() as db:
            rows = db.query(Entry).filter_by(industry_id=user["industry_id"]).order_by(Entry.id.desc())
            return {"entries": [public(row) for row in rows]}

    @router.post("", status_code=201)
    def record(item: Record, user: dict = Depends(get_current_user)):
        limit("journal", user["user_id"], 45)
        linked = require_asset(user, item.asset)
        docs = documents_for(user["industry_code"]) if getattr(item, "source", "") else []
        if isinstance(item, Review) and (item.state == "reviewed" or item.source) and item.source not in linked:
            raise HTTPException(422, "Attach a source before marking reviewed")
        return append(user, item.model_dump(mode="json"), docs)

    @router.post("/analysis")
    def investigate(item: Investigation, user: dict = Depends(get_current_user)):
        limit("ask_question", user["user_id"], 20)
        linked = require_asset(user, item.asset)
        dates = {doc["filename"]: doc.get("upload_date") for doc in documents_for(user["industry_code"])
                 if doc["filename"] in linked}
        if not dates:
            raise HTTPException(422, "Link a source document to this asset before investigating.")
        question = (f"Investigate the possible root cause of this reported symptom for {item.asset}: "
                    f"{item.symptom}. Separate observed facts from hypotheses. Use numbered evidence. "
                    "Explain what the records cannot establish and what evidence a reviewer should verify. "
                    "Do not infer causation from shared mentions or provide operating instructions.")

        def events():
            try:
                pipeline = pipeline_for(user["industry_code"])
                for event in pipeline.stream(question, [], n_results=5, graph_depth=0,
                                             sources=set(dates), search_text=f"{item.asset} {item.symptom}"):
                    if event["type"] == "done" and event.get("citations"):
                        for citation in event["citations"]:
                            citation["source_date"] = dates[citation["source"]]
                        payload = {"kind": "analysis", **item.model_dump(),
                                   "answer": event["answer"], "citations": event["citations"]}
                        event = {**event, "entry": append(user, payload, [])}
                    yield json.dumps(event) + "\n"
            except Exception:
                yield json.dumps({"type": "error", "message": "Analysis interrupted. Check the model connection and retry."}) + "\n"

        return StreamingResponse(events(), media_type="application/x-ndjson",
                                 headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

    return router
