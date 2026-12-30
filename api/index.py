"""FastAPI entrypoint for company search (local dev and Vercel serverless)."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware

from api.search.engine import CompanySearchEngine

DATA_DIR = Path(__file__).resolve().parent / "_data"

app = FastAPI(title="Company Search API", version="2.0.0")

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


def _parse_csv_set(raw: str | None) -> set[str] | None:
    if not raw or not raw.strip():
        return None
    items = {part.strip() for part in raw.split(",") if part.strip()}
    return items or None


def _require_engine() -> CompanySearchEngine:
    try:
        return get_engine()
    except FileNotFoundError:
        raise HTTPException(
            status_code=503,
            detail="Search index is not built yet. Run scripts/build_index.py first.",
        )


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
            "industries": engine.industries,
            "bounds": engine.bounds,
        }
    except FileNotFoundError as exc:
        return {
            "status": "missing_index",
            "loaded": False,
            "count": 0,
            "semantic_ready": False,
            "error": str(exc),
        }


@app.get("/api/suggest")
def suggest(
    response: Response,
    q: str = Query(default="", max_length=150),
    limit: int = Query(default=6, ge=1, le=10),
) -> dict[str, object]:
    engine = _require_engine()
    response.headers["Cache-Control"] = "public, s-maxage=3600, stale-while-revalidate=86400"
    return {"query": q, "suggestions": engine.suggest(q, limit=limit)}


@app.get("/api/search")
def search(
    response: Response,
    q: str = Query(default="", max_length=500),
    state: str | None = Query(default=None),
    status: str | None = Query(default=None),
    states: str | None = Query(default=None),
    statuses: str | None = Query(default=None),
    industry: str | None = Query(default=None),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    cap_min: int | None = Query(default=None, ge=0),
    cap_max: int | None = Query(default=None, ge=0),
    page: int = Query(default=1, ge=1, le=100),
) -> dict[str, object]:
    engine = _require_engine()

    clean_states = _parse_csv_set(states) or set()
    if state and state.strip():
        clean_states.add(state.strip())
    clean_statuses = _parse_csv_set(statuses) or set()
    if status and status.strip():
        clean_statuses.add(status.strip())

    for st in clean_states:
        if st not in engine.states:
            raise HTTPException(status_code=400, detail=f"Unknown state filter: {st}")
    for su in clean_statuses:
        if su not in engine.statuses:
            raise HTTPException(status_code=400, detail=f"Unknown status filter: {su}")

    clean_industry = industry.strip() if industry and industry.strip() else None
    if clean_industry and clean_industry not in engine.industries:
        raise HTTPException(status_code=400, detail=f"Unknown industry filter: {clean_industry}")

    response.headers["Cache-Control"] = "public, s-maxage=3600, stale-while-revalidate=86400"
    return engine.search(
        raw_query=q,
        states=clean_states or None,
        statuses=clean_statuses or None,
        industry=clean_industry,
        date_from=date_from.strip() if date_from and date_from.strip() else None,
        date_to=date_to.strip() if date_to and date_to.strip() else None,
        cap_min=cap_min,
        cap_max=cap_max,
        page=page,
    )


@app.get("/api/records")
def records(
    response: Response,
    q: str = Query(default="", max_length=500),
    states: str | None = Query(default=None),
    statuses: str | None = Query(default=None),
    industry: str | None = Query(default=None),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    cap_min: int | None = Query(default=None, ge=0),
    cap_max: int | None = Query(default=None, ge=0),
    sort_by: str = Query(default="name"),
    sort_dir: str = Query(default="asc"),
) -> dict[str, object]:
    engine = _require_engine()
    clean_states = _parse_csv_set(states)
    clean_statuses = _parse_csv_set(statuses)
    clean_industry = industry.strip() if industry and industry.strip() else None

    response.headers["Cache-Control"] = "public, s-maxage=3600, stale-while-revalidate=86400"
    return engine.get_records(
        raw_query=q,
        states=clean_states,
        statuses=clean_statuses,
        industry=clean_industry,
        date_from=date_from.strip() if date_from and date_from.strip() else None,
        date_to=date_to.strip() if date_to and date_to.strip() else None,
        cap_min=cap_min,
        cap_max=cap_max,
        sort_by=sort_by,
        sort_dir=sort_dir,
    )


@app.get("/api/insights")
def insights(response: Response) -> dict[str, object]:
    engine = _require_engine()
    response.headers["Cache-Control"] = "public, s-maxage=3600, stale-while-revalidate=86400"
    return engine.get_insights()


@app.get("/api/company/{cin}")
def company_detail(cin: str, response: Response) -> dict[str, object]:
    engine = _require_engine()
    result = engine.get_company(cin)
    if result is None:
        raise HTTPException(status_code=404, detail="Company not found")

    response.headers["Cache-Control"] = "public, s-maxage=3600, stale-while-revalidate=86400"
    return result
