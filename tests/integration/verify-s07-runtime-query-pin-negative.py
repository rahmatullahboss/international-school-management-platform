#!/usr/bin/env python3
"""Negative checks for S07 pinned runtime function source fingerprints.

Runs offline: no PostgreSQL connection, no file writes, no migrations.
"""
import importlib.util
import re
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("verify-s07-runtime-query-source.py")
spec = importlib.util.spec_from_file_location("s07_runtime_source_verify", SCRIPT)
if spec is None or spec.loader is None:
    raise RuntimeError("Missing S07 runtime pin verifier")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class TestRuntimeSourcePins(unittest.TestCase):
    def setUp(self):
        text = module.SOURCE.read_text(encoding="utf-8")
        match = re.search(
            r"export const S07_RECURRING_SCHEMA_READINESS_SQL = `([\s\S]*?)`;",
            text,
        )
        if not match:
            self.fail("Missing literal SQL source")
        self.sql = match.group(1).strip()

    def test_exact_pinned_sql_is_accepted(self):
        self.assertIsNone(module.verify_function_sources(self.sql))

    def test_every_tampered_function_source_digest_is_rejected(self):
        hashes = re.findall(r"(?<![a-f0-9])[a-f0-9]{64}(?![a-f0-9])", self.sql)
        self.assertEqual(len(hashes), 9)
        self.assertEqual(len(set(hashes)), 9)
        for hash_value in hashes:
            with self.subTest(hash_value=hash_value[:10]):
                wrong_hash = "0" * 64 if hash_value != "0" * 64 else "1" * 64
                with self.assertRaises(ValueError):
                    module.verify_function_sources(self.sql.replace(hash_value, wrong_hash, 1))

    def test_removed_or_duplicate_digest_cannot_pass(self):
        match = re.search(r"[0-9a-f]{64}", self.sql)
        self.assertIsNotNone(match)
        digest = match.group(0)
        with self.assertRaises(ValueError):
            module.verify_function_sources(self.sql.replace(digest, "", 1))
        with self.assertRaises(ValueError):
            module.verify_function_sources(self.sql + " " + digest)

    def test_missing_or_wrongly_pinned_proposal_fails(self):
        original = module.PROPOSAL
        try:
            module.PROPOSAL = SCRIPT
            with self.assertRaises(ValueError):
                module.verify_function_sources(self.sql)
        finally:
            module.PROPOSAL = original


if __name__ == "__main__":
    unittest.main()
