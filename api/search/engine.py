"""Search engine combining number lookup, typo correction, BM25, and semantic matching.

Also powers:
  - Autocomplete suggestions (`suggest`)
  - Advanced filtering (multi-select states/statuses, industry, date range, capital range)
  - Sortable all-records listing (`get_records`)
  - Site-wide visual insights (`get_insights`: treemap, state share, industry summary)
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from api.search.bm25 import BM25Index
from api.search.normalise import (
    OPTIONAL_WORDS,
    clean_company_number,
    compact_text,
    infer_industry,
    is_company_number_query,
    normalise_number_confusables,
    normalise_text,
    sanitize_query,
    slugify_company_name,
    strip_legal_suffix,
    tokenise,
)
from api.search.semantic import SemanticIndex
from api.search.typos import CorrectedToken, correct_tokens, damerau_levenshtein

PAGE_SIZE = 20
STATUS_RANK = {
    "Active": 0,
    "Under Liquidation": 1,
    "Amalgamated": 2,
    "Strike Off": 3,
}
SORTABLE_FIELDS = {
    "name",
    "company_number",
    "state",
    "status",
    "industry",
    "incorporated",
    "paid_up_capital_inr",
}


class CompanySearchEngine:
    def __init__(
        self,
        records: list[dict[str, Any]],
        vocab: dict[str, int] | None = None,
        embeddings_path: Path | None = None,
        enable_semantic: bool = True,
    ) -> None:
        self.records: list[dict[str, Any]] = []
        self.by_cin: dict[str, dict[str, Any]] = {}
        self._name_counts: Counter[str] = Counter()

        current_docs: list[list[str]] = []
        old_docs: list[list[str]] = []
        computed_vocab: Counter[str] = Counter()

        for raw in records:
            name = str(raw["name"]).strip()
            old_name = str(raw.get("old_name") or "").strip()
            cin = clean_company_number(str(raw["company_number"]))
            norm_name = raw.get("norm_name") or normalise_text(name)
            norm_old = raw.get("norm_old_name") or normalise_text(old_name)
            name_no_suffix = raw.get("name_no_suffix") or strip_legal_suffix(name)
            old_no_suffix = raw.get("old_name_no_suffix") or strip_legal_suffix(old_name)
            name_tokens = tokenise(name, drop_optional=True)
            old_tokens = tokenise(old_name, drop_optional=True)
            industry = str(raw.get("industry") or infer_industry(name))

            rec = {
                "company_number": cin,
                "name": name,
                "old_name": old_name,
                "state": str(raw["state"]).strip(),
                "incorporated": str(raw["incorporated"]).strip(),
                "status": str(raw["status"]).strip(),
                "industry": industry,
                "paid_up_capital_inr": int(raw["paid_up_capital_inr"]),
                "paid_up_capital_adjusted_inr": int(
                    raw.get("paid_up_capital_adjusted_inr", raw["paid_up_capital_inr"])
                ),
                "inflation_base_year": int(raw.get("inflation_base_year", 2025)),
                "slug": raw.get("slug") or slugify_company_name(name),
                "norm_name": norm_name,
                "norm_old_name": norm_old,
                "name_no_suffix": name_no_suffix,
                "old_name_no_suffix": old_no_suffix,
                "compact_name": raw.get("compact_name") or compact_text(name),
                "compact_old_name": raw.get("compact_old_name") or compact_text(old_name),
                "name_tokens": name_tokens,
                "old_name_tokens": old_tokens,
            }
            self.records.append(rec)
            self.by_cin[cin] = rec
            self._name_counts[norm_name] += 1
            current_docs.append(name_tokens)
            old_docs.append(old_tokens)

            for tok in name_tokens:
                computed_vocab[tok] += 1
            for tok in old_tokens:
                computed_vocab[tok] += 1

        self.states: list[str] = sorted({r["state"] for r in self.records})
        self.statuses: list[str] = sorted({r["status"] for r in self.records})
        self.industries: list[str] = sorted({r["industry"] for r in self.records})

        if self.records:
            dates = [r["incorporated"] for r in self.records]
            caps = [r["paid_up_capital_inr"] for r in self.records]
            self.bounds: dict[str, Any] = {
                "min_date": min(dates),
                "max_date": max(dates),
                "min_capital": min(caps),
                "max_capital": max(caps),
            }
        else:
            self.bounds = {
                "min_date": "",
                "max_date": "",
                "min_capital": 0,
                "max_capital": 0,
            }

        # Always compute canonical vocab so spelling variants stay aligned
        self.vocab: dict[str, int] = dict(computed_vocab)
        self.vocab_words: list[str] = list(self.vocab.keys())

        self.bm25_name = BM25Index(current_docs, k1=1.2, b=0.3)
        self.bm25_old = BM25Index(old_docs, k1=1.2, b=0.3)

        self.semantic = SemanticIndex()
        if enable_semantic:
            self.semantic.load(self.records, embeddings_path=embeddings_path)

    @classmethod
    def from_data_dir(cls, data_dir: Path, enable_semantic: bool = True) -> "CompanySearchEngine":
        index_path = data_dir / "index.json"
        if not index_path.exists():
            raise FileNotFoundError(f"Index file not found: {index_path}")
        payload = json.loads(index_path.read_text(encoding="utf-8"))
        records = payload.get("records", [])
        vocab = payload.get("vocab")
        embeddings_path = data_dir / "embeddings.npy"
        return cls(
            records=records,
            vocab=vocab,
            embeddings_path=embeddings_path if embeddings_path.exists() else None,
            enable_semantic=enable_semantic,
        )

    def _public_record(
        self,
        rec: dict[str, Any],
        *,
        matched_field: str | None = None,
        match_reason: str | None = None,
        highlight_terms: list[str] | None = None,
        similarity: float | None = None,
        close_number: bool = False,
    ) -> dict[str, Any]:
        out: dict[str, Any] = {
            "company_number": rec["company_number"],
            "name": rec["name"],
            "old_name": rec["old_name"],
            "state": rec["state"],
            "incorporated": rec["incorporated"],
            "status": rec["status"],
            "industry": rec["industry"],
            "paid_up_capital_inr": rec["paid_up_capital_inr"],
            "paid_up_capital_adjusted_inr": rec["paid_up_capital_adjusted_inr"],
            "inflation_base_year": rec["inflation_base_year"],
            "slug": rec["slug"],
            "same_name_count": self._name_counts[rec["norm_name"]],
        }
        if matched_field:
            out["matched_field"] = matched_field
        if match_reason:
            out["match_reason"] = match_reason
        if highlight_terms:
            out["highlight_terms"] = highlight_terms
        if similarity is not None:
            out["similarity"] = similarity
        if close_number:
            out["close_number"] = True
        return out

    @staticmethod
    def _matches_filters(
        rec: dict[str, Any],
        *,
        states: set[str] | None = None,
        statuses: set[str] | None = None,
        industry: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        cap_min: int | None = None,
        cap_max: int | None = None,
    ) -> bool:
        if states and rec["state"] not in states:
            return False
        if statuses and rec["status"] not in statuses:
            return False
        if industry and rec["industry"] != industry:
            return False
        if date_from and rec["incorporated"] < date_from:
            return False
        if date_to and rec["incorporated"] > date_to:
            return False
        if cap_min is not None and rec["paid_up_capital_inr"] < cap_min:
            return False
        if cap_max is not None and rec["paid_up_capital_inr"] > cap_max:
            return False
        return True

    @staticmethod
    def _has_any_filter(
        states: set[str] | None,
        statuses: set[str] | None,
        industry: str | None,
        date_from: str | None,
        date_to: str | None,
        cap_min: int | None,
        cap_max: int | None,
    ) -> bool:
        return bool(
            states
            or statuses
            or industry
            or date_from
            or date_to
            or cap_min is not None
            or cap_max is not None
        )

    @staticmethod
    def _tie_key(rec: dict[str, Any]) -> tuple[int, str, int]:
        status_order = STATUS_RANK.get(rec["status"], 99)
        name_order = rec["norm_name"]
        date_str = rec["incorporated"].replace("-", "")
        date_order = -int(date_str) if date_str.isdigit() else 0
        return (status_order, name_order, date_order)

    def _base_meta(self) -> dict[str, Any]:
        return {
            "states": self.states,
            "statuses": self.statuses,
            "industries": self.industries,
            "bounds": self.bounds,
        }

    def get_company(self, cin: str) -> dict[str, Any] | None:
        cleaned = clean_company_number(cin)
        rec = self.by_cin.get(cleaned)
        if rec is None:
            return None
        same_name = [
            self._public_record(other)
            for other in self.records
            if other["company_number"] != cleaned
            and other["norm_name"] == rec["norm_name"]
        ]
        same_name.sort(key=lambda r: (STATUS_RANK.get(r["status"], 99), r["state"], r["company_number"]))
        return {
            "company": self._public_record(rec),
            "same_name_companies": same_name,
        }

    def suggest(self, raw_query: str, limit: int = 6) -> list[dict[str, Any]]:
        """Fast lexical-only autocomplete suggestions."""
        sanitized, _ = sanitize_query(raw_query)
        if len(sanitized.strip()) < 2:
            return []
        res = self.search(raw_query=sanitized, page=1, skip_semantic=True)
        suggestions: list[dict[str, Any]] = []
        seen_keys: set[str] = set()
        for item in res["results"]:
            key = f"{item['company_number']}"
            if key in seen_keys:
                continue
            seen_keys.add(key)
            suggestions.append(
                {
                    "company_number": item["company_number"],
                    "name": item["name"],
                    "old_name": item["old_name"],
                    "state": item["state"],
                    "status": item["status"],
                    "slug": item["slug"],
                    "matched_field": item.get("matched_field"),
                }
            )
            if len(suggestions) >= limit:
                break
        return suggestions

    def get_records(
        self,
        *,
        raw_query: str = "",
        states: set[str] | None = None,
        statuses: set[str] | None = None,
        industry: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        cap_min: int | None = None,
        cap_max: int | None = None,
        sort_by: str = "name",
        sort_dir: str = "asc",
    ) -> dict[str, Any]:
        """Return all matching records sorted by the chosen column."""
        if raw_query.strip():
            search_res = self.search(
                raw_query=raw_query,
                states=states,
                statuses=statuses,
                industry=industry,
                date_from=date_from,
                date_to=date_to,
                cap_min=cap_min,
                cap_max=cap_max,
                page=1,
                page_size=len(self.records) or 1000,
                skip_semantic=True,
            )
            rows = search_res["results"]
        else:
            rows = [
                self._public_record(r)
                for r in self.records
                if self._matches_filters(
                    r,
                    states=states,
                    statuses=statuses,
                    industry=industry,
                    date_from=date_from,
                    date_to=date_to,
                    cap_min=cap_min,
                    cap_max=cap_max,
                )
            ]

        field = sort_by if sort_by in SORTABLE_FIELDS else "name"
        reverse = sort_dir.lower() == "desc"

        def sort_key(row: dict[str, Any]) -> Any:
            val = row.get(field)
            if field == "paid_up_capital_inr":
                return int(val or 0)
            return str(val or "").lower()

        rows.sort(key=sort_key, reverse=reverse)

        return {
            "total": len(rows),
            "sort_by": field,
            "sort_dir": "desc" if reverse else "asc",
            "records": rows,
            **self._base_meta(),
        }

    def get_insights(self) -> dict[str, Any]:
        """Pre-aggregated summaries for the treemap, state map, and industry breakdown."""
        total = len(self.records)
        state_groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
        industry_counts: Counter[str] = Counter()
        industry_cap: Counter[int] = Counter()
        industry_cap_map: dict[str, int] = defaultdict(int)
        total_capital = 0

        for rec in self.records:
            state_groups[rec["state"]].append(rec)
            industry_counts[rec["industry"]] += 1
            industry_cap_map[rec["industry"]] += rec["paid_up_capital_inr"]
            total_capital += rec["paid_up_capital_inr"]

        states_summary: list[dict[str, Any]] = []
        treemap_states: list[dict[str, Any]] = []
        for st in sorted(state_groups.keys()):
            items = state_groups[st]
            st_cap = sum(r["paid_up_capital_inr"] for r in items)
            active_count = sum(1 for r in items if r["status"] == "Active")
            pct = round((len(items) / total) * 100.0, 1) if total > 0 else 0.0
            states_summary.append(
                {
                    "state": st,
                    "count": len(items),
                    "percent": pct,
                    "active_count": active_count,
                    "total_capital": st_cap,
                }
            )
            sorted_items = sorted(items, key=lambda r: r["paid_up_capital_inr"], reverse=True)
            treemap_states.append(
                {
                    "state": st,
                    "count": len(items),
                    "total_capital": st_cap,
                    "companies": [
                        {
                            "company_number": r["company_number"],
                            "name": r["name"],
                            "slug": r["slug"],
                            "status": r["status"],
                            "industry": r["industry"],
                            "paid_up_capital_inr": r["paid_up_capital_inr"],
                        }
                        for r in sorted_items
                    ],
                }
            )

        states_summary.sort(key=lambda s: s["count"], reverse=True)
        treemap_states.sort(key=lambda s: s["total_capital"], reverse=True)

        industries_summary = [
            {
                "industry": ind,
                "count": cnt,
                "percent": round((cnt / total) * 100.0, 1) if total > 0 else 0.0,
                "total_capital": industry_cap_map[ind],
            }
            for ind, cnt in industry_counts.most_common()
        ]
        del industry_cap

        return {
            "total_records": total,
            "total_capital": total_capital,
            "states": states_summary,
            "industries": industries_summary,
            "treemap": treemap_states,
            "bounds": self.bounds,
        }

    def _search_number(
        self,
        raw_query: str,
        *,
        states: set[str] | None,
        statuses: set[str] | None,
        industry: str | None,
        date_from: str | None,
        date_to: str | None,
        cap_min: int | None,
        cap_max: int | None,
        page: int,
        page_size: int,
    ) -> dict[str, Any]:
        cleaned = clean_company_number(raw_query)
        confusable = normalise_number_confusables(cleaned)

        all_hits: list[tuple[int, int, dict[str, Any], str, bool]] = []
        exact_redirect: str | None = None

        for rec in self.records:
            cin = rec["company_number"]
            if cin == cleaned:
                all_hits.append((1, 0, rec, "Exact company number", False))
                exact_redirect = f"/company/{rec['slug']}/{cin}"
            elif cin == confusable:
                all_hits.append((1, 0, rec, "Close number, please check (O/0 or I/1 corrected)", True))
            elif cin.startswith(cleaned) or cleaned in cin:
                tier = 2 if cin.startswith(cleaned) else 3
                all_hits.append((tier, 0, rec, "Partial company number", False))
            elif confusable != cleaned and (cin.startswith(confusable) or confusable in cin):
                all_hits.append((3, 1, rec, "Close number, please check", True))
            elif len(cleaned) >= 6:
                dist = damerau_levenshtein(confusable, cin, max_dist=2)
                if dist <= 2:
                    all_hits.append((4, dist, rec, "Close number, please check", True))

        all_hits.sort(key=lambda item: (item[0], item[1], self._tie_key(item[2])))

        filtered_hits = [
            h
            for h in all_hits
            if self._matches_filters(
                h[2],
                states=states,
                statuses=statuses,
                industry=industry,
                date_from=date_from,
                date_to=date_to,
                cap_min=cap_min,
                cap_max=cap_max,
            )
        ]
        hidden = len(all_hits) - len(filtered_hits)

        start = (page - 1) * page_size
        end = start + page_size
        page_hits = filtered_hits[start:end]

        results = [
            self._public_record(
                rec,
                matched_field="company_number",
                match_reason=reason,
                highlight_terms=[cleaned],
                close_number=is_close,
            )
            for _, _, rec, reason, is_close in page_hits
        ]

        redirect_url = None
        if exact_redirect and filtered_hits and filtered_hits[0][0] == 1 and not filtered_hits[0][4]:
            redirect_url = f"/company/{filtered_hits[0][2]['slug']}/{filtered_hits[0][2]['company_number']}"

        return {
            "query": raw_query,
            "query_type": "number",
            "results": results,
            "related": [],
            "total": len(filtered_hits),
            "hidden_by_filters": hidden,
            "corrected_query": None,
            "exact_company_redirect": redirect_url,
            "match_notice": None,
            "page": page,
            "has_more": end < len(filtered_hits),
            **self._base_meta(),
        }

    def _list_filtered(
        self,
        *,
        states: set[str] | None,
        statuses: set[str] | None,
        industry: str | None,
        date_from: str | None,
        date_to: str | None,
        cap_min: int | None,
        cap_max: int | None,
        page: int,
        page_size: int,
    ) -> dict[str, Any]:
        matches = [
            r
            for r in self.records
            if self._matches_filters(
                r,
                states=states,
                statuses=statuses,
                industry=industry,
                date_from=date_from,
                date_to=date_to,
                cap_min=cap_min,
                cap_max=cap_max,
            )
        ]
        matches.sort(key=lambda r: (r["norm_name"], r["company_number"]))
        start = (page - 1) * page_size
        end = start + page_size
        page_items = [self._public_record(r) for r in matches[start:end]]
        return {
            "query": "",
            "query_type": "browse",
            "results": page_items,
            "related": [],
            "total": len(matches),
            "hidden_by_filters": 0,
            "corrected_query": None,
            "exact_company_redirect": None,
            "match_notice": None,
            "page": page,
            "has_more": end < len(matches),
            **self._base_meta(),
        }

    def _eval_field(
        self,
        rec: dict[str, Any],
        doc_idx: int,
        field: str,
        raw_norm: str,
        raw_no_suffix: str,
        raw_compact: str,
        corrected: list[CorrectedToken],
        did_correct: bool,
    ) -> tuple[float, float, int, str, list[str]] | None:
        if field == "name":
            norm_val = rec["norm_name"]
            no_suffix_val = rec["name_no_suffix"]
            compact_val = rec["compact_name"]
            doc_tokens = rec["name_tokens"]
            bm25 = self.bm25_name
            weight = 1.0
            field_offset = 0.0
            label_prefix = "name"
        else:
            norm_val = rec["norm_old_name"]
            no_suffix_val = rec["old_name_no_suffix"]
            compact_val = rec["compact_old_name"]
            doc_tokens = rec["old_name_tokens"]
            bm25 = self.bm25_old
            weight = 0.9
            field_offset = 0.5
            label_prefix = "old name"

        if not norm_val or not doc_tokens:
            return None

        resolved_terms = [c.resolved for c in corrected]
        unmatched_exists = any(c.match_type == "unmatched" for c in corrected)
        if unmatched_exists and compact_val != raw_compact:
            return None

        score, matched_count = bm25.score_doc(doc_idx, resolved_terms)
        all_matched = matched_count == len(resolved_terms)
        compact_exact = bool(raw_compact) and compact_val == raw_compact

        if not all_matched and not compact_exact:
            return None

        extra_words = max(0, len(doc_tokens) - len(resolved_terms))

        if raw_norm == norm_val:
            tier = 1.0 + field_offset
            reason = f"Exact {label_prefix}"
        elif (raw_no_suffix and raw_no_suffix == no_suffix_val) or (
            compact_exact and not any(c.match_type == "typo" for c in corrected)
        ):
            tier = 2.0 + field_offset
            reason = f"Exact {label_prefix} (without legal suffix)"
        elif not did_correct:
            tier = 3.0 + field_offset
            has_prefix = any(c.match_type == "prefix" for c in corrected)
            reason = f"Prefix match on {label_prefix}" if has_prefix else f"All words matched on {label_prefix}"
        else:
            tier = 4.0 + field_offset
            if any(c.match_type == "joined" for c in corrected):
                reason = f"Matched joined words on {label_prefix}"
            else:
                reason = f"Matched with typo correction on {label_prefix}"

        weighted_bm25 = weight * score
        return (tier, -weighted_bm25, extra_words, reason, resolved_terms)

    def search(
        self,
        raw_query: str = "",
        state: str | None = None,
        status: str | None = None,
        *,
        states: set[str] | None = None,
        statuses: set[str] | None = None,
        industry: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        cap_min: int | None = None,
        cap_max: int | None = None,
        page: int = 1,
        page_size: int = PAGE_SIZE,
        skip_semantic: bool = False,
    ) -> dict[str, Any]:
        page = max(1, page)
        eff_states = set(states) if states else set()
        if state:
            eff_states.add(state)
        eff_statuses = set(statuses) if statuses else set()
        if status:
            eff_statuses.add(status)
        state_filter = eff_states or None
        status_filter = eff_statuses or None
        any_filter = self._has_any_filter(
            state_filter, status_filter, industry, date_from, date_to, cap_min, cap_max
        )

        sanitized, was_truncated = sanitize_query(raw_query)

        if not sanitized:
            if any_filter:
                return self._list_filtered(
                    states=state_filter,
                    statuses=status_filter,
                    industry=industry,
                    date_from=date_from,
                    date_to=date_to,
                    cap_min=cap_min,
                    cap_max=cap_max,
                    page=page,
                    page_size=page_size,
                )
            return {
                "query": "",
                "query_type": "empty",
                "results": [],
                "related": [],
                "total": 0,
                "hidden_by_filters": 0,
                "corrected_query": None,
                "exact_company_redirect": None,
                "match_notice": None,
                "page": 1,
                "has_more": False,
                **self._base_meta(),
            }

        norm_q = normalise_text(sanitized)
        if not norm_q:
            return {
                "query": sanitized,
                "query_type": "empty",
                "results": [],
                "related": [],
                "total": 0,
                "hidden_by_filters": 0,
                "corrected_query": None,
                "exact_company_redirect": None,
                "match_notice": "Try letters, words, or a company number.",
                "page": 1,
                "has_more": False,
                **self._base_meta(),
            }

        if len(norm_q) < 2 and not is_company_number_query(sanitized):
            return {
                "query": sanitized,
                "query_type": "too_short",
                "results": [],
                "related": [],
                "total": 0,
                "hidden_by_filters": 0,
                "corrected_query": None,
                "exact_company_redirect": None,
                "match_notice": "Type at least 2 characters.",
                "page": 1,
                "has_more": False,
                **self._base_meta(),
            }

        if is_company_number_query(sanitized):
            resp = self._search_number(
                sanitized,
                states=state_filter,
                statuses=status_filter,
                industry=industry,
                date_from=date_from,
                date_to=date_to,
                cap_min=cap_min,
                cap_max=cap_max,
                page=page,
                page_size=page_size,
            )
            if was_truncated:
                resp["match_notice"] = "Search shortened to 150 characters and 10 words."
            return resp

        all_tokens = norm_q.split(" ")
        core_tokens = [t for t in all_tokens if t not in OPTIONAL_WORDS]
        if not core_tokens:
            return {
                "query": sanitized,
                "query_type": "generic",
                "results": [],
                "related": [],
                "total": 0,
                "hidden_by_filters": 0,
                "corrected_query": None,
                "exact_company_redirect": None,
                "match_notice": "Add a distinctive word from the company name.",
                "page": 1,
                "has_more": False,
                **self._base_meta(),
            }

        corrected, did_correct = correct_tokens(core_tokens, self.vocab, self.vocab_words)
        corrected_query: str | None = None
        if did_correct and not any(c.match_type == "unmatched" for c in corrected):
            corrected_query = " ".join(c.resolved for c in corrected)

        raw_no_suffix = " ".join(core_tokens)
        raw_compact = "".join(core_tokens)

        all_hits: list[tuple[float, float, int, tuple[int, str, int], dict[str, Any], str, str, list[str]]] = []

        for idx, rec in enumerate(self.records):
            best_eval = self._eval_field(
                rec, idx, "name", norm_q, raw_no_suffix, raw_compact, corrected, did_correct
            )
            best_field = "name"

            old_eval = self._eval_field(
                rec, idx, "old_name", norm_q, raw_no_suffix, raw_compact, corrected, did_correct
            )
            if old_eval is not None and (
                best_eval is None or (old_eval[0], old_eval[1], old_eval[2]) < (best_eval[0], best_eval[1], best_eval[2])
            ):
                best_eval = old_eval
                best_field = "old_name"

            if best_eval is not None:
                tier, neg_bm25, extra_words, reason, h_terms = best_eval
                all_hits.append(
                    (tier, neg_bm25, extra_words, self._tie_key(rec), rec, best_field, reason, h_terms)
                )

        all_hits.sort(key=lambda item: (item[0], item[1], item[2], item[3]))
        filtered_hits = [
            h
            for h in all_hits
            if self._matches_filters(
                h[4],
                states=state_filter,
                statuses=status_filter,
                industry=industry,
                date_from=date_from,
                date_to=date_to,
                cap_min=cap_min,
                cap_max=cap_max,
            )
        ]
        hidden = len(all_hits) - len(filtered_hits)

        start = (page - 1) * page_size
        end = start + page_size
        page_hits = filtered_hits[start:end]

        results = [
            self._public_record(
                h[4],
                matched_field=h[5],
                match_reason=h[6],
                highlight_terms=h[7],
            )
            for h in page_hits
        ]

        related: list[dict[str, Any]] = []
        if not skip_semantic and self.semantic.ready:
            direct_cins = {h[4]["company_number"] for h in filtered_hits}
            semantic_query = corrected_query or sanitized
            single_state = next(iter(state_filter)) if state_filter and len(state_filter) == 1 else None
            single_status = next(iter(status_filter)) if status_filter and len(status_filter) == 1 else None
            related_raw = self.semantic.search(
                query=semantic_query,
                state=single_state,
                status=single_status,
                exclude_cins=direct_cins,
                limit=6,
            )
            for hit in related_raw:
                rec = self.by_cin.get(hit["company_number"])
                if rec is None:
                    continue
                if not self._matches_filters(
                    rec,
                    states=state_filter,
                    statuses=status_filter,
                    industry=industry,
                    date_from=date_from,
                    date_to=date_to,
                    cap_min=cap_min,
                    cap_max=cap_max,
                ):
                    continue
                related.append(
                    self._public_record(
                        rec,
                        matched_field=hit["matched_field"],
                        match_reason="Related by meaning",
                        similarity=hit["similarity"],
                    )
                )

        match_notice = "Search shortened to 150 characters and 10 words." if was_truncated else None

        return {
            "query": sanitized,
            "query_type": "name",
            "results": results,
            "related": related,
            "total": len(filtered_hits),
            "hidden_by_filters": hidden,
            "corrected_query": corrected_query,
            "exact_company_redirect": None,
            "match_notice": match_notice,
            "page": page,
            "has_more": end < len(filtered_hits),
            **self._base_meta(),
        }
