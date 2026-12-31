import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch


class RetrievalTests(unittest.TestCase):
    def test_reranking_and_graph(self):
        backend = str(Path(__file__).resolve().parents[1] / "backend")
        with patch.object(sys, "path", [backend, *sys.path]), tempfile.TemporaryDirectory() as folder:
            from vector_store.retriever import HybridRetriever
            graph = Path(folder) / "graph.json"
            graph.write_text(json.dumps({"nodes": [{"id": "pump", "label": "Pump-104"},
                                                   {"id": "valve", "label": "Valve-22"}],
                                         "links": [{"source": "pump", "target": "valve"}]}))
            with patch.dict(sys.modules, {"vector_store.embedder": Mock()}):
                service = HybridRetriever("TEST", graph)
            service.vs.search.return_value = [
                {"source": "a", "text": "pump-101 maintenance", "score": 0.69},
                {"source": "b", "text": "unrelated", "score": 0.68},
                {"source": "b", "text": "Pump-104 maintenance", "score": 0.62},
                {"source": "c", "text": "Pump-104 maintenance", "score": 0.01},
            ]
            result = service.retrieve("Pump104 maintenance")
            self.assertEqual([r["source"] for r in result["vector_results"]], ["b", "a"])
            self.assertEqual(result["vector_results"][0]["score"], 0.62)
            self.assertEqual({node["id"] for node in result["graph_context"]}, {"pump", "valve"})
            restricted = service.retrieve("Pump104 maintenance", sources={"a"})
            self.assertEqual([r["source"] for r in restricted["vector_results"]], ["a"])
            self.assertEqual(service.vs.search.call_args.kwargs["sources"], {"a"})
            self.assertEqual(service.retrieve("Pump104", sources=set())["vector_results"], [])
