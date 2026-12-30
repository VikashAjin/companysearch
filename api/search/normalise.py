"""Text normalisation, spelling variants, industry inference, and CIN helpers.

Shared between build-time indexing and runtime search so data and queries
follow identical rules.
"""

from __future__ import annotations

import re
import unicodedata

MAX_QUERY_CHARS = 150
MAX_QUERY_WORDS = 10

OPTIONAL_WORDS: frozenset[str] = frozenset({"private", "limited"})

_ABBREV_MAP: dict[str, str] = {
    "pvt": "private",
    "ltd": "limited",
}

# American / British and common spelling variants normalised identically
# for both indexed company names and incoming search queries.
SPELLING_VARIANTS: dict[str, str] = {
    "center": "centre",
    "centers": "centres",
    "organization": "organisation",
    "organizations": "organisations",
    "color": "colour",
    "colors": "colours",
    "flavor": "flavour",
    "harbor": "harbour",
    "harborly": "harbourly",
    "fiber": "fibre",
    "modeling": "modelling",
    "catalog": "catalogue",
    "defense": "defence",
    "program": "programme",
    "aluminum": "aluminium",
    "analyzer": "analyser",
    "favor": "favour",
    "labor": "labour",
    "honor": "honour",
    "realize": "realise",
    "authorize": "authorise",
    "capitalize": "capitalise",
    "logistic": "logistics",
    "textile": "textiles",
    "chemical": "chemicals",
    "electrical": "electricals",
    "steel": "steels",
    "food": "foods",
}

# Deterministic industry mapping derived strictly from sector keywords
# present in the company names dataset.
_INDUSTRY_KEYWORDS: list[tuple[str, str]] = [
    ("agro", "Agro"),
    ("chemicals", "Chemicals"),
    ("electricals", "Electricals"),
    ("foods", "Foods"),
    ("healthcare", "Healthcare"),
    ("infra", "Infra"),
    ("logistics", "Logistics"),
    ("packaging", "Packaging"),
    ("software", "Software"),
    ("steels", "Steels"),
    ("textiles", "Textiles"),
    ("trading", "Trading"),
]

_PUNCT_RE = re.compile(r"[^\w\s]", flags=re.UNICODE)
_SPACE_RE = re.compile(r"\s+")
_NUM_STRIP_RE = re.compile(r"[\s\-]+")
_CIN_LIKE_RE = re.compile(r"^U\d", flags=re.IGNORECASE)
_DIGITS_ONLY_RE = re.compile(r"^\d{4,}$")
_SLUG_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")


def strip_accents(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def sanitize_query(raw: str) -> tuple[str, bool]:
    """Clamp query to MAX_QUERY_CHARS and MAX_QUERY_WORDS.

    Returns (sanitized_text, was_truncated).
    """
    text = raw.strip()
    was_truncated = False

    if len(text) > MAX_QUERY_CHARS:
        text = text[:MAX_QUERY_CHARS]
        was_truncated = True

    words = text.split()
    if len(words) > MAX_QUERY_WORDS:
        text = " ".join(words[:MAX_QUERY_WORDS])
        was_truncated = True

    return text, was_truncated


def normalise_text(text: str) -> str:
    """Apply standard normalisation to company names and user queries.

    1. Lowercase and strip accents.
    2. Turn '&' into 'and'.
    3. Turn punctuation into spaces and collapse repeated spaces.
    4. Expand 'pvt'/'ltd' and canonicalise spelling variants.
    """
    if not text:
        return ""
    value = strip_accents(text).lower()
    value = value.replace("&", " and ")
    value = value.replace("_", " ")
    value = _PUNCT_RE.sub(" ", value)
    value = _SPACE_RE.sub(" ", value).strip()
    if not value:
        return ""

    tokens = []
    for tok in value.split(" "):
        tok = _ABBREV_MAP.get(tok, tok)
        tok = SPELLING_VARIANTS.get(tok, tok)
        tokens.append(tok)
    return " ".join(tokens)


def infer_industry(name: str) -> str:
    """Derive sector label from sector words actually present in the company name."""
    norm = normalise_text(name)
    token_set = set(norm.split(" ")) if norm else set()
    for keyword, label in _INDUSTRY_KEYWORDS:
        if keyword in token_set:
            return label
    return "Other"


def tokenise(text: str, drop_optional: bool = False) -> list[str]:
    norm = normalise_text(text)
    if not norm:
        return []
    tokens = norm.split(" ")
    if drop_optional:
        return [tok for tok in tokens if tok not in OPTIONAL_WORDS]
    return tokens


def strip_legal_suffix(text: str) -> str:
    """Return normalised text with optional legal suffix words removed."""
    return " ".join(tokenise(text, drop_optional=True))


def compact_text(text: str) -> str:
    """Remove spaces after removing optional legal suffix words."""
    return "".join(tokenise(text, drop_optional=True))


def clean_company_number(raw: str) -> str:
    """Remove spaces and hyphens and uppercase a candidate company number."""
    return _NUM_STRIP_RE.sub("", raw.strip()).upper()


def is_company_number_query(raw: str) -> bool:
    """Return True if the query looks like a CIN or numeric fragment.

    Matches strings starting with 'U' + digit, or 4+ digits only,
    ignoring spaces and hyphens.
    """
    cleaned = clean_company_number(raw)
    if not cleaned:
        return False
    return bool(_CIN_LIKE_RE.match(cleaned) or _DIGITS_ONLY_RE.match(cleaned))


def normalise_number_confusables(cleaned: str) -> str:
    """Map O->0 and I->1 in digit positions of a CIN-shaped string."""
    if not cleaned:
        return ""
    if cleaned.isdigit():
        return cleaned

    chars = list(cleaned.upper())
    n = len(chars)
    if n >= 2 and chars[0] in ("U", "L"):
        digit_indices = set(range(1, min(6, n))) | set(range(8, min(12, n))) | set(range(15, min(21, n)))
        for idx in digit_indices:
            if chars[idx] == "O":
                chars[idx] = "0"
            elif chars[idx] == "I":
                chars[idx] = "1"
        return "".join(chars)

    return cleaned.replace("O", "0").replace("I", "1")


def slugify_company_name(name: str) -> str:
    value = strip_accents(name).lower()
    value = value.replace("&", " and ")
    value = _SLUG_NON_ALNUM_RE.sub("-", value).strip("-")
    return value or "company"
