"""Rerank candidate chunks without changing their original vector scores."""
import math
import re
from collections import Counter

STOP = set("a an and are as at by did do does for from how in is it of on or the to was were what when which who with".split())


def terms(text):
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", text).lower()
    text = re.sub(r"\b([a-z]+)[ -]+(\d+)\b", r"\1\2", text)
    return set(re.findall(r"[a-z]+[0-9]*|\d+", text)) - STOP


def rerank(query, candidates):
    """Accept (chunk, similarity) pairs. Keep the best chunk per document."""
    query_terms = terms(query)
    rows = []
    frequency = Counter()
    for chunk, similarity in candidates:
        name = re.split(r"[/\\]", chunk.get("source") or "")[-1]
        title = terms(name.replace("_", " "))
        matches = (terms(chunk["text"]) | title) & query_terms
        frequency.update(matches)
        rows.append((chunk, similarity, matches, title))
    weights = {word: 1 + math.log((len(rows) + 1) / (count + 1))
               for word, count in frequency.items()}
    total = sum(weights.values()) or 1

    def score(row):
        _, similarity, matches, title = row
        overlap = sum(weights[t] * (1.5 if t in title else 1) for t in sorted(matches))
        return 0.55 * similarity + 0.45 * overlap / total

    unique = {}
    for chunk, *_ in sorted(rows, key=score, reverse=True):
        unique.setdefault(chunk.get("source"), chunk)
    return list(unique.values())
