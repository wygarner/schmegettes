-- App admins (GH-385): the three admin levels, and granting the lowest one.
-- Run with `mise run db:test`. Rules: docs/product-docs/features/private-access/.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to public;
create function tests.as_user(p_user uuid) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
end;
$$;
create function tests.as_owner() returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '', true);
end;
$$;
create function tests.level_of(u uuid) returns text language plpgsql as $$
begin
  perform tests.as_user(u);
  return private.caller_admin_level() || ' ' || private.caller_is_admin();
end;
$$;
create function tests.refused(u uuid, call text, description text) returns text language plpgsql as $$
begin
  perform tests.as_user(u);
  return throws_ok(call, '42501', 'not found', description);
end;
$$;
grant execute on all functions in schema tests to public;

-- Gail, Gil: grantors. Fay: full admin. Abe: app admin. Pat, Pip: players with accounts.
-- Gus: a guest. Ann, Axl: anonymous users wrongly in each table.
insert into auth.users (id, email, is_anonymous, created_at) values
  ('a0000000-0000-4000-8000-000000000001', 'gail@app.test', false, now()),
  ('a0000000-0000-4000-8000-000000000002', 'gil@app.test', false, now()),
  ('a0000000-0000-4000-8000-000000000003', 'fay@app.test', false, now()),
  ('a0000000-0000-4000-8000-000000000004', 'abe@app.test', false, now()),
  ('a0000000-0000-4000-8000-000000000005', 'pat@app.test', false, timestamptz '2026-11-12 09:00Z'),
  ('a0000000-0000-4000-8000-000000000006', 'pip@app.test', false, now()),
  ('a0000000-0000-4000-8000-000000000007', null, true, now()),
  ('a0000000-0000-4000-8000-000000000008', null, true, now()),
  ('a0000000-0000-4000-8000-000000000009', null, true, now());
insert into private.admins (user_id, can_grant) values
  ('a0000000-0000-4000-8000-000000000001', true), ('a0000000-0000-4000-8000-000000000002', true),
  ('a0000000-0000-4000-8000-000000000008', true);
insert into private.admins (user_id) values ('a0000000-0000-4000-8000-000000000003');
insert into private.app_admins (user_id) values
  ('a0000000-0000-4000-8000-000000000004'), ('a0000000-0000-4000-8000-000000000009');
insert into public.profiles (user_id, display_name, account_name) values
  ('a0000000-0000-4000-8000-000000000001', 'x', 'Gail'), ('a0000000-0000-4000-8000-000000000005', 'y', 'Pat')
  on conflict (user_id) do update set account_name = excluded.account_name;

-- 1. Tables and privileges
select ok((select relrowsecurity from pg_class where oid = 'private.app_admins'::regclass), 'app_admins has RLS');
select is((select count(*) from pg_policies where schemaname = 'private' and tablename = 'app_admins')::int, 0, 'and no policies');
select col_default_is('private', 'admins', 'can_grant', 'false', 'nobody is a grantor by default');
select is((select count(*)::int from unnest(array['anon','authenticated','app_service','game_engine']) r,
    unnest(array['select','insert','update','delete']) p
  where has_table_privilege(r, 'private.app_admins', p) or has_table_privilege(r, 'private.admins', p)), 0,
  'no app role has any privilege on either admin table');
select is((select count(*)::int from unnest(array['anon','authenticated','app_service','game_engine']) r,
    unnest(array['private.require_admin()','private.require_grantor()','private.require_host_code_admin()',
      'private.app_admin_rows()','private.admins_replace_app_admin()']) f
  where has_function_privilege(r, f, 'execute')), 0, 'the checks and the row helper are owner only');
select is((select count(*)::int from unnest(array['private.caller_admin_level()','private.admin_app_admins()',
    'private.admin_lookup_account(text)','private.admin_grant_app_admin(uuid, text)',
    'private.admin_revoke_app_admin(uuid)']) f
  where has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute')), 0,
  'the new functions are for authenticated only');

-- 2. Every admin function has a level here. A new one fails this until it is classified.
create temp table levels (fn text primary key, level text not null);
insert into levels values
  ('admin_current_host_code', 'app'), ('admin_rotate_host_code', 'app'),
  ('admin_app_admins', 'grantor'), ('admin_lookup_account', 'grantor'),
  ('admin_grant_app_admin', 'grantor'), ('admin_revoke_app_admin', 'grantor'),
  ('admin_hosts', 'full'), ('admin_set_host_note', 'full'), ('admin_remove_host', 'full'),
  ('admin_delete_account', 'full'), ('admin_audit', 'full'), ('admin_cleanup_runs', 'full'),
  ('admin_mark_qa', 'full'), ('admin_qa_cleanup', 'full'),
  ('admin_notices', 'full'), ('admin_post_notice', 'full'), ('admin_edit_notice', 'full'),
  ('admin_resolve_notice', 'full'), ('admin_set_notice_sync', 'full'),
  ('staff_grant', 'full'), ('staff_read', 'full'), ('staff_revoke', 'full');
create temp view admin_functions as
  select p.oid, p.proname::text as fn, p.prosrc,
    format('select private.%I(%s)', p.proname,
      (select string_agg('null::' || format_type(t, null), ', ' order by o)
       from unnest(p.proargtypes::oid[]) with ordinality x(t, o))) as call
  from pg_proc p
  where p.pronamespace = 'private'::regnamespace
    and (p.prosrc ~ 'private\.require_(admin|grantor|host_code_admin)\(' or p.proname ~ '^(admin|staff)_');
grant select on levels, admin_functions to public;
select set_eq('select fn from admin_functions', 'select fn from levels', 'every admin function has a level');
select is((select count(*)::int from admin_functions f join levels l using (fn)
  where f.prosrc !~ case l.level when 'app' then 'private\.require_host_code_admin\(\)'
    when 'grantor' then 'private\.require_grantor\(\)' else 'private\.require_admin\(\)' end), 0,
  'each function makes the check of its level');

select tests.as_user('a0000000-0000-4000-8000-000000000004');
select throws_ok(f.call, '42501', 'not found', 'an app admin is refused: ' || f.fn)
from admin_functions f join levels l using (fn) where l.level <> 'app' order by fn;
select tests.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok(f.call, '42501', 'not found', 'a full admin is refused: ' || f.fn)
from admin_functions f join levels l using (fn) where l.level = 'grantor' order by fn;
select lives_ok($$ select * from private.admin_hosts() $$, 'a full admin keeps the rest');
select lives_ok($$ select * from private.admin_current_host_code() $$, 'a full admin keeps the host code');
-- A player, a guest, and an anonymous user in each table.
select tests.refused(u, f.call, u || ' is refused: ' || f.fn)
from unnest(array['a0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000007',
  'a0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000009']::uuid[]) u,
  admin_functions f order by u, f.fn;

-- 3. Levels
select is(tests.level_of('a0000000-0000-4000-8000-000000000001'), 'grantor true', 'a grantor');
select is(tests.level_of('a0000000-0000-4000-8000-000000000003'), 'full true', 'a full admin');
select is(tests.level_of('a0000000-0000-4000-8000-000000000004'), 'app true', 'an app admin');
select is(tests.level_of('a0000000-0000-4000-8000-000000000005'), null, 'a player');
select is(tests.level_of('a0000000-0000-4000-8000-000000000007'), null, 'a guest');
select is(tests.level_of('a0000000-0000-4000-8000-000000000008'), null, 'an anonymous user among the admins');
select is(tests.level_of('a0000000-0000-4000-8000-000000000009'), null, 'an anonymous user among the app admins');
select is(private.caller_is_admin(), false, 'caller_is_admin is false, never null');

-- 4. An app admin has the code
select tests.as_user('a0000000-0000-4000-8000-000000000004');
select lives_ok($$ select set_config('tests.code', (select code from private.admin_current_host_code()), true) $$,
  'an app admin reads the code');
select isnt((select code from private.admin_rotate_host_code(current_setting('tests.code'))),
  current_setting('tests.code'), 'an app admin rotates it');

-- 5. Lookup
select tests.as_user('a0000000-0000-4000-8000-000000000001');
select results_eq($$ select status, user_id, name, email, created_at from private.admin_lookup_account('  PAT@App.test ') $$,
  $$ values ('ok', 'a0000000-0000-4000-8000-000000000005'::uuid, 'Pat', 'pat@app.test', timestamptz '2026-11-12 09:00Z') $$,
  'case and spaces are ignored');
select is((select name from private.admin_lookup_account('pip@app.test')), null, 'an account with no name');
select results_eq(format($$ select status, email from private.admin_lookup_account(%L) $$, e),
  $$ values ('no-account', null::text) $$, 'no account: ' || coalesce(e, 'null'))
from unnest(array['nobody@app.test', '', '   ', null, 'pat', 'pat@app.tes%', repeat('x', 5000)]) e;
select results_eq(format($$ select status, user_id, email from private.admin_lookup_account(%L) $$, e),
  $$ values ('already-admin', null::uuid, null::text) $$, 'already an admin: ' || e)
from unnest(array['abe@app.test', 'fay@app.test', 'gil@app.test', 'gail@app.test']) e;

-- 6. Grant
select is((select status from private.admin_grant_app_admin('a0000000-0000-4000-8000-000000000005', 'pip@app.test')),
  'changed', 'another account''s email');
select is((select status from private.admin_grant_app_admin('a0000000-0000-4000-8000-000000000005', null)),
  'changed', 'no email');
select is((select status from private.admin_grant_app_admin('99999999-9999-4999-8999-999999999999', 'pat@app.test')),
  'changed', 'a deleted account whose email was registered again');
select is((select status from private.admin_grant_app_admin('a0000000-0000-4000-8000-000000000007', '')),
  'changed', 'a guest');
select is((select status from private.admin_grant_app_admin('a0000000-0000-4000-8000-000000000003', 'fay@app.test')),
  'already-admin', 'a full admin');
select is((select status from private.admin_grant_app_admin('a0000000-0000-4000-8000-000000000001', 'gail@app.test')),
  'already-admin', 'the grantor');
select results_eq($$ select status, name, email, added_by, added_by_name
    from private.admin_grant_app_admin('a0000000-0000-4000-8000-000000000005', 'Pat@app.test') $$,
  $$ values ('added', 'Pat', 'pat@app.test', 'a0000000-0000-4000-8000-000000000001'::uuid, 'Gail') $$, 'granted');
select is(tests.level_of('a0000000-0000-4000-8000-000000000005'), 'app true', 'at once');
select tests.as_user('a0000000-0000-4000-8000-000000000002');
select results_eq($$ select status, added_by_name
    from private.admin_grant_app_admin('a0000000-0000-4000-8000-000000000005', 'pat@app.test') $$,
  $$ values ('existing', 'Gail') $$, 'granting again keeps who was first');
select set_eq($$ select user_id from private.admin_app_admins() $$,
  array['a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000005']::uuid[],
  'the list: app admins only, and no anonymous user');
select tests.as_owner();
update private.app_admins set created_at = now() - interval '1 day' where user_id = 'a0000000-0000-4000-8000-000000000004';
select tests.as_user('a0000000-0000-4000-8000-000000000002');
select results_eq($$ select name from private.admin_app_admins() $$, $$ values ('Pat'), (null) $$, 'newest first');

-- 7. Remove, by a grantor who didn't add them
select is(private.admin_revoke_app_admin('a0000000-0000-4000-8000-000000000005'), true, 'any grantor can remove');
select is(private.admin_revoke_app_admin('a0000000-0000-4000-8000-000000000005'), false, 'again is harmless');
select is(private.admin_revoke_app_admin('a0000000-0000-4000-8000-000000000003'), false, 'a full admin is not an app admin');
select tests.as_user('a0000000-0000-4000-8000-000000000005');
select throws_ok($$ select * from private.admin_current_host_code() $$, '42501', 'not found', 'refused on the next call');
select is(tests.level_of('a0000000-0000-4000-8000-000000000003'), 'full true', 'the full admin still is one');

-- 8. Audit: one row each, with the actor and subject and nothing else
select tests.as_owner();
select results_eq($$ select action, actor, subject_type, subject_id, details from private.audit_log
    where action like 'app_admin%' order by id $$,
  $$ values
    ('app_admin_added', 'a0000000-0000-4000-8000-000000000001'::uuid, 'user', 'a0000000-0000-4000-8000-000000000005'::uuid, '{}'::jsonb),
    ('app_admin_removed', 'a0000000-0000-4000-8000-000000000002'::uuid, 'user', 'a0000000-0000-4000-8000-000000000005'::uuid, '{}'::jsonb) $$,
  'one row per change');

-- 9. Promotion, unmarking, and deletion
select tests.as_user('a0000000-0000-4000-8000-000000000001');
select private.admin_grant_app_admin('a0000000-0000-4000-8000-000000000006', 'pip@app.test');
select tests.as_owner();
insert into private.admins (user_id) values ('a0000000-0000-4000-8000-000000000006');
select is((select count(*)::int from private.app_admins where user_id = 'a0000000-0000-4000-8000-000000000006'), 0,
  'becoming a full admin replaces the app-admin row');
delete from private.admins where user_id = 'a0000000-0000-4000-8000-000000000006';
select is(tests.level_of('a0000000-0000-4000-8000-000000000006'), null, 'so nothing is left after the full admin is removed');
select tests.as_user('a0000000-0000-4000-8000-000000000001');
select private.admin_grant_app_admin('a0000000-0000-4000-8000-000000000006', 'pip@app.test');
select tests.as_owner();
update private.admins set can_grant = false where user_id = 'a0000000-0000-4000-8000-000000000001';
select is(tests.level_of('a0000000-0000-4000-8000-000000000001'), 'full true', 'unmarked: still a full admin');
select tests.as_user('a0000000-0000-4000-8000-000000000001');
select throws_ok($$ select * from private.admin_app_admins() $$, '42501', 'not found', 'unmarked: refused at once');
select is(tests.level_of('a0000000-0000-4000-8000-000000000006'), 'app true', 'their app admins stay');
select tests.as_owner();
delete from auth.users where id = 'a0000000-0000-4000-8000-000000000001';
select tests.as_user('a0000000-0000-4000-8000-000000000002');
select results_eq($$ select added_by, added_by_name from private.admin_app_admins()
    where user_id = 'a0000000-0000-4000-8000-000000000006' $$,
  $$ values (null::uuid, null::text) $$, 'a deleted grantor''s app admins stay, added by nobody');
select tests.as_owner();
delete from auth.users where id = 'a0000000-0000-4000-8000-000000000006';
select is((select count(*)::int from private.app_admins where user_id = 'a0000000-0000-4000-8000-000000000006'), 0,
  'deleting the account ends its access');

select * from finish();
rollback;
