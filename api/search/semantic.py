"""All ChromaDB code lives here.

Uses open-source ChromaDB with an in-memory EphemeralClient (no Chroma Cloud)
when `chromadb` is installed (e.g. local dev). On size-constrained serverless
deployments without `chromadb`, falls back cleanly to lexical-only search
(or direct NumPy + ONNX query embedding if a bundled model is present under
`api/_data/model/`).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

DEFAULT_SIMILARITY_CUTOFF = 0.42
COLLECTION_NAME = "companies_semantic"


class SemanticIndex:
    """In-memory ChromaDB vector index for related-by-meaning company search."""

    def __init__(self, cutoff: float = DEFAULT_SIMILARITY_CUTOFF) -> None:
        self.cutoff = cutoff
        self._client: Any = None
        self._collection: Any = None
        self._embed_fn: Any = None
        self._backend: str = "none"
        self.ready = False
        self.error: str | None = None

    def load(
        self,
        records: list[dict[str, Any]],
        embeddings_path: Path | None = None,
    ) -> bool:
        """Initialise ChromaDB EphemeralClient when available."""
        try:
            import chromadb
            from chromadb.utils import embedding_functions
        except Exception as exc:
            self.ready = False
            self._backend = "none"
            self.error = f"chromadb not installed in this runtime (lexical mode): {exc}"
            return False

        try:
            self._embed_fn = embedding_functions.DefaultEmbeddingFunction()
            self._client = chromadb.EphemeralClient()

            try:
                self._client.delete_collection(COLLECTION_NAME)
            except Exception:
                pass

            self._collection = self._client.create_collection(
                name=COLLECTION_NAME,
                metadata={"hnsw:space": "cosine"},
                embedding_function=None,
            )

            ids: list[str] = []
            documents: list[str] = []
            metadatas: list[dict[str, str]] = []

            for rec in records:
                cin = rec["company_number"]
                name_clean = rec.get("name_no_suffix") or rec["name"]
                ids.append(f"{cin}::name")
                documents.append(name_clean)
                metadatas.append(
                    {
                        "company_number": cin,
                        "field": "name",
                        "state": rec["state"],
                        "status": rec["status"],
                    }
                )
                old_clean = rec.get("old_name_no_suffix") or ""
                if old_clean:
                    ids.append(f"{cin}::old")
                    documents.append(old_clean)
                    metadatas.append(
                        {
                            "company_number": cin,
                            "field": "old_name",
                            "state": rec["state"],
                            "status": rec["status"],
                        }
                    )

            if not ids:
                self.ready = False
                return False

            if embeddings_path is not None and embeddings_path.exists():
                import numpy as np

                matrix = np.load(str(embeddings_path))
                if len(matrix) != len(ids):
                    raise ValueError(
                        f"embeddings row count ({len(matrix)}) != doc count ({len(ids)})"
                    )
                embeddings = matrix.astype(float).tolist()
            else:
                embeddings = [list(map(float, vec)) for vec in self._embed_fn(documents)]

            batch_size = 500
            for start in range(0, len(ids), batch_size):
                end = start + batch_size
                self._collection.add(
                    ids=ids[start:end],
                    documents=documents[start:end],
                    metadatas=metadatas[start:end],
                    embeddings=embeddings[start:end],
                )

            self._backend = "chromadb"
            self.ready = True
            self.error = None
            return True
        except Exception as exc:
            self.ready = False
            self._backend = "none"
            self.error = str(exc)
            return False

    def search(
        self,
        query: str,
        state: str | None = None,
        status: str | None = None,
        exclude_cins: set[str] | None = None,
        limit: int = 8,
    ) -> list[dict[str, Any]]:
        """Return related companies above the cosine similarity cut-off."""
        if not self.ready or self._collection is None or self._embed_fn is None:
            return []

        where_clauses: list[dict[str, str]] = []
        if state:
            where_clauses.append({"state": state})
        if status:
            where_clauses.append({"status": status})

        where: dict[str, Any] | None = None
        if len(where_clauses) == 1:
            where = where_clauses[0]
        elif len(where_clauses) > 1:
            where = {"$and": where_clauses}

        try:
            query_vec = [list(map(float, vec)) for vec in self._embed_fn([query])]
            raw = self._collection.query(
                query_embeddings=query_vec,
                n_results=max(limit * 3, 20),
                where=where,
                include=["metadatas", "distances"],
            )
        except Exception:
            return []

        metadatas = (raw.get("metadatas") or [[]])[0]
        distances = (raw.get("distances") or [[]])[0]
        exclude = exclude_cins or set()

        seen: set[str] = set()
        matches: list[dict[str, Any]] = []
        for meta, dist in zip(metadatas, distances):
            # Chroma cosine distance = 1 - cosine_similarity
            similarity = 1.0 - float(dist)
            if similarity < self.cutoff:
                continue
            cin = str(meta.get("company_number", ""))
            if not cin or cin in exclude or cin in seen:
                continue
            seen.add(cin)
            matches.append(
                {
                    "company_number": cin,
                    "similarity": round(similarity, 4),
                    "matched_field": str(meta.get("field", "name")),
                }
            )
            if len(matches) >= limit:
                break

        return matches
