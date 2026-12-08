\set ON_ERROR_STOP on
-- Only the disposable harness calls this file. Not a production release file.
-- Source bytes are SHA-256 verified by the harness before opening transaction.
BEGIN;
\ir ../../infra/database/verification/s07-fee-occurrence-candidate.sql
\ir ../../infra/database/verification/s07-fee-service-range-candidate.sql
\ir ../../infra/database/verification/s07-weekly-signed-writer-candidate.sql
\ir ../../infra/database/verification/s07-fee-provenance-candidate.sql
\ir ../../infra/database/verification/s07-fee-account-holder-candidate.sql
COMMIT;
\echo 'S07 source-pinned isolated atomic schema candidate applied, production release not authorized'
