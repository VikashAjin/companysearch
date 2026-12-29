"""Damerau-Levenshtein distance and vocabulary-based typo correction."""

from __future__ import annotations

from dataclasses import dataclass


def damerau_levenshtein(a: str, b: str, max_dist: int | None = None) -> int:
    """Compute optimal string alignment (restricted Damerau-Levenshtein) distance.

    Counts insertions, deletions, substitutions, and adjacent transpositions as 1 edit.
    """
    if a == b:
        return 0
    la, lb = len(a), len(b)
    if max_dist is not None and abs(la - lb) > max_dist:
        return max_dist + 1
    if la == 0:
        return lb
    if lb == 0:
        return la

    # Initialize three rows for OSA DP
    prev_prev = list(range(lb + 1))
    prev = list(range(lb + 1))
    curr = [0] * (lb + 1)

    for i in range(1, la + 1):
        curr[0] = i
        row_min = i
        ai = a[i - 1]
        for j in range(1, lb + 1):
            bj = b[j - 1]
            cost = 0 if ai == bj else 1
            val = min(
                prev[j] + 1,          # deletion
                curr[j - 1] + 1,      # insertion
                prev[j - 1] + cost,   # substitution
            )
            if i > 1 and j > 1 and ai == b[j - 2] and a[i - 2] == bj:
                val = min(val, prev_prev[j - 2] + 1)  # transposition
            curr[j] = val
            if val < row_min:
                row_min = val

        if max_dist is not None and row_min > max_dist:
            return max_dist + 1
        prev_prev, prev, curr = prev, curr, prev_prev

    return prev[lb]


def max_edits_for_length(word_len: int) -> int:
    """Allowed edit budget by query word length."""
    if word_len <= 3:
        return 0
    if word_len <= 7:
        return 1
    return 2


@dataclass(frozen=True)
class CorrectedToken:
    raw: str
    resolved: str
    match_type: str  # "exact" | "prefix" | "typo" | "joined" | "unmatched"
    edit_distance: int


def is_vocab_prefix(word: str, vocab_words: list[str]) -> bool:
    if len(word) < 2:
        return False
    return any(vw.startswith(word) for vw in vocab_words)


def _best_fuzzy_match(
    word: str,
    vocab: dict[str, int],
    max_edits: int,
) -> tuple[str, int] | None:
    if max_edits <= 0:
        return None

    best_word: str | None = None
    best_dist = max_edits + 1
    best_freq = -1

    for cand, freq in vocab.items():
        if abs(len(cand) - len(word)) > max_edits:
            continue
        dist = damerau_levenshtein(word, cand, max_dist=min(max_edits, best_dist))
        if dist <= max_edits:
            if dist < best_dist or (dist == best_dist and freq > best_freq):
                best_word = cand
                best_dist = dist
                best_freq = freq

    if best_word is None:
        return None
    return best_word, best_dist


def correct_tokens(
    tokens: list[str],
    vocab: dict[str, int],
    vocab_words: list[str] | None = None,
) -> tuple[list[CorrectedToken], bool]:
    """Correct query tokens against the indexed vocabulary.

    Tries joining adjacent words first (e.g. 'blue peak' -> 'bluepeak').
    Returns (list_of_corrected_tokens, did_change).
    """
    words_list = vocab_words if vocab_words is not None else list(vocab.keys())
    results: list[CorrectedToken] = []
    did_change = False
    i = 0
    n = len(tokens)

    while i < n:
        tok = tokens[i]

        # Try joining adjacent tokens (e.g. "blue peak" -> "bluepeak")
        if i + 1 < n:
            next_tok = tokens[i + 1]
            joined = tok + next_tok
            both_known = tok in vocab and next_tok in vocab
            if joined in vocab and not both_known:
                results.append(
                    CorrectedToken(
                        raw=f"{tok} {next_tok}",
                        resolved=joined,
                        match_type="joined",
                        edit_distance=0,
                    )
                )
                did_change = True
                i += 2
                continue
            if joined in vocab and both_known:
                # Prefer joined form only when joined itself exists as a real token
                results.append(
                    CorrectedToken(
                        raw=f"{tok} {next_tok}",
                        resolved=joined,
                        match_type="joined",
                        edit_distance=0,
                    )
                )
                did_change = True
                i += 2
                continue
            # Also check fuzzy match on joined form if individual tokens aren't exact matches
            if not both_known and tok not in vocab and next_tok not in vocab:
                budget = max_edits_for_length(len(joined))
                fuzzy_joined = _best_fuzzy_match(joined, vocab, budget)
                if fuzzy_joined is not None:
                    cand, dist = fuzzy_joined
                    results.append(
                        CorrectedToken(
                            raw=f"{tok} {next_tok}",
                            resolved=cand,
                            match_type="joined",
                            edit_distance=dist,
                        )
                    )
                    did_change = True
                    i += 2
                    continue

        if tok in vocab:
            results.append(CorrectedToken(raw=tok, resolved=tok, match_type="exact", edit_distance=0))
        elif is_vocab_prefix(tok, words_list):
            results.append(CorrectedToken(raw=tok, resolved=tok, match_type="prefix", edit_distance=0))
        else:
            budget = max_edits_for_length(len(tok))
            fuzzy = _best_fuzzy_match(tok, vocab, budget)
            if fuzzy is not None:
                cand, dist = fuzzy
                results.append(CorrectedToken(raw=tok, resolved=cand, match_type="typo", edit_distance=dist))
                did_change = True
            else:
                results.append(CorrectedToken(raw=tok, resolved=tok, match_type="unmatched", edit_distance=0))

        i += 1

    return results, did_change
