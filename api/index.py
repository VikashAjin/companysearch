"""FastAPI entrypoint for company search (local dev and Vercel serverless)."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware

from api.search.engine import CompanySearchEngine

DATA_DIR = Path(__file__).resolve().parent / "_data"

app = FastAPI(title="Company Search API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET"],
    allow_headers=["*"],
)


@lru_cache(maxsize=1)
def get_engine() -> CompanySearchEngine:
    enable_semantic = os.environ.get("DISABLE_SEMANTIC", "0") != "1"
    return CompanySearchEngine.from_data_dir(DATA_DIR, enable_semantic=enable_semantic)


@app.get("/api/health")
def health() -> dict[str, object]:
    try:
        engine = get_engine()
        return {
            "status": "ok",
            "loaded": True,
            "count": len(engine.records),
            "semantic_ready": engine.semantic.ready,
            "semantic_error": engine.semantic.error,
            "states": engine.states,
            "statuses": engine.statuses,
        }
    except FileNotFoundError as exc:
        return {
            "status": "missing_index",
            "loaded": False,
            "count": 0,
            "semantic_ready": False,
            "error": str(exc),
        }


@app.get("/api/search")
def search(
    response: Response,
    q: str = Query(default="", max_length=500),
    state: str | None = Query(default=None),
    status: str | None = Query(default=None),
    page: int = Query(default=1, ge=1, le=100),
) -> dict[str, object]:
    try:
        engine = get_engine()
    except FileNotFoundError:
        raise HTTPException(
            status_code=503,
            detail="Search index is not built yet. Run scripts/build_index.py first.",
        )

    clean_state = state.strip() if state and state.strip() else None
    clean_status = status.strip() if status and status.strip() else None

    if clean_state and clean_state not in engine.states:
        raise HTTPException(status_code=400, detail=f"Unknown state filter: {clean_state}")
    if clean_status and clean_status not in engine.statuses:
        raise HTTPException(status_code=400, detail=f"Unknown status filter: {clean_status}")

    response.headers["Cache-Control"] = "public, s-maxage=3600, stale-while-revalidate=86400"
    return engine.search(raw_query=q, state=clean_state, status=clean_status, page=page)


@app.get("/api/company/{cin}")
def company_detail(cin: str, response: Response) -> dict[str, object]:
    try:
        engine = get_engine()
    except FileNotFoundError:
        raise HTTPException(
            status_code=503,
            detail="Search index is not built yet. Run scripts/build_index.py first.",
        )

    result = engine.get_company(cin)
    if result is None:
        raise HTTPException(status_code=404, detail="Company not found")

    response.headers["Cache-Control"] = "public, s-maxage=3600, stale-while-revalidate=86400"
    return result
