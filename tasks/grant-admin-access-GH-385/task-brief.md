---
task-type: enhancement
task-title: "Chosen admins give people the app's Admin screen"
---
# Task spec: grant admin access in the app

Product brief: [product-brief.md](product-brief.md). Screens, copy and edge cases: `docs/product-docs/features/private-access/interaction-design.md`, "App admins (`/admin/people`)". Rules: `feature-brief.md` there, "Granting admin access in the app".

## Approach

- **App admins get their own table, `private.app_admins`.** `private.admins` still means full admin, and `private.require_admin()` is **not changed**. So every existing admin function, and any new one that calls it, refuses app admins without being touched. Only the two host-code functions are widened.
- **A grantor is a full admin with `private.admins.can_grant`**, default false, set only in SQL. No function writes that column or `private.admins`.
- **The database decides every level.** The api and web add no authorization of their own; hiding a row in the web app is only presentation.
- **Outcomes are returned as a `status` column, not raised**, except "not allowed" (42501). `mapError` would otherwise turn them into 404s, and no error text carries an email.

## Subtasks

### 1. `shared/openapi.yaml` (contract change, additive)

Key files: `shared/openapi.yaml`; generated: `shared/generated/ts/openapi.ts`, `api/internal/contracts/*`. Run `mise run gen` and commit the output.

| Route | Body | Responses |
|---|---|---|
| `GET /v1/admin/app-admins` | — | 200 `{ appAdmins: AppAdmin[] }`, newest first |
| `POST /v1/admin/app-admins/lookup` | `{ email }` (string, max 254) | 200 `AppAdminCandidate`; 422 `no-account`; 409 `already-admin` |
| `POST /v1/admin/app-admins` | `{ userId, email }` | 200 `AppAdmin` (added now, or already an app admin: retry is safe); 409 `account-changed`; 409 `already-admin` (a full admin or grantor, the caller included) |
| `DELETE /v1/admin/app-admins/{userId}` | — | 204, removed or already absent |

All four: 400, 404 and 429 like the other admin routes. Emails are only ever in bodies, never in a path or query.

- `AppAdmin`: `userId`, `name` (string or null), `email`, `addedAt`, `addedBy` (`{ name: string | null }`, or null when that account was deleted).
- `AppAdminCandidate`: `userId`, `name` (string or null), `email`, `createdAt`.
- `email` in request bodies is a plain string with a max length, not `format: email`; the lookup decides.
- `Profile`: new optional `adminLevel: app | full | grantor`, present only for an admin. `isAdmin` stays and is true for all three levels; its description changes to say so.
- `StaffUser.isAdmin` is unchanged: it means full admin. Say so in its description.

### 2. Migration: `supabase migration new app_admins`

Key files: the new migration, `supabase/tests/app_admins.test.sql`, `supabase/tests/private_access.test.sql`.

**Tables**

- `private.admins`: add `can_grant boolean not null default false`.
- `private.app_admins`: `user_id uuid primary key references auth.users on delete cascade`, `granted_by uuid references auth.users on delete set null`, `created_at timestamptz not null default now()`. Index `granted_by`. RLS on, no policies; `revoke all … from public, anon, authenticated, app_service, game_engine`, as for `private.admins`.
- Trigger after insert on `private.admins`: delete that user's `app_admins` row. Someone promoted and later taken off `private.admins` in SQL is then not an admin at all.

**Checks** (security definer, `search_path = ''`, owner only, raise `42501 not found`; a guest never passes)

- `private.require_host_code_admin()`: caller is in `private.admins` or `private.app_admins`.
- `private.require_grantor()`: caller is in `private.admins` with `can_grant`.

**Level**

- `private.caller_admin_level()` returns `'grantor' | 'full' | 'app' | null`, about the caller only. Execute: `authenticated`.
- `private.caller_is_admin()` becomes `caller_admin_level() is not null`. Same signature and grant.

**Widened:** `admin_current_host_code()` (latest body in `20261117225224_host_code_rotation.sql`) and `admin_rotate_host_code(text)` (latest body in `20261121143107_audit_and_staff_access.sql`): `create or replace` with exactly one line changed, `require_admin()` → `require_host_code_admin()`.

**New, execute to `authenticated` only; each calls `require_grantor()` as its first statement, before looking at its arguments**

| Function | Behavior |
|---|---|
| `admin_app_admins()` | The list, newest first. Excludes anyone in `private.admins`. Names are `profiles.account_name` |
| `admin_lookup_account(candidate text)` | Trim and lower-case, match a non-anonymous `auth.users.email`. `status`: `ok`, `no-account` (also for a blank or over-long email), `already-admin` |
| `admin_grant_app_admin(target uuid, candidate text)` | Lock the `auth.users` row `for share`. `status`: `changed` if it's gone, a guest, or its email no longer matches; `already-admin` if in `private.admins`; otherwise insert `on conflict do nothing`: `added`, or `existing`. Returns the row. Audits only on `added`. A foreign-key failure (deleted in between) is `changed` |
| `admin_revoke_app_admin(target uuid)` | Delete. Returns whether a row went; audits only then |

**Audit:** widen `audit_log_action_check` with `app_admin_added` and `app_admin_removed`, copying the full list from `20261122173952_service_notices.sql`. Subject: the app admin. No details, no emails.

**Compatible with the running code:** additive tables and column; replaced functions keep signatures and grants; nobody is an app admin or grantor until after the deploy. The old api ignores the new functions.

### 3. `api/`

Key files: `api/internal/admin/{handler,store}.go` and tests, `api/internal/account/{handler,store}.go`, `api/cmd/api/routes.go`, `routes_test.go`, `limits_test.go`.

- Four handlers and `Store` methods, through `db.AsUser`. Map `status` to the problems above. 42501 → the missing page, as today.
- The email goes to the store as received: don't validate it before the database has checked the caller, so a non-grantor gets 404 for any well-formed body.
- `GET /v1/me`: `readProfile` calls `caller_admin_level()` instead of `caller_is_admin()`; `isAdmin` and `adminLevel` come from it, and both are absent for a non-admin.
- **Rate limits.** The 5-a-minute `admin` bucket can't hold "open `/admin`, open App admins, add two people" (6 calls). Two new groups, chosen in `routeGroup` and applied where the admin limit is today (during authentication, keyed by user):

| Group | Routes | Per minute / burst |
|---|---|---|
| `admin-lookup` | `POST /v1/admin/app-admins/lookup` | 5 / 5 |
| `app-admins` | the other `/v1/admin/app-admins` routes | 20 / 10 |

  Missing and bad tokens keep sharing the `admin` limiter's one `unauthenticated` bucket, whatever the admin path.

### 4. `ops/grafana/alerts.tf`

The brief says a grant alerts the owner "like staff access", but **the staff-access alert was never built** (`logging-conventions.md` §6, `security-model.md` §5). So this task adds its own rule, per environment, labels `env` and `kind = "app_admin_added"`:

- `sum by (request_id) (count_over_time({deployment_environment="…", service_name="api"} |= "app admin added" [10m]))`, above 0, `for = "0s"`, `no_data_state = "OK"`.
- By `request_id`, so each grant is its own alert instance and a second grant while the first is firing still emails. Production groups new instances into an email within 5 minutes; staging follows its daily grouping. No email address or user ID in the summary.
- Confirm on staging that `request_id` is available as structured metadata; if it isn't, parse it from the line. Don't fall back to an ungrouped sum.

### 5. `web/`

Key files: `web/src/lib/account.ts`, `web/src/lib/admin.ts`, `web/src/pages/Admin.tsx`, new `web/src/pages/AppAdmins.tsx` and its test, `web/src/main.tsx` (route `/admin/people`).

- `Account` gains `adminLevel`. With an api that doesn't send it, an admin is treated as full: no App admins row.
- `/admin`: the **App admins** row for grantors only; the devtools line not shown to app admins.
- `/admin/people`: not an admin → Home; not a grantor → `/admin`; a 404 from its routes → `/admin`, which sends a non-admin Home. Use the `ui/menu` pieces. `looksLikeEmail` enables **Continue**.
- Emails are held in memory only, and rendered only in the add and remove sheets. Never in the URL, storage, the console, or Faro.
- **Rotate the host code** after a removal: read the current code, then rotate it, with no second confirmation. Don't show the code.
- Lost answer: show "Check your connection, then try again."; repeating is safe.

### 6. `devtools/`

No code change expected: its first load also asks for hosts and notices, which refuse an app admin, and it then signs out. Add a test that an app admin (host code answers, hosts 404) sees "Can't sign in as an admin here." and never the code.

### 7. Docs

Listed under "Docs to update".

## Contracts preserved

WebSocket and job contracts, every existing route, and `Profile.isAdmin`. Changed: the additive REST changes in subtask 1 only. `private.require_admin()` has no diff.

## Success criteria

The brief's, with these made exact:

- Every function in `private` whose source calls a `require_*` admin check, or is named `admin_*` or `staff_*`, is in one hard-coded list by level in the pgTAP test. A new one not in the list fails the test.
- Every `/v1/admin/*` operation in the contract is in `routes_test.go`'s `adminCalls` with its level (notices and staff access are missing from it today). A new one fails the test.
- An app admin gets 42501 from every full-admin and grantor function, and the missing page from every such route.
- No email in any log line, audit row, alert, URL, or path.

## Test plan

| Where | Tests |
|---|---|
| `supabase/tests/app_admins.test.sql` (new) | The classification list. For an app admin, call every full and grantor function with null arguments: 42501 each. Full admin refused by the four grantor functions; player, guest, and an anonymous user in each table refused everywhere. App admin reads and rotates the code. `caller_admin_level()` for each kind. Lookup: case and spaces ignored, unknown, guest, blank, app admin, full admin, self. Grant: added, existing (one audit row), `changed` for a deleted account, for a wrong email, and for an email re-registered by another account; `already-admin`. Revoke twice: one audit row; refused on the next call. Promotion trigger. Account deletion: the app admin's row goes; the grantor's leaves `granted_by` null. Table RLS and grants. No details in the audit rows |
| `supabase/tests/private_access.test.sql` | Existing `caller_is_admin` and admin assertions still pass unchanged |
| `api/internal/admin` | Handlers: each status to its problem; responses match the contract; log lines have exactly the listed fields, and the email appears in none. Store (real database): an app admin reads the code but not the hosts; two grantors adding, and removing, the same person at once give one row and one audit entry |
| `api/internal/account` | `isAdmin` and `adminLevel` per level; neither key for anyone else |
| `api/cmd/api` | Denials look like a missing page for no token, bad token, guest, member, app admin and full admin, per route level. New groups in `TestEveryRouteHasAGroup`. The "add two people in a minute" sequence passes; the 6th lookup in a minute is 429; unauthenticated calls share one bucket |
| `web` | `AppAdmins.test.tsx`: redirects per level; list without emails; add (both steps, each error, Not them keeps the email); remove then Rotate; lost answer; unmarked grantor. `Admin.test.tsx`: the row and the devtools line per level |
| `devtools` | Subtask 6 |

```bash
mise run gen
mise run db:test
mise run test:api -- ./internal/admin/... ./internal/account/... ./cmd/api/...
mise run test:web -- src/pages/AppAdmins.test.tsx src/pages/Admin.test.tsx src/lib/account.test.ts
mise run test:devtools -- src/admin/AdminPage.test.tsx
```

The store tests are skipped unless `SUPABASE_ANON_KEY` is set: run them against local Supabase.

**Agent QA** (local stack, `agent-qa.md`): mark a local grantor in Studio; add, check, remove, rotate; the app admin's Home and `/admin`; phone upright and 844 × 390 with no emails outside the sheets. Evidence on the PR. Not in production: QA accounts may not use the Admin page there.

**By hand, after the staging deploy (Wyatt):** mark yourself a grantor on staging, add an account, and check the alert rule fires (staging emails are grouped to one a day, so look at the rule's state).

## Database migration plan

Subtask 2. One migration, `app_admins`; new table with RLS, explicit revokes and a pgTAP test; compatible with the code already running, in either deploy order.

## Logging requirements

| Level | Message | Fields | When |
|---|---|---|---|
| `warn` | `app admin added` | `user_id` (grantor), `target_user_id`, `request_id` | Status `added` only |
| `info` | `app admin removed` | same | A row was removed |
| `error` | `app admin list failed`, `app admin lookup failed`, `app admin grant failed`, `app admin removal failed` | `err`, `user_id`, `request_id` | Unexpected failures |

`app admin added` is a security event: keep its message and fields exactly, because the alert matches it. A successful or refused lookup logs nothing beyond the request line. No tokens, emails, names, codes or answers are logged at any level.

## Docs to update

- `docs/product-docs/features/private-access/{feature-brief,interaction-design}.md`: remove the "Not yet implemented" marks; "Built in"; `docs/product-docs/features/accounts/feature-brief.md`: its mark
- `docs/system-docs/architecture/api-contract.md`: the routes, `adminLevel`, the problem kinds, the rate-limit groups
- `docs/system-docs/architecture/data-and-isolation.md`: tables, functions, audit actions
- `docs/system-docs/security/security-model.md`: the Admin role becomes three; rate limits; audit log list
- `docs/system-docs/operations/`: `data-retention.md` (`app_admins` row), `logging-conventions.md` §6, `observability.md` §4 (the rule), `incident-response.md` (a grant nobody recognizes: reset the grantor's password, unmark them, remove the app admin, rotate the code, read the audit log), `operator-scripts.md` and `deployment.md` (marking and unmarking a grantor)
- `docs/system-docs/engineering/developer-setup.md`: marking a local grantor

Marking a grantor, for those docs:

```sql
update private.admins set can_grant = true
where user_id = (select id from auth.users where email = lower('you@example.com') and not is_anonymous);
```

## Rollout

Nothing changes for anyone until the owner marks a grantor in an environment.

## Out of scope

The brief's list, and the alert for `staff access granted`.

## Branch

`enhancement/GH-385-grant-admin-access`, from and into `develop`
