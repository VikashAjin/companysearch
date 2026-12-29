"""Build-time data validator and index generator.

Reads data/companies.csv, validates schema and uniqueness, writes:
  - api/_data/index.json
  - api/_data/embeddings.npy (when --skip-embeddings is not passed)
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from collections import Counter
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from api.search.normalise import (  # noqa: E402
    clean_company_number,
    compact_text,
    normalise_text,
    slugify_company_name,
    strip_legal_suffix,
    tokenise,
)

REQUIRED_COLUMNS = [
    "company_number",
    "name",
    "old_name",
    "state",
    "incorporated",
    "status",
    "paid_up_capital_inr",
]

ALLOWED_STATUSES = {"Active", "Strike Off", "Amalgamated", "Under Liquidation"}


def validate_and_load(csv_path: Path) -> tuple[list[dict[str, object]], dict[str, int]]:
    if not csv_path.exists():
        raise FileNotFoundError(
            f"Missing dataset at {csv_path}. Place companies.csv in data/companies.csv."
        )

    records: list[dict[str, object]] = []
    seen_cins: set[str] = set()
    vocab: Counter[str] = Counter()

    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        if reader.fieldnames is None:
            raise ValueError("CSV file has no header row.")
        missing_cols = [c for c in REQUIRED_COLUMNS if c not in reader.fieldnames]
        if missing_cols:
            raise ValueError(f"CSV is missing required columns: {missing_cols}")

        for line_no, row in enumerate(reader, start=2):
            cin = clean_company_number(row["company_number"])
            if not cin:
                raise ValueError(f"Line {line_no}: empty company_number")
            if cin in seen_cins:
                raise ValueError(f"Line {line_no}: duplicate company_number {cin}")
            seen_cins.add(cin)

            name = (row["name"] or "").strip()
            if not name:
                raise ValueError(f"Line {line_no}: empty company name for {cin}")

            old_name = (row["old_name"] or "").strip()
            state = (row["state"] or "").strip()
            if not state:
                raise ValueError(f"Line {line_no}: empty state for {cin}")

            incorporated = (row["incorporated"] or "").strip()
            try:
                date.fromisoformat(incorporated)
            except ValueError as exc:
                raise ValueError(
                    f"Line {line_no}: invalid incorporated date '{incorporated}' for {cin}"
                ) from exc

            status = (row["status"] or "").strip()
            if status not in ALLOWED_STATUSES:
                raise ValueError(
                    f"Line {line_no}: unexpected status '{status}' for {cin}"
                )

            try:
                capital = int(float((row["paid_up_capital_inr"] or "0").strip()))
            except ValueError as exc:
                raise ValueError(
                    f"Line {line_no}: invalid paid_up_capital_inr for {cin}"
                ) from exc

            name_tokens = tokenise(name, drop_optional=True)
            old_tokens = tokenise(old_name, drop_optional=True)
            for tok in name_tokens:
                vocab[tok] += 1
            for tok in old_tokens:
                vocab[tok] += 1

            records.append(
                {
                    "company_number": cin,
                    "name": name,
                    "old_name": old_name,
                    "state": state,
                    "incorporated": incorporated,
                    "status": status,
                    "paid_up_capital_inr": capital,
                    "slug": slugify_company_name(name),
                    "norm_name": normalise_text(name),
                    "norm_old_name": normalise_text(old_name),
                    "name_no_suffix": strip_legal_suffix(name),
                    "old_name_no_suffix": strip_legal_suffix(old_name),
                    "compact_name": compact_text(name),
                    "compact_old_name": compact_text(old_name),
                    "name_tokens": name_tokens,
                    "old_name_tokens": old_tokens,
                }
            )

    return records, dict(sorted(vocab.items()))


def build_embeddings(records: list[dict[str, object]], out_path: Path) -> int:
    import numpy as np
    from chromadb.utils import embedding_functions

    embed_fn = embedding_functions.DefaultEmbeddingFunction()
    documents: list[str] = []
    for rec in records:
        documents.append(str(rec.get("name_no_suffix") or rec["name"]))
        old_clean = str(rec.get("old_name_no_suffix") or "")
        if old_clean:
            documents.append(old_clean)

    vectors = []
    batch_size = 128
    for start in range(0, len(documents), batch_size):
        batch = documents[start : start + batch_size]
        vectors.extend(embed_fn(batch))

    matrix = np.asarray(vectors, dtype=np.float32)
    np.save(str(out_path), matrix)
    return len(documents)


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate companies.csv and build search index.")
    parser.add_argument(
        "--csv",
        type=Path,
        default=ROOT / "data" / "companies.csv",
        help="Path to companies.csv",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=ROOT / "api" / "_data",
        help="Output directory for index.json and embeddings.npy",
    )
    parser.add_argument(
        "--skip-embeddings",
        action="store_true",
        help="Only generate index.json without computing MiniLM embeddings.",
    )
    args = parser.parse_args()

    records, vocab = validate_and_load(args.csv)
    args.out.mkdir(parents=True, exist_ok=True)

    index_path = args.out / "index.json"
    payload = {
        "count": len(records),
        "states": sorted({str(r["state"]) for r in records}),
        "statuses": sorted({str(r["status"]) for r in records}),
        "vocab": vocab,
        "records": records,
    }
    index_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {len(records)} records ({len(vocab)} unique words) to {index_path}")

    if not args.skip_embeddings:
        emb_path = args.out / "embeddings.npy"
        doc_count = build_embeddings(records, emb_path)
        print(f"Wrote {doc_count} MiniLM embeddings to {emb_path}")


if __name__ == "__main__":
    main()
