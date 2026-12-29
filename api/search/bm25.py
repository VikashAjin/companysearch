"""Compact BM25 scorer over separate current-name and old-name fields."""

from __future__ import annotations

import math
from collections import Counter


class BM25Index:
    """In-memory BM25 index for short company names."""

    def __init__(self, docs: list[list[str]], k1: float = 1.2, b: float = 0.3) -> None:
        self.k1 = k1
        self.b = b
        self.num_docs = len(docs)
        self.doc_tokens = docs
        self.doc_lens = [len(tokens) for tokens in docs]
        self.avgdl = (sum(self.doc_lens) / self.num_docs) if self.num_docs > 0 else 1.0
        self.tfs: list[Counter[str]] = [Counter(tokens) for tokens in docs]

        df: Counter[str] = Counter()
        for tf in self.tfs:
            for term in tf:
                df[term] += 1

        self.idf: dict[str, float] = {}
        for term, freq in df.items():
            self.idf[term] = math.log(1.0 + (self.num_docs - freq + 0.5) / (freq + 0.5))

    def _term_score(self, doc_idx: int, term: str) -> tuple[float, bool]:
        """Return (bm25_contribution, matched_flag) for a single query term.

        Supports exact match (full weight) and prefix match (0.85 weight)
        for terms with length >= 2.
        """
        tf_map = self.tfs[doc_idx]
        dl = self.doc_lens[doc_idx]
        denom_base = self.k1 * (1.0 - self.b + self.b * (dl / self.avgdl))

        if term in tf_map:
            tf = tf_map[term]
            idf = self.idf.get(term, 0.0)
            return idf * (tf * (self.k1 + 1.0)) / (tf + denom_base), True

        if len(term) >= 2:
            best_score = 0.0
            matched = False
            for doc_term, tf in tf_map.items():
                if doc_term.startswith(term):
                    matched = True
                    idf = self.idf.get(doc_term, 0.0)
                    score = 0.85 * idf * (tf * (self.k1 + 1.0)) / (tf + denom_base)
                    if score > best_score:
                        best_score = score
            return best_score, matched

        return 0.0, False

    def score_doc(self, doc_idx: int, terms: list[str]) -> tuple[float, int]:
        """Score a document for the given terms.

        Returns (total_score, num_matched_terms).
        """
        if not terms or not self.doc_tokens[doc_idx]:
            return 0.0, 0
        total = 0.0
        matched = 0
        for term in terms:
            sc, hit = self._term_score(doc_idx, term)
            if hit:
                matched += 1
                total += sc
        return total, matched
