-- The release workflow posts its own What's new (GH-322). One owner-only function that can do
-- exactly that, so publish-whats-new.yml needs no admin session.

-- Which release a What's new belongs to. Set only by private.release_post_whats_new; not in the
-- public notices read or the admin rows.
alter table public.notices add column release_version text;
create unique index notices_release_version_idx on public.notices (release_version)
  where release_version is not null;

-- The actor recorded for a release's own writes: not an account. The devtools Admin page shows
-- it as "Release" (devtools/src/admin/NoticesSection.tsx).
create function private.release_actor()
returns uuid
language sql
immutable
set search_path = ''
as $$ select '00000000-0000-0000-0000-000000000001'::uuid; $$;
revoke all on function private.release_actor() from public, anon, authenticated, app_service, game_engine;

-- Posts a release's What's new once and returns its id. Called again for the same version
-- (a re-run, a redeploy), it returns that id and changes nothing.
create function private.release_post_whats_new(
  release_version text, notice_title text, notice_body text, notice_link text default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  version text := release_post_whats_new.release_version;
  posted uuid;
begin
  if version is null or version !~ '^\d+\.\d+\.\d+$' then
    raise exception 'invalid release version' using errcode = '22023';
  end if;

  insert into public.notices (kind, title, body, link, created_by, release_version)
  values ('whats_new', btrim(notice_title), coalesce(notice_body, ''), notice_link,
    private.release_actor(), version)
  on conflict (release_version) where release_version is not null do nothing
  returning id into posted;

  if posted is null then
    select n.id into posted from public.notices n where n.release_version = version;
    return posted;
  end if;

  insert into private.notice_history (notice_id, actor, action, revision)
  values (posted, private.release_actor(), 'post', 1);
  perform private.audit('notice_posted', 'system', posted,
    jsonb_build_object('kind', 'whats_new', 'revision', 1, 'source', 'release', 'version', version),
    private.release_actor());
  return posted;
end;
$$;
-- No grant: only the owner (the role deploys migrate with) can call it.
revoke all on function private.release_post_whats_new(text, text, text, text)
  from public, anon, authenticated, app_service, game_engine;
