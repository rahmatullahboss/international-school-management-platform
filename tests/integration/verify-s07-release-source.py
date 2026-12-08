#!/usr/bin/env python3
"""Rebuild/check the static proposed S07-01 migration from pinned reviewed SQL.

NEVER opens a database or executes SQL. Must run inside a Git checkout.
The resulting migration is intentionally absent from every production manifest.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "infra/database/verification/s07-recurring-qa-source-manifest.json"
OUTPUT = ROOT / "infra/database/post-integration-migrations/202612080001_S07-01_recurring_fee.sql"
ID = "202612080001_S07-01_recurring_fee"
PREFLIGHT = """-- Source-pinned S07-01 proposed forward-only schema migration.
-- NOT ADMITTED: do not add to any Production manifest until independently
-- reviewed, actual target preflight, verified backup and signed E2E acceptance.
-- This file is self-contained. Apply ONLY in one migration-controlled transaction.
-- Never run via generic SQL console/autocommit or on a live database.
--
-- Baseline: canonical BASIC-15 signed fee writer; no parallel financial writer.
-- Existing legacy monthly/one-time/opening rows remain unchanged.
DO $s07_preflight$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM platform.schema_migration
    WHERE migration_id='202612020015_BASIC-15_student_lifecycle'
      AND stream_id='BASIC-15'
  ) OR EXISTS (
    SELECT 1 FROM platform.schema_migration
    WHERE migration_id='202612080001_S07-01_recurring_fee'
       OR stream_id='S07-01'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='platform' AND p.proname='basic_fee_demands'
      AND pg_get_function_identity_arguments(p.oid)
        ='p_session uuid, p_action text, p_payload jsonb, p_key text'
      AND p.prosecdef
  ) OR NOT has_function_privilege(
    'app_production_runtime','platform.basic_fee_demands(uuid,text,jsonb,text)','EXECUTE'
  ) OR EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid='billing.invoice_line'::regclass
      AND attname IN('basic_service_starts_on','basic_service_ends_on')
      AND attnum>0 AND NOT attisdropped
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid='billing.fee_schedule'::regclass
      AND c.conname='fee_schedule_frequency_check' AND c.contype='c'
      AND c.convalidated
  ) OR current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 189999
  THEN
    RAISE EXCEPTION 'S07_01_BASELINE_OR_RECEIPT_DRIFT'
      USING ERRCODE='55000';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='billing'
      AND (p.proname LIKE 's07_%'
        OR p.proname='basic_fee_occurrence')
  ) OR EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='billing' AND NOT t.tgisinternal
      AND t.tgname LIKE 's07_%'
  )
  THEN RAISE EXCEPTION 'S07_01_PARTIAL_OR_FOREIGN_SOURCE'
    USING ERRCODE='55000';
  END IF;
END;
$s07_preflight$;

"""
POSTFLIGHT = """
-- Immutable schema receipt is inserted only after all components succeed.
-- The release controller must commit this statement in the same transaction.
INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES(
  '202612080001_S07-01_recurring_fee',
  'S07-01',
  'Signed recurring fee period, canonical history/provenance and anchored occurrence'
);
"""
def manifest_files() -> list[Path]:
    raw = json.loads(MANIFEST.read_text())
    if raw.get("program") != "school-s07-recurring-fee" or raw.get("productionAuthorized") is not False:
        raise ValueError("not a reviewed S07 QA source manifest")
    entries = raw.get("qaFiles")
    if not isinstance(entries, list) or len(entries) != 5:
        raise ValueError("expected five source-pinned SQL components")
    sources = []
    for index, entry in enumerate(entries, start=1):
        if entry["order"] != index:
            raise ValueError("out-of-order source")
        path = ROOT / entry["path"]
        if path.is_symlink() or not path.resolve().is_relative_to(ROOT.resolve()):
            raise ValueError("unsafe SQL source path")
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != entry["sha256"]:
            raise ValueError("reviewed SQL source hash drift: " + entry["path"])
        sources.append(path)
    return sources

def manifest_safety() -> None:
    """The unapproved S07 proposal must not be discoverable by a deploy manifest."""
    for path in (ROOT / "infra/database").glob("**/*manifest*.json"):
        content = path.read_text(encoding="utf-8")
        if ID in content or OUTPUT.relative_to(ROOT).as_posix() in content:
            raise ValueError("S07 proposal already referenced by a migration manifest: " + str(path))


def rendered() -> bytes:
    manifest_safety()
    sources = manifest_files()
    parts = [PREFLIGHT]
    for source in sources:
        text = source.read_text()
        text = text.replace("billing.basic_fee_occurrence_candidate", "billing.basic_fee_occurrence")
        text = text.replace("s07_candidate_", "s07_")
        # No external SQL includes; keep one self-contained reviewable file.
        if "\\ir" in text or "\\i " in text:
            raise ValueError("nested psql include not allowed")
        parts.append("\n-- Verified component: " + source.relative_to(ROOT).as_posix() + "\n" + text + "\n")
    parts.append(POSTFLIGHT)
    result = "".join(parts).encode()
    if b"s07_candidate_" in result or b"basic_fee_occurrence_candidate" in result:
        raise ValueError("candidate-only SQL symbol leaked into release proposal")
    return result

def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--generate", action="store_true", help="Write static review proposal, never execute")
    args = parser.parse_args()
    expected = rendered()
    if args.generate:
        OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        OUTPUT.write_bytes(expected)
    elif not OUTPUT.is_file() or OUTPUT.read_bytes() != expected:
        raise SystemExit("S07-01 release-shaped SQL differs from pinned sources or guard; fail closed")
    print(f"S07-01 static source/pin check PASS; bytes={len(expected)} sha256={hashlib.sha256(expected).hexdigest()}; NO SQL executed")
if __name__ == "__main__":
    main()
