#!/usr/bin/env python3
"""Bind S07 runtime readiness SQL to the exact API-owned read-only query.

This tool only writes the opt-in verification file with --generate.
Never connects to PostgreSQL, deploys, or changes migration sources.
"""
from __future__ import annotations

import argparse
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "apps/platform-api/src/s07-recurring-schema-readiness.ts"
OUTPUT = ROOT / "infra/database/verification/s07-runtime-schema-readiness.sql"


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
