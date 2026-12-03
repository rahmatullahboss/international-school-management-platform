\set ON_ERROR_STOP on
-- Only hash synthetic disposable data; never emit full rows or question/photo bytes.
SET TIME ZONE 'UTC';
SET search_path=pg_catalog,public;
SELECT format(
 'SELECT %L || '':'' || count(*) || '':'' || encode(public.digest(COALESCE(string_agg(to_jsonb(x)::text, E''\\n'' ORDER BY to_jsonb(x)::text COLLATE "C"),''''),''sha256''),''hex'') FROM %I.%I x;',
 n.nspname||'.'||c.relname,n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE c.relkind IN('r','p') AND n.nspname NOT IN('pg_catalog','information_schema','pg_toast','public') AND n.nspname NOT LIKE 'pg_temp_%' AND n.nspname NOT LIKE 'pg_toast_temp_%'
ORDER BY n.nspname,c.relname
\gexec
SELECT 'relation:'||n.nspname||'.'||c.relname||':'||c.relkind::text||':'||c.relrowsecurity||':'||c.relforcerowsecurity||':'||COALESCE((SELECT string_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||'/'||a.privilege_type||'/'||a.is_grantable,',' ORDER BY CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type,a.is_grantable) FROM aclexplode(COALESCE(c.relacl,acldefault(CASE WHEN c.relkind='S' THEN 's'::"char" ELSE 'r'::"char" END,c.relowner))) a),'')
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN('r','p','v','m','S') AND n.nspname NOT IN('pg_catalog','information_schema','pg_toast','public') AND n.nspname NOT LIKE 'pg_%' ORDER BY n.nspname,c.relname;
SELECT 'policy:'||schemaname||'.'||tablename||':'||policyname||':'||permissive||':'||cmd||':'||array_to_string(roles,',')||':'||COALESCE(qual,'')||':'||COALESCE(with_check,'') FROM pg_policies WHERE schemaname NOT LIKE 'pg_%' ORDER BY schemaname,tablename,policyname;
SELECT 'function:'||n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||'):'||encode(public.digest(pg_get_functiondef(p.oid),'sha256'),'hex')||':'||COALESCE((SELECT string_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||'/'||a.privilege_type||'/'||a.is_grantable,',' ORDER BY CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type,a.is_grantable) FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a),'') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prokind IN('f','p') AND n.nspname NOT IN('pg_catalog','information_schema','pg_toast','public') AND n.nspname NOT LIKE 'pg_%' ORDER BY n.nspname,p.proname,pg_get_function_identity_arguments(p.oid);
SELECT 'sequence:'||schemaname||'.'||sequencename||':'||COALESCE(last_value::text,'null') FROM pg_sequences WHERE schemaname NOT LIKE 'pg_%' ORDER BY schemaname,sequencename;
SELECT 'role:'||rolname||':'||rolsuper||':'||rolinherit||':'||rolcreaterole||':'||rolcreatedb||':'||rolcanlogin||':'||rolreplication||':'||rolbypassrls FROM pg_roles WHERE rolname NOT LIKE 'pg_%' ORDER BY rolname;
SELECT 'membership:'||r.rolname||':'||m.rolname||':'||a.admin_option||':'||a.inherit_option||':'||a.set_option FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid JOIN pg_roles m ON m.oid=a.member WHERE m.rolname NOT LIKE 'pg_%' ORDER BY r.rolname,m.rolname,a.admin_option,a.inherit_option,a.set_option;
