#!/usr/bin/env python3
"""Bind S07 runtime readiness SQL to the exact API-owned read-only query.

This tool only writes the opt-in verification file with --generate.
Never connects to PostgreSQL, deploys, or changes migration sources.
"""
from __future__ import annotations

import argparse
import hashlib
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "apps/platform-api/src/s07-recurring-schema-readiness.ts"
OUTPUT = ROOT / "infra/database/verification/s07-runtime-schema-readiness.sql"
PROPOSAL = ROOT / "infra/database/post-integration-migrations/202612080001_S07-01_recurring_fee.sql"
EXPECTED_PROPOSAL_SHA256 = "310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157"
PINNED_FUNCTIONS = (
    ("billing", "basic_fee_occurrence"),
    ("billing", "s07_keep_service_range"),
    ("billing", "s07_history_guard"),
    ("billing", "s07_validate_advanced_line"),
    ("billing", "s07_keep_invoice_source"),
    ("billing", "s07_keep_assignment_source"),
    ("billing", "s07_keep_schedule_source"),
    ("billing", "s07_keep_account_holder"),
    ("platform", "basic_fee_demands"),
)


def verify_function_sources(query: str) -> None:
    proposed = PROPOSAL.read_bytes()
    if hashlib.sha256(proposed).hexdigest() != EXPECTED_PROPOSAL_SHA256:
        raise ValueError("S07 release-shaped SQL source has drifted from the reviewed pin")
    text = proposed.decode("utf-8")
    digests = []
    for schema, name in PINNED_FUNCTIONS:
        matches = list(re.finditer(
            rf"CREATE (?:OR REPLACE )?FUNCTION {schema}\.{name}\(", text
        ))
        if len(matches) != 1:
            raise ValueError("missing or duplicated pinned SQL function: " + name)
        source = text[matches[0].start():]
        opening = re.search(r"\bAS (\$\w*\$)", source)
        if opening is None:
            raise ValueError("missing dollar-quoted source: " + name)
        dollar = opening.group(1)
        closing = source.find(dollar, opening.end())
        if closing < 0:
            raise ValueError("unterminated source: " + name)
        body = source[opening.end():closing]
        digests.append(hashlib.sha256(body.encode("utf-8")).hexdigest())
    actual = re.findall(r"(?<![a-f0-9])[a-f0-9]{64}(?![a-f0-9])", query)
    if Counter(actual) != Counter(digests):
        raise ValueError("S07 function source fingerprint drift: fail closed")



def rendered() -> bytes:
    content = SOURCE.read_text(encoding="utf-8")
    match = re.search(
        r"export const S07_RECURRING_SCHEMA_READINESS_SQL = `([\s\S]*?)`;",
        content,
    )
    if not match:
        raise ValueError("API-owned S07 query missing or not a literal")
    sql = match.group(1).strip()
    if not sql.startswith("SELECT\n") or ";" in sql or "${" in sql or\
        re.search(r"\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|GRANT|REVOKE)\b", sql, re.I):
        raise ValueError("S07 runtime readiness query is not a single read-only SELECT")
    verify_function_sources(sql)
    return (sql + ";\n").encode("utf-8")


def main() -> None:
    args = argparse.ArgumentParser()
    args.add_argument("--generate", action="store_true")
    parsed = args.parse_args()
    expected = rendered()
    if parsed.generate:
        OUTPUT.write_bytes(expected)
    elif not OUTPUT.is_file() or OUTPUT.read_bytes() != expected:
        raise SystemExit("S07 runtime readiness query drift: refusing SQL verification")
    print("S07 runtime readiness SQL source parity PASS; no database accessed")


if __name__ == "__main__":
    main()
