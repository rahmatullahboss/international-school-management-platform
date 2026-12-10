#!/usr/bin/env python3
"""Verify S07-02 QA release-decision candidate's exact source is unadmitted.

Does not connect to or modify PostgreSQL. Production migration admission is a
separate, explicitly approved release process.
"""
from __future__ import annotations

import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CANDIDATE = ROOT / "infra/database/verification/s07-tenant-release-admission-candidate.sql"
SOURCE_SHA256 = "5579c64db59558580259e2e2f6c21908cddd5132493e2cff96201b73dd9466ab"
RELEASE_ID = "202612100001_S07-02_tenant_release_admission"


def verify_source(content: bytes) -> None:
    if hashlib.sha256(content).hexdigest() != SOURCE_SHA256:
        raise ValueError("S07-02 candidate source hash drift")
    sql = content.decode("utf-8")
    for assurance in (
        "S07_02_REVIEWED_BASELINE_REQUIRED",
        "S07_RELEASE_EVENT_APPEND_ONLY",
        "S07-01",
        "s07_tenant_release_event_immutable",
        "s07_decision_separation",
        "REVOKE ALL ON TABLE platform.s07_tenant_release_event",
        "REVOKE ALL ON FUNCTION platform.s07_tenant_release_admitted(uuid)",
    ):
        if assurance not in sql:
            raise ValueError("S07-02 source assurance missing: " + assurance)
    for filename in (ROOT / "infra/database").rglob("*manifest*.json"):
        manifest = filename.read_text(encoding="utf-8")
        if RELEASE_ID in manifest or "s07-tenant-release-admission-candidate.sql" in manifest:
            raise ValueError("Unapproved S07-02 candidate added to release manifest")


def main() -> None:
    if CANDIDATE.is_symlink():
        raise SystemExit("S07-02 source symlink forbidden")
    verify_source(CANDIDATE.read_bytes())
    try:
        verify_source(CANDIDATE.read_bytes().replace(b"'allow'", b"'open'", 1))
    except ValueError:
        pass
    else:
        raise SystemExit("S07-02 changed release decision passed source pin")
    print("S07-02 source SHA-256, denied release manifests and in-memory tamper validation PASS; no database accessed")


if __name__ == "__main__":
    main()
