-- A release posts its own What's new, once per version, as the owner only (GH-322).
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

select has_column('public', 'notices', 'release_version', 'notices records the release');
select is(private.release_actor(), '00000000-0000-0000-0000-000000000001'::uuid, 'the release actor is fixed');
select is(
  (select provolatile from pg_proc where oid = 'private.release_actor()'::regprocedure), 'i', 'release_actor is immutable');

-- Nothing an app or a person signs in as can call it.
select ok(not has_function_privilege(r, 'private.release_post_whats_new(text, text, text, text)', 'execute'),
  r || ' cannot post a release notice')
from unnest(array['anon', 'authenticated', 'app_service', 'game_engine']) r;
select ok(not has_function_privilege(r, 'private.release_actor()', 'execute'), r || ' cannot call release_actor')
from unnest(array['anon', 'authenticated', 'app_service', 'game_engine']) r;
select ok(not has_column_privilege(r, 'public.notices', 'release_version', 'select, insert, update'),
  r || ' has no access to release_version')
from unnest(array['anon', 'authenticated', 'app_service', 'game_engine']) r;

select throws_ok($$ select private.release_post_whats_new('1.2', 'Title', 'Body') $$,
  '22023', 'invalid release version', 'a version needs three numbers');
select throws_ok($$ select private.release_post_whats_new('v9999.1.0', 'Title', 'Body') $$,
  '22023', 'invalid release version', 'a version has no prefix');
select throws_ok($$ select private.release_post_whats_new(null, 'Title', 'Body') $$,
  '22023', 'invalid release version', 'a version is required');
select throws_ok($$ select private.release_post_whats_new('9999.1.0', repeat('x', 61), 'Body') $$,
  '23514', null, 'title is limited to 60 characters');
select throws_ok($$ select private.release_post_whats_new('9999.1.0', '  ', 'Body') $$,
  '23514', null, 'title is required');
select throws_ok($$ select private.release_post_whats_new('9999.1.0', 'Title', repeat('x', 281)) $$,
  '23514', null, 'body is limited to 280 characters');
select throws_ok($$ select private.release_post_whats_new('9999.1.0', 'Title', 'Body', 'http://example.com') $$,
  '23514', null, 'links must use https');

select set_config('tests.notice', private.release_post_whats_new('9999.1.0', 'New things', 'Read on')::text, true);
select is(
  (select row(kind, title, body, link, created_by, revision)::text from public.notices
   where id = current_setting('tests.notice')::uuid),
  row('whats_new'::text, 'New things'::text, 'Read on'::text, null::text,
    '00000000-0000-0000-0000-000000000001'::uuid, 1)::text,
  'it posts a What''s new as the release actor');
select is(private.release_post_whats_new('9999.1.0', 'Changed', 'Changed'), current_setting('tests.notice')::uuid,
  'the same version returns the same notice');
select is((select title from public.notices where id = current_setting('tests.notice')::uuid), 'New things',
  'posting again changes nothing');
select is((select count(*) from public.notices where release_version = '9999.1.0'), 1::bigint,
  'posting again adds no notice');
select is((select string_agg(actor::text || ' ' || action || ' ' || revision, ',') from private.notice_history
  where notice_id = current_setting('tests.notice')::uuid),
  '00000000-0000-0000-0000-000000000001 post 1', 'one history row');
select is((select count(*) from private.audit_log where subject_id = current_setting('tests.notice')::uuid),
  1::bigint, 'one audit row');
select is((select details from private.audit_log where subject_id = current_setting('tests.notice')::uuid),
  '{"kind": "whats_new", "revision": 1, "source": "release", "version": "9999.1.0"}'::jsonb,
  'the audit row says it came from a release');
select is((select actor from private.audit_log where subject_id = current_setting('tests.notice')::uuid),
  '00000000-0000-0000-0000-000000000001'::uuid, 'the audit row names the release actor');
select * from finish();
rollback;
