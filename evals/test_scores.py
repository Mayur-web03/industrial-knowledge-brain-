import unittest

from run import score


class ScoreTests(unittest.TestCase):
    def test_partial_evidence_and_rank(self):
        case = {"sources": ["a", "b"], "facts": ["4.1", "5.1"]}
        result = {"sources": ["x", "a", "a", "b"], "answer": "14.1 and 5.1"}
        self.assertEqual(score(case, result),
                         {"recall@3": 0.5, "mrr@3": 0.5, "all_facts_present": 0})

    def test_no_match(self):
        self.assertEqual(score({"sources": ["a"]}, {"sources": []}),
                         {"recall@3": 0, "mrr@3": 0})

    def test_abstention_separate_from_retrieval(self):
        for answer, expected in [("Not specified.", 1), ("It costs 300 euros.", 0)]:
            self.assertEqual(score({"sources": []}, {"answer": answer}),
                             {"abstention_phrase": expected})

    def test_complete_evidence(self):
        result = {"sources": ["b", "a"], "answer": "4.1 and 5.1."}
        case = {"sources": ["a", "b"], "facts": ["4.1", "5.1"]}
        self.assertEqual(score(case, result),
                         {"recall@3": 1, "mrr@3": 1, "all_facts_present": 1})
