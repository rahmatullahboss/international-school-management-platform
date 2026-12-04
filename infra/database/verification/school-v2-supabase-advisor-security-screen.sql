-- Read-only Supabase security-advisor corroboration for School Management V2.
-- This catalog screening NEVER constitutes Owner or independent Security approval.
WITH roles AS (
  SELECT to_regrole('anon') AS anon,
         to_regrole('authenticated') AS authenticated,
         to_regrole('app_production_runtime') AS app
), guarded AS (
  SELECT n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity,
         c.oid, (SELECT count(*)::int FROM pg_policy pol WHERE pol.polrelid=c.oid) AS policy_count
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='attendance'
    AND c.relname IN ('basic_device','basic_device_enrollment','basic_device_punch')
    AND c.relkind IN ('r','p')
), guarded_checks AS (
  SELECT count(*)::int AS relation_count,
         count(*) FILTER (WHERE relrowsecurity AND relforcerowsecurity)::int AS forced_rls_count,
         count(*) FILTER (WHERE policy_count=0)::int AS no_policy_count,
         count(*) FILTER (
           WHERE (r.anon IS NOT NULL AND has_table_privilege(r.anon,g.oid,'SELECT,INSERT,UPDATE,DELETE'))
              OR (r.authenticated IS NOT NULL AND has_table_privilege(r.authenticated,g.oid,'SELECT,INSERT,UPDATE,DELETE'))
              OR (r.app IS NOT NULL AND has_table_privilege(r.app,g.oid,'SELECT,INSERT,UPDATE,DELETE'))
         )::int AS direct_privilege_relations
  FROM guarded g CROSS JOIN roles r
), definer_checks AS (
  SELECT count(*) FILTER (
           WHERE p.prosecdef
             AND NOT EXISTS (
               SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) setting
               WHERE setting LIKE 'search_path=%'
             )
         )::int AS unfixed_security_definers
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog','information_schema')
    AND n.nspname NOT LIKE 'pg_toast%'
), public_schema AS (
  SELECT n.oid,n.nspacl,n.nspowner FROM pg_namespace n WHERE n.nspname='public'
), namespace_checks AS (
  SELECT
     (SELECT count(*)::int FROM public_schema) AS namespace_count,
     CASE WHEN r.anon IS NULL THEN true ELSE has_schema_privilege(r.anon,n.oid,'CREATE') END AS anon_create,
     CASE WHEN r.authenticated IS NULL THEN true ELSE has_schema_privilege(r.authenticated,n.oid,'CREATE') END AS authenticated_create,
     CASE WHEN r.app IS NULL THEN true ELSE has_schema_privilege(r.app,n.oid,'CREATE') END AS app_create,
     EXISTS (
       SELECT 1 FROM aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
       WHERE acl.grantee=0 AND acl.privilege_type='CREATE'
     ) AS any_public_create
  FROM public_schema n CROSS JOIN roles r
), public_extensions AS (
  SELECT coalesce(jsonb_agg(e.extname ORDER BY e.extname),'[]'::jsonb) AS names
  FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
  WHERE n.nspname='public'
), evaluated AS (
  SELECT
   (r.anon IS NOT NULL AND r.authenticated IS NOT NULL AND r.app IS NOT NULL) AS expected_roles_present,
   (g.relation_count=3 AND g.forced_rls_count=3) AS attendance_forced_rls,
   (g.relation_count=3 AND g.direct_privilege_relations=0) AS no_direct_attendance_dml,
   (d.unfixed_security_definers=0) AS all_security_definers_fixed,
   (n.namespace_count=1 AND NOT n.anon_create AND NOT n.authenticated_create
    AND NOT n.app_create AND NOT n.any_public_create) AS public_schema_create_denied
  FROM roles r CROSS JOIN guarded_checks g CROSS JOIN definer_checks d CROSS JOIN namespace_checks n
)
SELECT 'school-v2-supabase-advisor-readonly-v1' AS assessment,
       current_setting('server_version') AS postgres_version,
       g.relation_count AS attendance_tables_inspected,
       g.forced_rls_count AS attendance_forced_rls_tables,
       g.no_policy_count AS attendance_no_policy_tables,
       g.direct_privilege_relations AS attendance_with_direct_dml,
       d.unfixed_security_definers,
       p.names AS extensions_installed_in_public,
       (SELECT count(*)::int FROM (VALUES
         (e.expected_roles_present),
         (e.attendance_forced_rls),
         (e.no_direct_attendance_dml),
         (e.all_security_definers_fixed),
         (e.public_schema_create_denied)
       ) v(ok) WHERE ok IS TRUE) AS catalog_checks_passed,
       5 AS catalog_checks_total,
       CASE WHEN e.expected_roles_present AND e.attendance_forced_rls
             AND e.no_direct_attendance_dml AND e.all_security_definers_fixed
             AND e.public_schema_create_denied
         THEN 'CATALOG_SCREEN_PASS_INDEPENDENT_SECURITY_APPROVAL_PENDING'
         ELSE 'BLOCKED_CATALOG_SECURITY_REVIEW' END AS status,
       false AS production_authorized
FROM roles r CROSS JOIN guarded_checks g CROSS JOIN definer_checks d
CROSS JOIN namespace_checks n CROSS JOIN public_extensions p CROSS JOIN evaluated e;
