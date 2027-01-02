"""Score the sample corpus offline or evaluate a running Nexus API."""
import argparse
import json
import os
import re
from pathlib import Path
from statistics import mean
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
DOCS = HERE.parent / "data/raw_docs/IND0001"
REFUSAL = re.compile(
    r"\b(?:not (?:available|provided|found|mentioned|specified|stated|in the)|"
    r"insufficient (?:information|evidence|context)|cannot determine|"
    r"do(?:es)? not (?:contain|mention|provide|specify)|i don't know)\b", re.I
)


def contains(text, fact):
    return bool(re.search(r"(?<![\w.])" + re.escape(fact) + r"(?!\w|\.\d)", text, re.I))


def tokens(text):
    return set(re.findall(r"[a-z0-9]+", text.lower()))


def baseline(cases, ranked_mode=False):
    from pypdf import PdfReader

    docs = {p.name: " ".join(" ".join(page.extract_text() for page in PdfReader(p).pages).split())
            for p in sorted(DOCS.glob("*.pdf"))}
    for case in cases:
        evidence = " ".join(docs[name] for name in case["sources"])
        for fact in case["facts"]:
            if not contains(evidence, fact):
                raise ValueError(f"Missing reference evidence for {case['id']}: {fact}")
    index = {name: tokens(text) for name, text in docs.items()}

    if ranked_mode:
        import sys
        sys.path.insert(0, str(HERE.parent / "backend"))
        from vector_store.ranking import rerank

    def retrieve(query):
        if ranked_mode:
            rows = [({"source": name, "text": text}, 0.5) for name, text in docs.items()]
            return {"sources": [row["source"] for row in rerank(query, rows)[:3]]}
        words = tokens(query)
        ranked = sorted(index, key=lambda name: len(words & index[name]), reverse=True)
        return {"sources": ranked[:3]}
    return retrieve


def ask(query):
    request = Request("http://127.0.0.1:8000/ask",
                      data=json.dumps({"query": query, "n_results": 3}).encode(),
                      headers={"Cookie": "__Host-nexus=" + os.environ["NEXUS_TOKEN"],
                               "Origin": "http://localhost:5173", "X-Nexus-Request": "1",
                               "Content-Type": "application/json"})
    with urlopen(request, timeout=90) as response:
        result = json.load(response)
    if not isinstance(result["answer"], str) or not result["answer"].strip():
        raise ValueError("Empty answer")
    return result


def score(case, result):
    expected = set(case["sources"])
    if not expected:
        if "answer" not in result:
            return {}
        return {"abstention_phrase": int(bool(REFUSAL.search(result["answer"])))}
    ranked = result["sources"][:3]
    ranks = [i for i, name in enumerate(ranked, 1) if name in expected]
    metrics = {"recall@3": len(expected.intersection(ranked)) / len(expected),
               "mrr@3": 1 / ranks[0] if ranks else 0}
    if "answer" in result:
        metrics["all_facts_present"] = int(all(contains(result["answer"], fact)
                                               for fact in case["facts"]))
    return metrics


def main():
    parser = argparse.ArgumentParser()
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--rerank", action="store_true", help="Rank all PDFs with equal vector scores")
    modes.add_argument("--live", action="store_true", help="Call the local API and configured LLM")
    args = parser.parse_args()
    cases = json.loads((HERE / "cases.json").read_text())
    retrieve = ask if args.live else baseline(cases, args.rerank)
    rows = {case["id"]: score(case, retrieve(case["query"])) for case in cases
            if args.live or case["sources"]}
    keys = sorted(set().union(*rows.values()))
    summary = {key: mean(row[key] for row in rows.values() if key in row) for key in keys}
    ranked = [row for row in rows.values() if "mrr@3" in row]
    summary["hit@1"] = mean(int(row["mrr@3"] == 1) for row in ranked)
    summary["complete_evidence@3"] = mean(int(row["recall@3"] == 1) for row in ranked)
    print(json.dumps({"mode": "live" if args.live else ("offline reranking" if args.rerank else "lexical baseline"),
                      "summary": summary, "cases": rows}, indent=2))


if __name__ == "__main__":
    main()
