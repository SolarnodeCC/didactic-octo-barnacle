#!/usr/bin/env python3
"""Check the golden sets under agents/*/evals (REQ-TEST-005, REQ-TEST-006).

Paths in analysis entries are relative to agents/analysis/evals; paths in triage and extraction entries are relative to agents/extraction/evals;
paths in market entries are relative to agents/market/evals, whose searches name manifests in agents/market/evals/recordings (ADR 0129);
paths in Startup Generator entries are relative to agents/startup/evals (ADR 0138).

Checks references, verbatim extraction quotes, the triage rule, range widths, enums, and the coverage of
the eight target industries. It reads files only and never calls a model.

An entry the owner has confirmed carries `confirmedBy` (the owner's handle) and `confirmedOn` (an
ISO date), REQ-TEST-005 AC2 and ADR 0072. The fields are optional; the script checks their form and
prints, per step, how many entries are confirmed (ADR 0143). An unconfirmed entry is not an error.
"""
from __future__ import annotations

import datetime
import json
import re
import sys
import unicodedata
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / "agents/extraction/evals"
ANA = ROOT / "agents/analysis/evals"
MKT = ROOT / "agents/market/evals"
SUP = ROOT / "agents/startup/evals"
RECORDING_ID = re.compile(r"^rec-\d{4}$")
INDUSTRIES = [
    "automotive", "aerospace-defense", "consumer-retail", "energy-utilities",
    "banking", "insurance", "public-sector", "life-sciences",
]
EXTRACTION_INDUSTRIES = INDUSTRIES + ["other"]
MATURITY = {"theoretical", "lab-result", "prototype", "field-tested"}
EFFORT = {"S", "M", "L", "XL"}
SIGNALS = ["namedParty", "statedHarm", "trigger", "existingAlternative", "adoptable"]
ACCEPT_SCORE_CUT = 0.55  # triage.accept_score_cut, docs/kt/agents/triage.md
MIN_ENTRIES = 20
MIN_EMPTY_EXTRACTIONS = 3
MAX_SAM_RATIO = 100  # one order of magnitude either way of the estimate (ADR 0129)
MAX_CAGR_WIDTH = 20
OPPORTUNITY_TYPES = {"saas", "ai-solution", "enterprise-software", "digital-service"}
BUSINESS_MODELS = {"subscription", "usage-based", "license", "services", "marketplace"}
STARTUP_REFS = {
    "researchAnalystRef": "research-analyst",
    "problemDiscoveryRef": "problem-discovery",
    "relevanceRef": "relevance",
    "marketAnalysisRef": "market-analysis",
    "competitionRef": "competition",
}

OWNER = "@SolarnodeCC"  # the owner who confirms entries (ADR 0072, .github/CODEOWNERS)

errors: list[str] = []
confirmed: dict[str, list[int]] = {}  # step -> [confirmed entries, entries]


def err(path: Path, message: str) -> None:
    errors.append(f"{path.relative_to(ROOT)}: {message}")


def load(path: Path):
    try:
        return yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        err(path, f"invalid YAML: {exc}")
        return None


def fixture_text(path: Path, fixture: Path) -> str | None:
    if not fixture.is_file():
        err(path, f"fixture not found: {fixture.relative_to(ROOT) if ROOT in fixture.parents else fixture}")
        return None
    data = json.loads(fixture.read_text(encoding="utf-8"))
    return f"{data.get('title', '')} {data.get('summary', '')}"


# The same rules as cleanLatexMarkup in packages/models/src/latex.ts (ADR 0089): the extraction
# step reads and quotes the title and abstract without LaTeX markup, so its labels do too.
LATEX_FORMATTING = re.compile(
    r"\\(?:text(?:it|bf|tt|sc|rm|sf|up|sl)?|emph|math(?:rm|bf|it|tt|sf)|underline|url)\{([^{}]*)\}"
)
LATEX_INLINE_MATH = re.compile(r"(?<!\\)\$([^$\n]{1,80})(?<!\\)\$")
LATEX_PROSE_WORD = re.compile(r"(?<![\\A-Za-z])[A-Za-z]{3,}(?![A-Za-z])")
LATEX_SYMBOLS = {
    "times": "×", "approx": "≈", "sim": "~", "leq": "≤", "le": "≤", "geq": "≥", "ge": "≥",
    "neq": "≠", "pm": "±", "cdot": "·", "ldots": "...", "dots": "...",
}


# The same rules as normalizeForQuote in packages/models/src/quote.ts (ADR 0064): a quote is
# verbatim when it occurs in the text after both are normalised. The shared cases in
# packages/models/test-fixtures/quote-normalisation.json keep the two equal.
SINGLE_QUOTES = set("\u2018\u2019\u201a\u201b\u2032\u2035")
DOUBLE_QUOTES = set("\u201c\u201d\u201e\u201f\u2033\u2036")
DASHES = set("\u2010\u2011\u2012\u2013\u2014\u2212")
REMOVED = set("\u00ad\u200b\u200c\u200d\u2060\ufeff")
WHITESPACE = set(
    "\t\n\u000b\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006"
    "\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000"
)
KEPT = {"\u2026"}


def normalize_for_quote(text: str) -> str:
    out: list[str] = []
    clusters: list[str] = []
    for char in text:
        if clusters and unicodedata.category(char).startswith("M"):
            clusters[-1] += char
        else:
            clusters.append(char)
    for cluster in clusters:
        normalised = cluster if cluster in KEPT else unicodedata.normalize("NFKC", cluster)
        for char in normalised:
            if char in REMOVED:
                continue
            if char in WHITESPACE:
                if out and out[-1] != " ":
                    out.append(" ")
                continue
            if char in SINGLE_QUOTES:
                char = "'"
            elif char in DOUBLE_QUOTES:
                char = '"'
            elif char in DASHES:
                char = "-"
            out.append(char)
    return "".join(out).rstrip(" ")


def quote_occurs(text: str, quote: str) -> bool:
    needle = normalize_for_quote(quote)
    return needle != "" and needle in normalize_for_quote(text)


def clean_latex(text: str) -> str:
    previous = None
    while previous != text:
        previous, text = text, LATEX_FORMATTING.sub(r"\1", text)
    text = LATEX_INLINE_MATH.sub(
        lambda m: m.group(0) if LATEX_PROSE_WORD.search(m.group(1)) else m.group(1), text
    )
    text = re.sub(r"\\([A-Za-z]+)(?![A-Za-z])", lambda m: LATEX_SYMBOLS.get(m.group(1), m.group(0)), text)
    text = re.sub(r"([\^_])\{([^{}]*)\}", r"\1\2", text)
    return re.sub(r"\\([%&$#_{}])", r"\1", text)


def check_id(path: Path, entry: dict) -> None:
    if entry.get("id") != path.stem:
        err(path, f"id {entry.get('id')!r} does not match the file name")
    check_confirmed(path, entry)


def check_confirmed(path: Path, entry: dict) -> None:
    """Counts the entry per step and checks `confirmedBy` and `confirmedOn` when present."""
    counts = confirmed.setdefault(path.parent.name, [0, 0])
    counts[1] += 1
    by, on = entry.get("confirmedBy"), entry.get("confirmedOn")
    if by is None and on is None:
        return
    if by != OWNER:
        err(path, f"confirmedBy must be {OWNER} (ADR 0072), not {by!r}")
        return
    if isinstance(on, str):
        try:
            on = datetime.date.fromisoformat(on)
        except ValueError:
            on = None
    if not isinstance(on, datetime.date):
        err(path, "confirmedOn must be an ISO date such as 2026-12-06")
        return
    counts[0] += 1


def check_range(path: Path, name: str, value, low: int, high: int, width: int) -> None:
    ok = isinstance(value, list) and len(value) == 2 and all(isinstance(v, int) for v in value)
    if not ok:
        err(path, f"{name} must be a list of two integers")
        return
    if not (low <= value[0] <= value[1] <= high):
        err(path, f"{name} {value} is outside {low}..{high} or reversed")
    elif value[1] - value[0] > width:
        err(path, f"{name} {value} is wider than {width}")


def triage() -> dict[str, dict]:
    accepted: dict[str, dict] = {}
    industries: dict[str, int] = {}
    files = sorted((EXT / "triage").glob("gs-triage-*.yaml"))
    for path in files:
        entry = load(path)
        if not isinstance(entry, dict):
            continue
        check_id(path, entry)
        # Every triage entry carries an industry for the per-industry eval report (REQ-TEST-007).
        industry = entry.get("industry")
        if industry is None:
            err(path, "industry is missing")
        elif industry not in EXTRACTION_INDUSTRIES:
            err(path, f"industry {industry!r} is not one of the eight industries or 'other'")
        else:
            industries[industry] = industries.get(industry, 0) + 1
        fixture = (EXT / entry["publicationFixture"]).resolve()
        text = fixture_text(path, fixture)
        signals = entry["expected"]["signals"]
        if set(signals) != set(SIGNALS):
            err(path, "signals must be exactly " + ", ".join(SIGNALS))
            continue
        score = sum(1 for s in SIGNALS if signals[s]) / 5
        expect = bool(signals["namedParty"] and signals["statedHarm"] and score >= ACCEPT_SCORE_CUT)
        if entry["expected"]["accepted"] != expect:
            err(path, f"accepted is {entry['expected']['accepted']} but the signals give {expect}")
        if entry["expected"]["reason"] != ("accepted" if expect else "low-score"):
            err(path, "reason does not follow from accepted")
        for name in SIGNALS:
            basis = str(entry.get("basis", {}).get(name, ""))
            if signals[name]:
                if basis.startswith("none") or not basis:
                    err(path, f"{name} is true but its basis is empty or 'none'")
            elif not basis.startswith("none"):
                err(path, f"{name} is false but its basis does not start with 'none'")
        if expect:
            accepted[fixture.name] = entry
    if len(files) < MIN_ENTRIES:
        err(EXT / "triage", f"{len(files)} entries, minimum {MIN_ENTRIES}")
    for industry in INDUSTRIES:
        if industries.get(industry, 0) < 1:
            err(EXT / "triage", f"no triage entry for industry {industry}")
    return accepted


def extraction(accepted: dict[str, dict]) -> dict[str, tuple[Path, list]]:
    candidates: dict[str, tuple[Path, list]] = {}
    files = sorted((EXT / "extraction").glob("gs-extraction-*.yaml"))
    seen_fixtures: set[str] = set()
    empties = 0
    industries: dict[str, int] = {}
    for path in files:
        entry = load(path)
        if not isinstance(entry, dict):
            continue
        check_id(path, entry)
        fixture = (EXT / entry["publicationFixture"]).resolve()
        raw = fixture_text(path, fixture)
        text = clean_latex(raw) if raw is not None else None
        seen_fixtures.add(fixture.name)
        if fixture.name not in accepted:
            err(path, "its publication has no accepted triage entry")
        industry = entry.get("industry")
        if industry not in EXTRACTION_INDUSTRIES:
            err(path, f"industry {industry!r} is not one of the eight industries or 'other'")
        industries[industry] = industries.get(industry, 0) + 1
        cands = entry["expected"]["candidates"]
        if not cands:
            empties += 1
            if not entry["expected"].get("reason"):
                err(path, "an empty candidate list needs a reason")
        for i, cand in enumerate(cands):
            for key in ("evidenceQuote", "customerQuote", "whyNowQuote", "alternativeQuote"):
                quote = cand.get(key)
                if quote is not None and text is not None and not quote_occurs(text, quote):
                    err(path, f"candidate {i}: {key} is not verbatim in the fixture without LaTeX markup, after quote normalisation")
            for key in ("finding", "evidenceQuote", "customer", "customerQuote"):
                if not cand.get(key):
                    err(path, f"candidate {i}: {key} is missing")
            if "optional" in cand and not isinstance(cand["optional"], bool):
                err(path, f"candidate {i}: optional must be true or false (ADR 0067)")
            if (cand.get("whyNow") is None) != (cand.get("whyNowQuote") is None):
                err(path, f"candidate {i}: whyNow and whyNowQuote must both be set or both be null")
            if (cand.get("currentAlternative") is None) != (cand.get("alternativeQuote") is None):
                err(path, f"candidate {i}: currentAlternative and alternativeQuote must both be set or both be null")
        candidates[path.name] = (path, cands)
    for name in accepted:
        if name not in seen_fixtures:
            err(EXT / "extraction", f"accepted triage publication {name} has no extraction entry")
    if len(files) < MIN_ENTRIES:
        err(EXT / "extraction", f"{len(files)} entries, minimum {MIN_ENTRIES}")
    if empties < MIN_EMPTY_EXTRACTIONS:
        err(EXT / "extraction", f"{empties} entries without candidate, minimum {MIN_EMPTY_EXTRACTIONS}")
    for industry in INDUSTRIES:
        if industries.get(industry, 0) < 1:
            err(EXT / "extraction", f"no extraction entry for industry {industry}")
    return candidates


def resolve_candidate(path: Path, entry: dict, candidates: dict[str, tuple[Path, list]]) -> None:
    ref = str(entry.get("candidateRef", ""))
    file_part, _, index = ref.partition("#")
    name = Path(file_part).name
    if name not in candidates or not index.isdigit() or int(index) >= len(candidates[name][1]):
        err(path, f"candidateRef {ref!r} does not point to a candidate")
    elif (ANA / file_part).resolve() != candidates[name][0].resolve():
        err(path, f"candidateRef {ref!r} does not resolve to the extraction entry")


def analysis(candidates: dict[str, tuple[Path, list]]) -> None:
    sets = {
        "research-analyst": {}, "problem-discovery": {}, "relevance": {},
    }
    industries = {k: set() for k in sets}
    for kind in sets:
        files = sorted((ANA / kind).glob(f"gs-{kind}-*.yaml"))
        for path in files:
            entry = load(path)
            if not isinstance(entry, dict):
                continue
            check_id(path, entry)
            sets[kind][path.name] = entry
            if not (ANA / entry["publicationFixture"]).resolve().is_file():
                err(path, "publicationFixture not found")
            resolve_candidate(path, entry, candidates)
            exp = entry["expected"]
            if kind == "research-analyst":
                check_range(path, "noveltyRange", exp.get("noveltyRange"), 0, 100, 30)
                if exp.get("maturity") not in MATURITY:
                    err(path, f"maturity {exp.get('maturity')!r} is not valid")
                if not (ANA / entry["neighborsFixture"]).is_file():
                    err(path, "neighborsFixture not found")
                for value in exp.get("industriesInclude", []) + entry["handoff"]["industry"]:
                    if value not in EXTRACTION_INDUSTRIES:
                        err(path, f"industry {value!r} is not valid")
                industries[kind].update(exp.get("industriesInclude", []))
                handoff = entry["handoff"]
                lo, hi = exp["noveltyRange"]
                if not lo <= handoff["novelty"] <= hi:
                    err(path, "handoff novelty is outside noveltyRange")
                if handoff["maturity"] != exp["maturity"]:
                    err(path, "handoff maturity differs from the expected maturity")
                if not 1 <= len(handoff["technology"]) <= 5:
                    err(path, "handoff technology needs 1 to 5 items")
            elif kind == "problem-discovery":
                check_range(path, "painLevelRange", exp.get("painLevelRange"), 1, 5, 2)
                if exp.get("customerIndustry") not in EXTRACTION_INDUSTRIES:
                    err(path, "customerIndustry is not valid")
                industries[kind].add(exp.get("customerIndustry"))
                if len(exp.get("requiredFacts", [])) < 1:
                    err(path, "requiredFacts is empty")
            else:
                check_range(path, "strategicRelevanceRange", exp.get("strategicRelevanceRange"), 0, 100, 30)
                check_range(path, "technicalFeasibilityRange", exp.get("technicalFeasibilityRange"), 0, 100, 30)
                if exp.get("implementationEffort") not in EFFORT:
                    err(path, "implementationEffort is not valid")
                if exp.get("bestIndustry") not in INDUSTRIES:
                    err(path, "bestIndustry must be one of the eight industries")
                industries[kind].add(exp.get("bestIndustry"))
            for ref_key in ("researchAnalystRef", "problemDiscoveryRef"):
                if ref_key in entry and not (ANA / entry[ref_key]).resolve().is_file():
                    err(path, f"{ref_key} not found")
        if len(files) < MIN_ENTRIES:
            err(ANA / kind, f"{len(files)} entries, minimum {MIN_ENTRIES}")
        for industry in INDUSTRIES:
            if industry not in industries[kind]:
                err(ANA / kind, f"no entry for industry {industry}")


def market(candidates: dict[str, tuple[Path, list]]) -> None:
    """Market Analysis and Competition (ADR 0129): refs, recordings, label widths, and industry coverage."""
    recordings = {path.stem for path in (MKT / "recordings").glob("rec-*.json")}
    for kind in ("market-analysis", "competition"):
        files = sorted((MKT / kind).glob(f"gs-{kind}-*.yaml"))
        industries: set[str] = set()
        for path in files:
            entry = load(path)
            if not isinstance(entry, dict):
                continue
            check_id(path, entry)
            if not (MKT / str(entry.get("publicationFixture", ""))).resolve().is_file():
                err(path, "publicationFixture not found")
            ref = str(entry.get("candidateRef", ""))
            file_part, _, index = ref.partition("#")
            name = Path(file_part).name
            if name not in candidates or not index.isdigit() or int(index) >= len(candidates[name][1]):
                err(path, f"candidateRef {ref!r} does not point to a candidate")
            elif (MKT / file_part).resolve() != candidates[name][0].resolve():
                err(path, f"candidateRef {ref!r} does not resolve to the extraction entry")
            for ref_key in ("researchAnalystRef", "problemDiscoveryRef"):
                if not (MKT / str(entry.get(ref_key, ""))).resolve().is_file():
                    err(path, f"{ref_key} not found")
            analyst = MKT / str(entry.get("researchAnalystRef", ""))
            if analyst.resolve().is_file():
                industries.update((load(analyst) or {}).get("handoff", {}).get("industry", []))
            searches = entry.get("searches") or []
            if not searches:
                err(path, "searches is empty")
            for search in searches:
                if not RECORDING_ID.match(str(search)):
                    err(path, f"search {search!r} is not a recording id")
                elif search not in recordings:
                    err(path, f"search {search} has no manifest in recordings")
            exp = entry.get("expected") or {}
            if kind == "market-analysis":
                sam = exp.get("samRangeEur")
                if not (isinstance(sam, list) and len(sam) == 2 and all(isinstance(v, (int, float)) for v in sam)):
                    err(path, "samRangeEur must be [low, high]")
                elif not 0 < sam[0] <= sam[1]:
                    err(path, "samRangeEur must be positive and ordered")
                elif sam[1] / sam[0] > MAX_SAM_RATIO:
                    err(path, f"samRangeEur is wider than a factor of {MAX_SAM_RATIO}")
                check_range(path, "cagrRange", exp.get("cagrRange"), -50, 100, MAX_CAGR_WIDTH)
                geographies = exp.get("geographies")
                if not (isinstance(geographies, list) and geographies and all(isinstance(g, str) and g for g in geographies)):
                    err(path, "geographies must be a non-empty list of names")
            else:
                required = exp.get("competitorsInclude")
                if not (isinstance(required, list) and 1 <= len(required) <= 3):
                    err(path, "competitorsInclude needs 1 to 3 competitors")
                else:
                    for i, competitor in enumerate(required):
                        if not isinstance(competitor, dict) or not competitor.get("name"):
                            err(path, f"competitor {i}: name is missing")
                check_range(path, "saturationRange", exp.get("saturationRange"), 1, 5, 2)
        if len(files) < MIN_ENTRIES:
            err(MKT / kind, f"{len(files)} entries, minimum {MIN_ENTRIES}")
        for industry in INDUSTRIES:
            if industry not in industries:
                err(MKT / kind, f"no entry for industry {industry}")


def terms(value, low: int = 1) -> bool:
    return isinstance(value, list) and len(value) >= low and all(isinstance(t, str) and t.strip() for t in value)


def startup(candidates: dict[str, tuple[Path, list]]) -> None:
    """Startup Generator (ADR 0138): refs of the same number, the handoff, enums, term lists, why-now, and industries."""
    kind = "startup-generator"
    files = sorted((SUP / kind).glob(f"gs-{kind}-*.yaml"))
    industries: set[str] = set()
    for path in files:
        entry = load(path)
        if not isinstance(entry, dict):
            continue
        check_id(path, entry)
        number = path.stem.rsplit("-", 1)[-1]
        if not (SUP / str(entry.get("publicationFixture", ""))).resolve().is_file():
            err(path, "publicationFixture not found")
        ref = str(entry.get("candidateRef", ""))
        file_part, _, index = ref.partition("#")
        name = Path(file_part).name
        if name not in candidates or not index.isdigit() or int(index) >= len(candidates[name][1]):
            err(path, f"candidateRef {ref!r} does not point to a candidate")
            candidate = None
        elif (SUP / file_part).resolve() != candidates[name][0].resolve():
            err(path, f"candidateRef {ref!r} does not resolve to the extraction entry")
            candidate = None
        else:
            candidate = candidates[name][1][int(index)]
        for ref_key, upstream in STARTUP_REFS.items():
            target = SUP / str(entry.get(ref_key, ""))
            if not target.resolve().is_file():
                err(path, f"{ref_key} not found")
            elif target.name != f"gs-{upstream}-{number}.yaml":
                err(path, f"{ref_key} must name the {upstream} entry {number}")
            elif str((load(target) or {}).get("candidateRef", "")).split("/")[-1] != ref.split("/")[-1]:
                err(path, f"{ref_key} reads another candidate")
        analyst = SUP / str(entry.get("researchAnalystRef", ""))
        if analyst.resolve().is_file():
            industries.update((load(analyst) or {}).get("handoff", {}).get("industry", []))
        handoff = entry.get("handoff") or {}
        constraints = handoff.get("relevanceConstraints")
        if not (terms(constraints) and len(constraints) <= 3):
            err(path, "handoff relevanceConstraints needs 1 to 3 items")
        for key in ("competitionGap", "competitionDifferentiation"):
            if not (isinstance(handoff.get(key), str) and handoff[key].strip()):
                err(path, f"handoff {key} is missing")
        exp = entry.get("expected") or {}
        types = exp.get("opportunityTypes")
        if not (isinstance(types, list) and 1 <= len(types) <= 2 and set(types) <= OPPORTUNITY_TYPES):
            err(path, "opportunityTypes needs 1 to 2 valid opportunity types")
        models = exp.get("businessModels")
        if not (isinstance(models, list) and 1 <= len(models) <= 3 and set(models) <= BUSINESS_MODELS):
            err(path, "businessModels needs 1 to 3 valid business models")
        for key in ("customerTerms", "uspTerms", "constraintTerms"):
            if not terms(exp.get(key)):
                err(path, f"{key} must be a non-empty list of terms")
        if candidate is not None:
            trigger = bool(isinstance(candidate, dict) and candidate.get("whyNow"))
            if trigger and not terms(exp.get("whyNowTerms")):
                err(path, "the candidate names a why-now trigger, so whyNowTerms is needed")
            if not trigger and "whyNowTerms" in exp:
                err(path, "the candidate names no why-now trigger, so whyNowTerms must be absent")
    if len(files) < MIN_ENTRIES:
        err(SUP / kind, f"{len(files)} entries, minimum {MIN_ENTRIES}")
    for industry in INDUSTRIES:
        if industry not in industries:
            err(SUP / kind, f"no entry for industry {industry}")


def main() -> int:
    accepted = triage()
    candidates = extraction(accepted)
    analysis(candidates)
    market(candidates)
    startup(candidates)
    if errors:
        print("\n".join(errors))
        print(f"golden sets: {len(errors)} problem(s)")
        return 1
    print(f"golden sets ok: {len(accepted)} accepted publications, {len(candidates)} extraction entries")
    print("confirmed by the owner: " + ", ".join(
        f"{step} {done}/{total}" for step, (done, total) in sorted(confirmed.items())
    ))
    return 0


if __name__ == "__main__":
    sys.exit(main())
