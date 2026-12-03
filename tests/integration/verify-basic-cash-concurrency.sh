#!/usr/bin/env bash
set -euo pipefail
[[ -n "${SCHOOL_V1_PG_CONTAINER:-}" ]] || { echo 'Requires isolated Basic V1 PostgreSQL harness' >&2; exit 2; }
P=(psql -X -v ON_ERROR_STOP=1 -Atq)
reviewer='97000000-0000-4000-8000-000000000099'
cashier='96000000-0000-4000-8000-000000000002'
invoice='97000000-0000-4000-8000-000000000010'
"${P[@]}" -c "INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) SELECT '95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000005',p FROM unnest(ARRAY['billing.payment.verify','billing.allocation.write','cashier.session.open']) p ON CONFLICT DO NOTHING;"
s1=$("${P[@]}" -c "SET ROLE app_production_runtime; SELECT platform.basic_cash_counter('$cashier','open','{\"amountMinor\":\"0\"}','cash-concurrent-open-1')->>'cashierSessionId';")
s2=$("${P[@]}" -c "SET ROLE app_production_runtime; SELECT platform.basic_cash_counter('$reviewer','open','{\"amountMinor\":\"0\"}','cash-concurrent-open-2')->>'cashierSessionId';")
[[ "$s1" =~ ^[0-9a-f-]{36}$ && "$s2" =~ ^[0-9a-f-]{36}$ && "$s1" != "$s2" ]] || { echo 'Independent cashier sessions missing' >&2; exit 1; }
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
"${P[@]}" -c "SET ROLE app_production_runtime; SELECT platform.basic_cash_counter('$cashier','collect',jsonb_build_object('invoiceId','$invoice','cashierSessionId','$s1','amountMinor','40000'),'cash-concurrent-pay-1');" > "$out/one.json" &
p1=$!
"${P[@]}" -c "SET ROLE app_production_runtime; SELECT platform.basic_cash_counter('$reviewer','collect',jsonb_build_object('invoiceId','$invoice','cashierSessionId','$s2','amountMinor','40000'),'cash-concurrent-pay-2');" > "$out/two.json" &
p2=$!
wait "$p1"
wait "$p2"
python3 - "$out" <<'PY'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1])
results = [json.loads((root / name).read_text()) for name in ("one.json", "two.json")]
assert sum(r["ok"] is True for r in results) == 1, results
assert [r["reason"] for r in results if not r["ok"]] == ["balance-conflict"], results
assert [r["balanceMinor"] for r in results if r["ok"]] == ["20000"], results
print("Parallel cashier requests: one accepted, one balance-conflict, remaining 20000 minor units")
PY
"${P[@]}" <<'SQL'
DO $test$
BEGIN
 IF (SELECT balance_minor FROM billing.invoice WHERE invoice_id='97000000-0000-4000-8000-000000000010')<>20000 THEN RAISE EXCEPTION 'parallel balance mismatch'; END IF;
 IF (SELECT sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END) FROM ledger.journal_line WHERE account_id='97000000-0000-4000-8000-000000000003')<>80000 THEN RAISE EXCEPTION 'parallel cash mismatch'; END IF;
 IF (SELECT sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END) FROM ledger.journal_line WHERE account_id='97000000-0000-4000-8000-000000000005')<>20000 THEN RAISE EXCEPTION 'parallel receivable mismatch'; END IF;
END $test$;
SELECT 'Independent counter concurrency and ledger parity PASS';
SQL
