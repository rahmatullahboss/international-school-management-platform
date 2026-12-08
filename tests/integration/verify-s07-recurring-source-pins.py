#!/usr/bin/env python3
"""Fail-closed, no-I/O-beyond-repo S07 SQL QA source pin verification.

Does not apply SQL, connect to PostgreSQL, deploy or write any files.
"""
from __future__ import annotations

import copy
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "infra/database/verification/s07-recurring-qa-source-manifest.json"
REQUIRED = (
    "infra/database/verification/s07-fee-occurrence-candidate.sql",
    "infra/database/verification/s07-fee-service-range-candidate.sql",
    "infra/database/verification/s07-weekly-signed-writer-candidate.sql",
    "infra/database/verification/s07-fee-provenance-candidate.sql",
    "infra/database/verification/s07-fee-account-holder-candidate.sql",
)


def validate(document: dict, root: Path) -> None:
    """Raise ValueError on any unapproved order, file or changed bytes."""
    if not isinstance(document, dict):
        raise ValueError("invalid manifest")
    if (
        document.get("program") != "school-s07-recurring-fee"
        or document.get("kind") != "isolated-qa-source-pin"
        or document.get("version") != 1
        or document.get("productionAuthorized") is not False
        or document.get("inProductionMigrationManifest") is not False
        or document.get("migrationApplicationSupported") is not False
        or document.get("prerequisite")
        != "202612020015_BASIC-15_student_lifecycle"
    ):
        raise ValueError("not a permitted isolated-only S07 QA manifest")
    files = document.get("qaFiles")
    if not isinstance(files, list) or len(files) != len(REQUIRED):
        raise ValueError("missing or surplus pinned SQL files")
    for number, (entry, expected) in enumerate(zip(files, REQUIRED), start=1):
        if not isinstance(entry, dict) or set(entry) != {"order", "path", "sha256"}:
            raise ValueError("invalid pinned SQL entry")
        if entry["order"] != number or entry["path"] != expected:
            raise ValueError("candidate SQL order/path mismatch")
        digest = entry["sha256"]
        if not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest):
            raise ValueError("invalid SHA-256 digest")
        path = root / expected
        if path.is_symlink() or not path.is_file() or path.resolve().is_relative_to(root.resolve()) is False:
            raise ValueError("source is missing, symlinked, or outside repository")
        current = hashlib.sha256(path.read_bytes()).hexdigest()
        if current != digest:
            raise ValueError("candidate SQL digest mismatch: " + expected)


def main() -> None:
    document = json.loads(MANIFEST.read_text(encoding="utf-8"))
    validate(document, ROOT)
    # In-memory negative tests: no filesystem or database mutation.
    for change in ("sha", "order", "production", "missing", "path"):
        wrong = copy.deepcopy(document)
        if change == "sha":
            wrong["qaFiles"][0]["sha256"] = "0" * 64
        elif change == "order":
            wrong["qaFiles"][1]["order"] = 1
        elif change == "production":
            wrong["productionAuthorized"] = True
        elif change == "missing":
            wrong["qaFiles"].pop()
        elif change == "path":
            wrong["qaFiles"][0]["path"] = "../secrets.sql"
        try:
            validate(wrong, ROOT)
        except ValueError:
            pass
        else:
            raise AssertionError("S07 source-pin negative case accepted: " + change)
    print("S07 QA 5/5 exact source pins and 5/5 negative validations PASS; no SQL applied")


if __name__ == "__main__":
    main()
