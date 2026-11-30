-- App admins: accounts a grantor lets read and rotate the host code in the app, and nothing
-- else (GH-385, docs/product-docs/features/private-access/feature-brief.md, "Granting admin
-- access in the app"). private.admins still means full admin and private.require_admin() is
-- unchanged, so every other admin function refuses app admins.
-- Compatible with the code already running: additive, and the replaced functions keep their
-- signatures and grants.

-- A grantor is a full admin the owner marked in SQL. No function writes this column.
alter table private.admins add column can_grant boolean not null default false;

create table private.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index app_admins_granted_by_idx on private.app_admins (granted_by);
alter table private.app_admins enable row level security;
revoke all on private.app_admins from public, anon, authenticated, app_service, game_engine;

-- Promoted in SQL: the full-admin row replaces the app-admin one, so taking someone off
-- private.admins later leaves nothing behind.
create function private.admins_replace_app_admin()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  delete from private.app_admins where user_id = new.user_id;
  return null;
end;
$$;
revoke all on function private.admins_replace_app_admin()
  from public, anon, authenticated, app_service, game_engine;
create trigger admins_replace_app_admin
  after insert on private.admins
  for each row execute function private.admins_replace_app_admin();

-- What kind of admin the caller is, for the web app. It answers only about the caller.
create function private.caller_admin_level()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when a.can_grant then 'grantor'
    when a.user_id is not null then 'full'
    when p.user_id is not null then 'app'
  end
  from auth.users u
  left join private.admins a on a.user_id = u.id
  left join private.app_admins p on p.user_id = u.id
  where u.id = (select auth.uid()) and not coalesce(u.is_anonymous, false);
$$;
revoke all on function private.caller_admin_level() from public;
grant execute on function private.caller_admin_level() to authenticated;

create or replace function private.caller_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.caller_admin_level() is not null;
$$;

-- Any admin: the host-code functions only.
create function private.require_host_code_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.caller_admin_level() is null then
    raise exception 'not found' using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.require_host_code_admin()
  from public, anon, authenticated, app_service, game_engine;

create function private.require_grantor()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.caller_admin_level() is distinct from 'grantor' then
    raise exception 'not found' using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.require_grantor()
  from public, anon, authenticated, app_service, game_engine;

-- The bodies of 20261117225224_host_code_rotation.sql and 20261121143107_audit_and_staff_access.sql
-- with one line changed in each: require_admin() is now require_host_code_admin().
create or replace function private.admin_current_host_code()
returns table (
  code text,
  current_started_at timestamptz,
  rotates_at timestamptz,
  previous_valid_until timestamptz,
  server_time timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  t timestamptz := clock_timestamp();
begin
  perform private.require_host_code_admin();
  perform private.advance_host_code(t);
  return query
    select r.current_code, r.current_started_at, r.rotates_at,
           -- A grace period that has ended is reported as none.
           case when r.previous_valid_until > t then r.previous_valid_until end, t
    from private.host_code_rotation r where r.singleton;
end;
$$;

create or replace function private.admin_rotate_host_code(expected_code text)
returns table (
  code text,
  current_started_at timestamptz,
  rotates_at timestamptz,
  previous_valid_until timestamptz,
  server_time timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  t timestamptz := clock_timestamp();
  cleaned text := upper(regexp_replace(coalesce(expected_code, ''), '[\s-]', '', 'g'));
  state private.host_code_rotation;
  new_code text;
begin
  perform private.require_host_code_admin();
  perform private.advance_host_code(t);
  select * into strict state from private.host_code_rotation where singleton for update;
  if cleaned = state.current_code then
    new_code := private.new_host_code('manual rotation');
    update private.host_code_rotation
    set current_code = new_code,
        current_started_at = t,
        rotates_at = t + interval '45 minutes',
        previous_code = null,
        previous_valid_until = null
    where singleton;
    -- No code values in the audit row.
    perform private.audit('host_code_rotated', 'system', null);
  end if;
  return query
    select r.current_code, r.current_started_at, r.rotates_at,
           r.previous_valid_until, t
    from private.host_code_rotation r where r.singleton;
end;
$$;

alter table private.audit_log drop constraint audit_log_action_check;
alter table private.audit_log add constraint audit_log_action_check check (action in (
  'host_access_granted', 'host_access_removed', 'host_code_rotated',
  'account_created', 'guest_merged', 'password_changed', 'account_deleted', 'guests_deleted',
  'staff_access_granted', 'staff_access_revoked', 'staff_read',
  'qa_account_marked', 'qa_cleanup',
  'notice_posted', 'notice_edited', 'notice_resolved', 'notice_synced',
  'app_admin_added', 'app_admin_removed'
));

-- The app admins as a grantor sees them. Owner only: the functions below check the caller.
create function private.app_admin_rows()
returns table (
  user_id uuid,
  name text,
  email text,
  added_at timestamptz,
  added_by uuid,
  added_by_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.user_id, f.account_name, u.email::text, p.created_at, p.granted_by, g.account_name
  from private.app_admins p
  join auth.users u on u.id = p.user_id
  left join public.profiles f on f.user_id = p.user_id
  left join public.profiles g on g.user_id = p.granted_by
  where not coalesce(u.is_anonymous, false)
    and not exists (select 1 from private.admins a where a.user_id = p.user_id)
  order by p.created_at desc, p.user_id;
$$;
revoke all on function private.app_admin_rows()
  from public, anon, authenticated, app_service, game_engine;

create function private.admin_app_admins()
returns table (
  user_id uuid,
  name text,
  email text,
  added_at timestamptz,
  added_by uuid,
  added_by_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_grantor();
  return query select * from private.app_admin_rows();
end;
$$;
revoke all on function private.admin_app_admins() from public;
grant execute on function private.admin_app_admins() to authenticated;

-- status: ok (the only one with the account's details), no-account, already-admin.
create function private.admin_lookup_account(candidate text)
returns table (status text, user_id uuid, name text, email text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  needle text := lower(btrim(coalesce(candidate, '')));
  found_user uuid;
begin
  perform private.require_grantor();
  select u.id into found_user from auth.users u
  where u.email = needle and not coalesce(u.is_anonymous, false);
  if found_user is null then
    return query select 'no-account', null::uuid, null::text, null::text, null::timestamptz;
  elsif exists (select 1 from private.admins a where a.user_id = found_user)
     or exists (select 1 from private.app_admins p where p.user_id = found_user) then
    return query select 'already-admin', null::uuid, null::text, null::text, null::timestamptz;
  else
    return query
      select 'ok', u.id, f.account_name, u.email::text, u.created_at
      from auth.users u left join public.profiles f on f.user_id = u.id
      where u.id = found_user;
  end if;
end;
$$;
revoke all on function private.admin_lookup_account(text) from public;
grant execute on function private.admin_lookup_account(text) to authenticated;

-- Grants to the account that was looked up, only while it still has that email. status: added,
-- existing (a retry, or another grantor was first), changed, already-admin.
create function private.admin_grant_app_admin(target uuid, candidate text)
returns table (
  status text,
  user_id uuid,
  name text,
  email text,
  added_at timestamptz,
  added_by uuid,
  added_by_name text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  needle text := lower(btrim(coalesce(candidate, '')));
  outcome text := 'existing';
begin
  perform private.require_grantor();
  -- The lock keeps the account, and its email, as they are until this commits.
  perform 1 from auth.users u
  where u.id = target and u.email = needle and not coalesce(u.is_anonymous, false)
  for share;
  if not found then
    outcome := 'changed';
  elsif exists (select 1 from private.admins a where a.user_id = target) then
    outcome := 'already-admin';
  else
    insert into private.app_admins (user_id, granted_by) values (target, (select auth.uid()))
    on conflict do nothing;
    if found then
      outcome := 'added';
      perform private.audit('app_admin_added', 'user', target);
    end if;
  end if;
  if outcome in ('changed', 'already-admin') then
    return query select outcome, null::uuid, null::text, null::text, null::timestamptz, null::uuid, null::text;
  else
    return query select outcome, r.* from private.app_admin_rows() r where r.user_id = target;
  end if;
end;
$$;
revoke all on function private.admin_grant_app_admin(uuid, text) from public;
grant execute on function private.admin_grant_app_admin(uuid, text) to authenticated;

-- Whether someone was removed; removing again is harmless.
create function private.admin_revoke_app_admin(target uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform private.require_grantor();
  delete from private.app_admins where user_id = target;
  if not found then
    return false;
  end if;
  perform private.audit('app_admin_removed', 'user', target);
  return true;
end;
$$;
revoke all on function private.admin_revoke_app_admin(uuid) from public;
grant execute on function private.admin_revoke_app_admin(uuid) to authenticated;
