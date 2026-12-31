"""Exercise the real pipeline with deterministic service doubles."""
import runpy
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch


class PipelineTests(unittest.TestCase):
    def test_question_preserves_source_order_and_workspace(self):
        retrieval, llm, graph = Mock(), Mock(), Mock()
        retriever = retrieval.HybridRetriever.return_value
        retriever.retrieve.return_value = {
            "combined_text": "Inspection evidence",
            "confidence": 80,
            "vector_results": [{"source": name} for name in
                               ["docs/b.pdf", "a.pdf", "b.pdf", ""]],
            "graph_context": [{"id": "p101", "label": "Pump-101"}],
        }
        retriever.find_matching_nodes.return_value = ["v22"]
        llm.generate_answer.return_value = "Sample answer"
        llm.assess_confidence.return_value = {"confidence": 60, "reason": "test"}
        modules = {"vector_store.retriever": retrieval, "chatbot.llm_client": llm,
                   "knowledge_graph.graph_queries": graph}
        path = Path(__file__).resolve().parents[1] / "backend/chatbot/rag_pipeline.py"
        with patch.dict(sys.modules, modules), patch.object(sys, "path", sys.path.copy()):
            pipeline = runpy.run_path(str(path))["RAGPipeline"]("IND0001")
            result = pipeline.ask("Inspection?", n_results=3, graph_depth=2)
        retriever.retrieve.return_value = {"vector_results": [], "combined_text": "graph only"}
        empty = pipeline.ask("Unrecorded asset?")
        self.assertEqual(empty["confidence"], 0)
        self.assertEqual(empty["sources"], [])
        self.assertIn("insufficient evidence", empty["answer"])
        retrieval.HybridRetriever.assert_called_once_with("IND0001")
        retriever.retrieve.assert_any_call("Inspection?", n_results=3, graph_depth=2)
        llm.generate_answer.assert_called_once_with("Inspection?", "Inspection evidence")
        graph.get_compliance_gaps_for_entities.assert_called_once_with({"p101", "v22"}, "IND0001")
        self.assertEqual(result["sources"], ["b.pdf", "a.pdf"])
        self.assertEqual(result["graph_entities"], ["Pump-101"])
        self.assertEqual(result["answer"], "Sample answer")
