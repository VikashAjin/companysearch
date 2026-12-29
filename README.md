# Company search

Search over the made-up company dataset by current name, old name, or company number, with typo correction, BM25 keyword ranking, and ChromaDB semantic matching.

## Project structure

- `data/companies.csv` — source CSV dataset (place downloaded file here)
- `scripts/build_index.py` — validates CSV and generates `api/_data/index.json` + `api/_data/embeddings.npy`
- `api/index.py` — FastAPI routes (`/api/health`, `/api/search`, `/api/company/{cin}`)
- `api/search/` — `normalise.py`, `typos.py`, `bm25.py`, `semantic.py` (all ChromaDB code), `engine.py`
- `web/` — Vite + TypeScript frontend
- `tests/test_search.py` — pytest suite covering search rules and filters

## Setup and run locally

1. Place `companies.csv` at `data/companies.csv`.
2. Build the search index and MiniLM embeddings:

   ```powershell
   python scripts/build_index.py
   ```

   To generate only the lexical index without embeddings:

   ```powershell
   python scripts/build_index.py --skip-embeddings
   ```

3. Run tests:

   ```powershell
   pytest
   ```

4. Start the backend:

   ```powershell
   uvicorn api.index:app --reload
   ```

5. Start the frontend (in a second terminal):

   ```powershell
   cd web
   npm install
   npm run dev
   ```

## Search pipeline

1. **Company number lookup**: exact, partial, and close match (O/0 and I/1 corrected and marked to verify). Numbers skip BM25 and semantic matching.
2. **Typo correction**: Damerau-Levenshtein distance against unique words in all company names (0 edits for 1–3 chars, 1 for 4–7, 2 for 8+), plus joining adjacent words (`blue peak` → `bluepeak`).
3. **BM25**: separate indices for current name (weight `1.0`) and old name (weight `0.9`), with `k1 = 1.2`, `b = 0.3`. Words from current and old names are never mixed.
4. **Semantic matching**: open-source ChromaDB in memory (`EphemeralClient`) with precomputed `all-MiniLM-L6-v2` embeddings and a cosine similarity cut-off, shown separately under **Related by meaning**.
5. **Tie-breaks**: Active first, name A–Z, newer incorporation date.

## Deploy on Vercel

1. Push this repo to GitHub (public).
2. Import the repo in Vercel (`vercel.json` is preconfigured for `web/dist` and `api/index.py`).
3. Verify `/api/health` returns `loaded: true` and `semantic_ready: true` on the live link.

## Out of scope for phase 1

- Autocomplete dropdown
- Sortable all-records table
- American/British spelling-variant dictionary
