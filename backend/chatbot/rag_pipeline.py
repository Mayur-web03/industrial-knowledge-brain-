import logging
import re
import sys
import os

sys.path.append(os.path.join(os.path.dirname(__file__), ".."))

from vector_store.retriever import HybridRetriever
from chatbot.llm_client import generate_answer, assess_confidence, stream_answer
from knowledge_graph.graph_queries import get_compliance_gaps_for_entities


class RAGPipeline:
    def __init__(self, industry_code: str):
        self.industry_code = industry_code
        self.retriever = HybridRetriever(industry_code)

    def ask(self, query: str, n_results: int = 5, graph_depth: int = 1) -> dict:
        retrieval = self.retriever.retrieve(query, n_results=n_results, graph_depth=graph_depth)
        if not retrieval["vector_results"]:
            return self._empty(query)
        answer = generate_answer(query, retrieval["combined_text"])
        return self._finish(query, retrieval, answer)

    @staticmethod
    def _empty(query):
        return {
            "query": query,
            "answer": "I found insufficient evidence in the indexed documents to answer this question.",
            "sources": [],
            "graph_entities": [],
            "raw_context": "",
            "confidence": 0,
            "confidence_reason": "No document excerpts passed the retrieval threshold.",
            "compliance_gaps": [],
        }

    def stream(self, query, history, n_results=5, graph_depth=1, sources=None, search_text=None):
        previous = [turn["content"] for turn in history if turn["role"] == "user"]
        search = search_text or query
        if previous and (len(query.split()) <= 5 or re.search(
                r"\b(it|that|those|them|its|they|same|earlier|these|this)\b", query, re.I)):
            search += "\n" + " ".join(q[:240] for q in previous[-2:])
        options = {"sources": sources} if sources is not None else {}
        retrieval = self.retriever.retrieve(search, n_results=n_results, graph_depth=graph_depth, **options)
        rows = retrieval["vector_results"]
        if not rows:
            yield {"type": "done", **self._empty(query), "citations": []}
            return
        citations = [{"number": i, "source": os.path.basename(row["source"]),
                      "page": row.get("page"), "excerpt": row["text"][:360]}
                     for i, row in enumerate(rows, 1)]
        parts = []
        try:
            for piece in stream_answer(query, retrieval["combined_text"], history):
                parts.append(piece)
                yield {"type": "delta", "text": piece}
            answer = "".join(parts).strip()
            if not answer:
                raise ValueError("Empty model response")
        except Exception as exc:
            status = getattr(exc, "status_code", None)
            logging.getLogger("uvicorn.error").warning(
                "Copilot generation failed: %s status=%s", type(exc).__name__,
                status if isinstance(status, int) else "unknown")
            # An investigation must never save raw excerpts as an AI finding.
            if sources is not None:
                raise
            reason = "AI generation is unavailable."
            if type(exc).__name__ == "MissingModelKey" or status in (401, 403):
                reason = "AI access is unavailable. Ask the administrator to check Groq credentials."
            elif status == 404:
                reason = "The configured AI model is unavailable. Check GROQ_MODEL on the server."
            elif status == 429:
                reason = "AI rate limit reached. Try again later."
            excerpts = "\n\n".join(f"[{i}] {row['text'][:700]}" for i, row in enumerate(rows[:3], 1))
            yield {"type": "done", **self._empty(query),
                   "answer": reason + " Matching document excerpts:\n\n" + excerpts,
                   "confidence_reason": "Source excerpts only. No AI answer was verified.",
                   "sources": list(dict.fromkeys(c["source"] for c in citations)),
                   "citations": citations}
            return
        yield {"type": "checking"}
        result = self._finish(query, retrieval, answer)
        result.pop("raw_context", None)
        yield {"type": "done", **result, "citations": citations}

    def _finish(self, query, retrieval, answer):
        # LLM-based grounding check — this is the signal that actually
        # reflects whether THIS answer is well supported, not just whether
        # retrieval found "similar-ish" text.
        try:
            grounding = assess_confidence(query, retrieval["combined_text"], answer)
        except Exception:
            grounding = {"confidence": 0, "reason": "Grounding check unavailable. Verify the sources."}
        
        retrieval_confidence = retrieval["confidence"]
        llm_confidence = grounding["confidence"]
        
        # LLM grounding score weighted higher — it's judging the actual
        # answer, retrieval score is just a supporting signal.
        final_confidence = round(0.35 * retrieval_confidence + 0.65 * llm_confidence)

        raw_sources = [r["source"] for r in retrieval["vector_results"]]
        clean_sources = []
        seen = set()
        for s in raw_sources:
            if not s:
                continue
            filename = os.path.basename(s.strip())
            if filename not in seen:
                seen.add(filename)
                clean_sources.append(filename)

        entity_ids = {g["id"] for g in retrieval["graph_context"]}
        entity_ids.update(self.retriever.find_matching_nodes(query))
        compliance_gaps = get_compliance_gaps_for_entities(entity_ids, self.industry_code)

        return {
            "query": query,
            "answer": answer,
            "sources": clean_sources,
            "graph_entities": [g["label"] for g in retrieval["graph_context"]],
            "raw_context": retrieval["combined_text"],
            "confidence": final_confidence,
            "confidence_reason": grounding["reason"],
            "compliance_gaps": compliance_gaps,
        }


if __name__ == "__main__":
    industry_code = sys.argv[1] if len(sys.argv) > 1 else "IND001"
    pipeline = RAGPipeline(industry_code)

    result = pipeline.ask("is pump 104 connected to the boiler-3 incident")
    print(result["answer"])
    print(f"Confidence: {result['confidence']}%")
    if "confidence_reason" in result:
        print(f"Reason: {result['confidence_reason']}")