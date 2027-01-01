import runpy
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

BACKEND = Path(__file__).resolve().parents[1] / "backend"


class StreamTests(unittest.TestCase):
    def test_context_order_and_page(self):
        llm, retrieval, graph = Mock(), Mock(), Mock()
        llm.stream_answer.return_value = iter(["Pump", " [1]"])
        llm.assess_confidence.return_value = {"confidence": 90, "reason": "Supported"}
        retriever = retrieval.HybridRetriever.return_value
        retriever.retrieve.return_value = {
            "combined_text": "Maintenance report", "graph_context": [], "confidence": 80,
            "vector_results": [{"source": "a.pdf", "page": 3, "text": "Pump record"}],
        }
        retriever.find_matching_nodes.return_value = []
        graph.get_compliance_gaps_for_entities.return_value = []
        modules = {"vector_store.retriever": retrieval, "chatbot.llm_client": llm,
                   "knowledge_graph.graph_queries": graph}
        with patch.dict(sys.modules, modules), patch.object(sys, "path", sys.path.copy()):
            pipeline = runpy.run_path(str(BACKEND / "chatbot/rag_pipeline.py"))["RAGPipeline"]("T")
        history = [{"role": "user", "content": "Pump-101?"}, {"role": "assistant", "content": "Record"}]
        events = pipeline.stream("What caused it?", history)
        self.assertEqual(next(events), {"type": "delta", "text": "Pump"})
        llm.assess_confidence.assert_not_called()
        self.assertIn("Pump-101", retriever.retrieve.call_args.args[0])
        rest = list(events)
        self.assertEqual([e["type"] for e in rest], ["delta", "checking", "done"])
        llm.stream_answer.assert_called_once_with("What caused it?", "Maintenance report", history)
        self.assertEqual(rest[-1]["answer"], "Pump [1]")
        self.assertEqual(rest[-1]["citations"][0]["page"], 3)
        self.assertNotIn("raw_context", rest[-1])
        retriever.retrieve.return_value = {"vector_results": []}
        self.assertEqual(list(pipeline.stream("Unknown", []))[0]["citations"], [])
        llm.stream_answer.assert_called_once()

    def test_vector_volume(self):
        import os
        from tempfile import TemporaryDirectory
        chroma = Mock()
        with TemporaryDirectory() as root, patch.dict(os.environ, NEXUS_VECTOR_ROOT=root), patch.dict(
            sys.modules, {"chromadb": chroma, "chromadb.utils": Mock()}
        ):
            cls = runpy.run_path(str(BACKEND / "vector_store/embedder.py"))["VectorStoreManager"]
            cls("WORK01")
            chroma.PersistentClient.assert_called_once_with(path=os.path.join(root, "WORK01", "chroma_db"))

    def test_pdf_page_numbers_across_empty_pages(self):
        with patch.dict(sys.modules, {"chromadb": Mock(), "chromadb.utils": Mock()}):
            cls = runpy.run_path(str(BACKEND / "vector_store/embedder.py"))["VectorStoreManager"]
        store = cls.__new__(cls)
        store.industry_code = "T"
        store.collection = Mock()
        store.add_documents({"a.pdf": "one\n\ntwo\f\fthree", "notes.txt": "four"})
        meta = store.collection.upsert.call_args.kwargs["metadatas"]
        self.assertEqual([m.get("page") for m in meta], [1, 1, 3, None])
        store.collection.query.return_value = {
            "documents": [["three", "legacy"]],
            "metadatas": [[meta[2], {"source_document": "old.pdf"}]],
            "distances": [[0.1, 0.2]],
        }
        self.assertEqual([row["page"] for row in store.search("three")], [3, None])
