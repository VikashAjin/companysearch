"""Pytest suite covering search rules from Revision 2 section 11.

Runs against the real api/_data/index.json once built; otherwise uses a small
representative fixture containing the documented edge-case rows so every rule
can be verified immediately before downloading companies.csv.
"""

from __future__ import annotations

from pathlib import Path
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from api.search.engine import CompanySearchEngine
from api.search.normalise import normalise_number_confusables, normalise_text, sanitize_query
from api.search.typos import damerau_levenshtein

DATA_DIR = ROOT / "api" / "_data"

FIXTURE_RECORDS = [
    {
        "company_number": "U63241UP2023PTC100000",
        "name": "Devgiri Agro Private Limited",
        "old_name": "",
        "state": "Uttar Pradesh",
        "incorporated": "2023-07-22",
        "status": "Active",
        "paid_up_capital_inr": 1000000,
    },
    {
        "company_number": "U63242UP2021PTC100001",
        "name": "Devgiri Agro Private Limited",
        "old_name": "",
        "state": "Uttar Pradesh",
        "incorporated": "2021-03-10",
        "status": "Strike Off",
        "paid_up_capital_inr": 500000,
    },
    {
        "company_number": "U91543WB1991PTC100411",
        "name": "Quillon Agro India Private Limited",
        "old_name": "Everline Foods Pvt Ltd",
        "state": "West Bengal",
        "incorporated": "1991-05-14",
        "status": "Active",
        "paid_up_capital_inr": 2500000,
    },
    {
        "company_number": "U33639UP1993PTC111097",
        "name": "Aarohan Steels Limited",
        "old_name": "Parvatiya Logistics Pvt Ltd",
        "state": "Uttar Pradesh",
        "incorporated": "1993-08-19",
        "status": "Active",
        "paid_up_capital_inr": 15000000,
    },
    {
        "company_number": "U75355DL2019PLC103562",
        "name": "Girnar Infra (India) Limited",
        "old_name": "",
        "state": "Delhi",
        "incorporated": "2019-11-02",
        "status": "Active",
        "paid_up_capital_inr": 50000000,
    },
    {
        "company_number": "U17111MH2018PTC120001",
        "name": "Chandika Textiles Private Limited",
        "old_name": "",
        "state": "Maharashtra",
        "incorporated": "2018-02-11",
        "status": "Active",
        "paid_up_capital_inr": 3000000,
    },
    {
        "company_number": "U17111MH2019PTC120002",
        "name": "Chandika Textiles India Private Limited",
        "old_name": "",
        "state": "Maharashtra",
        "incorporated": "2019-04-20",
        "status": "Active",
        "paid_up_capital_inr": 4000000,
    },
    {
        "company_number": "U60231KA2020PTC130001",
        "name": "Manthan Logistics Private Limited",
        "old_name": "",
        "state": "Karnataka",
        "incorporated": "2020-06-05",
        "status": "Active",
        "paid_up_capital_inr": 1200000,
    },
    {
        "company_number": "U27100GJ2017PTC140001",
        "name": "Vasundhra Steels Private Limited",
        "old_name": "",
        "state": "Gujarat",
        "incorporated": "2017-01-30",
        "status": "Active",
        "paid_up_capital_inr": 8000000,
    },
    {
        "company_number": "U45200TN2022PTC150001",
        "name": "Bluepeak Infra Private Limited",
        "old_name": "",
        "state": "Tamil Nadu",
        "incorporated": "2022-09-12",
        "status": "Active",
        "paid_up_capital_inr": 6000000,
    },
    {
        "company_number": "U85110DL2020PTC160001",
        "name": "Zephyrus Healthcare Private Limited",
        "old_name": "",
        "state": "Delhi",
        "incorporated": "2020-10-08",
        "status": "Active",
        "paid_up_capital_inr": 9500000,
    },
]


@pytest.fixture(scope="module")
def engine() -> CompanySearchEngine:
    if (DATA_DIR / "index.json").exists():
        return CompanySearchEngine.from_data_dir(DATA_DIR, enable_semantic=False)
    return CompanySearchEngine(FIXTURE_RECORDS, enable_semantic=False)


def test_normalise_rules() -> None:
    assert normalise_text("Girnar Infra (India) Pvt. Ltd.") == "girnar infra india private limited"
    assert normalise_text("A & B Foods") == "a and b foods"
    assert normalise_number_confusables("U63241UP2023PTC100O00") == "U63241UP2023PTC100000"


def test_damerau_levenshtein_transposition() -> None:
    assert damerau_levenshtein("helathcare", "healthcare") == 1
    assert damerau_levenshtein("logistcs", "logistics") == 1
    assert damerau_levenshtein("vasundhara", "vasundhra") == 1


def test_chandika_textile_without_india_first(engine: CompanySearchEngine) -> None:
    res = engine.search("chandika textile")
    assert res["total"] >= 2
    assert "India" not in res["results"][0]["name"]


def test_old_name_everline_foods(engine: CompanySearchEngine) -> None:
    res = engine.search("everline foods")
    cins = [r["company_number"] for r in res["results"]]
    assert "U91543WB1991PTC100411" in cins
    hit = next(r for r in res["results"] if r["company_number"] == "U91543WB1991PTC100411")
    assert hit["matched_field"] == "old_name"


def test_old_name_parvatiya_logistics(engine: CompanySearchEngine) -> None:
    res = engine.search("parvatiya logistics")
    cins = [r["company_number"] for r in res["results"]]
    assert "U33639UP1993PTC111097" in cins
    hit = next(r for r in res["results"] if r["company_number"] == "U33639UP1993PTC111097")
    assert hit["matched_field"] == "old_name"


def test_typo_manthan_logistcs(engine: CompanySearchEngine) -> None:
    res = engine.search("manthan logistcs")
    assert any("Manthan Logistics" in r["name"] for r in res["results"])
    assert res["corrected_query"] is not None


def test_spelling_vasundhara_steels(engine: CompanySearchEngine) -> None:
    res = engine.search("vasundhara steels")
    assert any("Vasundhra Steels" in r["name"] for r in res["results"])


def test_joined_words_blue_peak_infra(engine: CompanySearchEngine) -> None:
    res = engine.search("blue peak infra")
    assert any("Bluepeak Infra" in r["name"] for r in res["results"])


def test_girnar_infra_india_first(engine: CompanySearchEngine) -> None:
    res = engine.search("girnar infra (india)")
    assert res["results"][0]["company_number"] == "U75355DL2019PLC103562"


def test_transposition_zephyrus_helathcare(engine: CompanySearchEngine) -> None:
    res = engine.search("zephyrus helathcare")
    assert any("Zephyrus Healthcare" in r["name"] for r in res["results"])


def test_exact_number_with_spaces_and_hyphens(engine: CompanySearchEngine) -> None:
    res = engine.search("u63241 up2023-ptc100000")
    assert res["results"][0]["company_number"] == "U63241UP2023PTC100000"
    assert res["exact_company_redirect"] is not None
    assert "U63241UP2023PTC100000" in res["exact_company_redirect"]


def test_confusable_number_letter_o_for_zero(engine: CompanySearchEngine) -> None:
    res = engine.search("U63241UP2023PTC100O00")
    assert res["results"][0]["company_number"] == "U63241UP2023PTC100000"
    assert res["results"][0]["close_number"] is True
    assert res["exact_company_redirect"] is None


def test_partial_number_100411(engine: CompanySearchEngine) -> None:
    res = engine.search("100411")
    assert any(r["company_number"] == "U91543WB1991PTC100411" for r in res["results"])


def test_generic_words_only(engine: CompanySearchEngine) -> None:
    res = engine.search("private limited")
    assert res["total"] == 0
    assert res["query_type"] == "generic"
    assert res["match_notice"] is not None


def test_no_match_nonsense(engine: CompanySearchEngine) -> None:
    res = engine.search("zzqx holdings")
    assert res["total"] == 0
    assert res["related"] == []


def test_xss_input_is_plain_text(engine: CompanySearchEngine) -> None:
    res = engine.search("<script>alert(1)</script>")
    assert res["total"] == 0


def test_too_short_and_long_input(engine: CompanySearchEngine) -> None:
    short = engine.search("a")
    assert short["query_type"] == "too_short"

    long_q = " ".join(["word"] * 20)
    sanitized, truncated = sanitize_query(long_q)
    assert truncated is True
    assert len(sanitized.split()) == 10


def test_filters_and_hidden_count(engine: CompanySearchEngine) -> None:
    state_only = engine.search("devgiri agro", state="Uttar Pradesh")
    assert state_only["total"] >= 2

    both = engine.search("devgiri agro", state="Uttar Pradesh", status="Active")
    assert all(r["status"] == "Active" for r in both["results"])

    hiding_all = engine.search("devgiri agro", state="Delhi", status="Active")
    assert hiding_all["total"] == 0
    assert hiding_all["hidden_by_filters"] >= 2


def test_spelling_variants_normalise() -> None:
    assert normalise_text("Tech Center") == normalise_text("Tech Centre")
    assert normalise_text("Harborly Logistics") == normalise_text("Harbourly Logistics")
    assert normalise_text("Global Organization") == normalise_text("Global Organisation")


def test_autocomplete_suggest(engine: CompanySearchEngine) -> None:
    items = engine.suggest("cha", limit=6)
    assert len(items) >= 1
    assert len(items) <= 6
    assert any("Chandika" in item["name"] for item in items)


def test_advanced_filters_and_industry(engine: CompanySearchEngine) -> None:
    multi_state = engine.search("", states={"Delhi", "Maharashtra"})
    assert multi_state["total"] >= 1
    assert all(r["state"] in {"Delhi", "Maharashtra"} for r in multi_state["results"])

    ind = engine.search("", industry="Steels")
    assert ind["total"] >= 1
    assert all(r["industry"] == "Steels" for r in ind["results"])

    dated = engine.search("", date_from="2020-01-01", date_to="2024-12-31")
    assert all("2020-01-01" <= r["incorporated"] <= "2024-12-31" for r in dated["results"])

    capped = engine.search("", cap_min=1_000_000, cap_max=20_000_000)
    assert all(1_000_000 <= r["paid_up_capital_inr"] <= 20_000_000 for r in capped["results"])


def test_sortable_records_and_insights(engine: CompanySearchEngine) -> None:
    recs_desc = engine.get_records(sort_by="paid_up_capital_inr", sort_dir="desc")
    assert recs_desc["total"] == len(engine.records)
    caps = [r["paid_up_capital_inr"] for r in recs_desc["records"]]
    assert caps == sorted(caps, reverse=True)

    insights = engine.get_insights()
    assert insights["total_records"] == len(engine.records)
    assert sum(s["count"] for s in insights["states"]) == len(engine.records)
    assert len(insights["treemap"]) == len(engine.states)
    assert len(insights["industries"]) >= 1
