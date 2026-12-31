import json
import tempfile
import unittest
from pathlib import Path

from backend.catalog import category, enrich, fingerprint
from backend.knowledge_graph.graph_builder import KnowledgeGraphBuilder


class CatalogTests(unittest.TestCase):
    def test_classification_and_old_records(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "Routine_Inspection.pdf"
            path.write_bytes(b"sample")
            items = enrich([{"filename": path.name}, {"filename": "absent.txt"}], tmp)
            self.assertEqual(len(items), 1)
            self.assertEqual(items[0]["digest"], fingerprint(b"sample"))
            self.assertEqual(items[0]["category"], "Inspection")
            self.assertEqual(category("file.txt", "MAINTENANCE REPORT"), "Maintenance")
            self.assertEqual(category("SOP-22.docx"), "Procedure")

    def test_replacement_preserves_other_sources_and_removes_orphans(self):
        builder = KnowledgeGraphBuilder()
        for name in ["first.pdf", "second.pdf"]:
            builder.add_document_entities(name, {"equipment": ["pump", "motor"]})
        builder.add_document_entities("first.pdf", {"equipment": ["valve"]})
        self.assertEqual(builder.graph.number_of_edges("pump", "motor"), 1)
        self.assertFalse(builder.graph.has_edge("first.pdf", "pump"))
        self.assertTrue(builder.graph.has_edge("first.pdf", "valve"))
        builder.remove_document("second.pdf")
        self.assertEqual(set(builder.graph), {"first.pdf", "valve"})

    def test_legacy_graph_round_trip(self):
        graph = KnowledgeGraphBuilder()
        graph.add_document_entities("report", {"equipment": ["pump"]})
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "graph.json"
            graph.save_graph(str(path))
            data = json.loads(path.read_text())
            data["links"] = data.pop("edges")
            path.write_text(json.dumps(data))
            graph.load_graph(str(path))
            self.assertTrue(graph.graph.has_edge("report", "pump"))
