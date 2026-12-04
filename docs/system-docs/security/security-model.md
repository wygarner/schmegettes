# Security Model

**Source of truth:** `golib/auth/`, `golib/db/`, `api/internal/server/`, `api/cmd/api/routes.go`, `api/internal/admin/`, `api/internal/staffaccess/`, `game/internal/socket/`, `supabase/migrations/`, `supabase/config.toml`, `.claude/settings.json`, `.github/workflows/`

Who can reach each part of Schmegettes, how each part checks its caller, what each role may do, and the gaps still open. Secrets and their rotation are in [configuration-and-secrets.md](./configuration-and-secrets.md).

## 1. Trust boundaries

| Component | Who can call it | How it checks the caller | What it can reach |
|---|---|---|---|
| `web` | Anyone (public static site on Vercel) | Nothing; it holds only public values (`VITE_*`) | Supabase Auth, `api`, `game`, all with the player's JWT |
| `api` | Anyone on the internet | A Supabase JWT in `Authorization: Bearer` on every route except `/healthz` and `/version`, verified against the JWKS (`golib/auth`). CORS limited to `ALLOWED_ORIGINS` | Postgres as `app_service`, switching to `authenticated` per transaction |
| `game` | Anyone on the internet (WebSocket) | The JWT arrives as the subprotocol `bearer.{jwt}` and is verified before the upgrade; the `Origin` header must be in `ALLOWED_ORIGINS`; the caller must be a member of the room | Postgres as `app_service`, switching to `authenticated` or `game_engine` per transaction |
| `worker` | Nobody: no inbound traffic | — | Postgres as `app_service`; the owner role only for `import-clues` and `rate-clues`, run from `load-clues.yml` and `rate-clues.yml` (staging, production) or a developer machine (local). The queue loop is **not yet implemented** |
| Supabase Auth | Anyone, with the public anon key | Supabase; anonymous sign-in and email/password sign-in are enabled; email confirmation is off and no email is ever sent | Issues the JWTs every other component trusts. A signed-in player's access token carries their email |
| Supabase Data API (PostgREST) | **Any signed-in player**, with their own JWT | Supabase; the `public` schema is exposed (`supabase/config.toml`, `[api] schemas`) | Whatever the `authenticated` grants and RLS policies allow, including the `create_room` and `join_room` functions. See Known gaps |
| Postgres | `api`, `game`, `worker` (as `app_service`); `deploy.yml`, `load-clues.yml` and `rate-clues.yml` (owner); the Data API | Role password; TLS | Everything, within each role's grants |
| Redis | `game` only | Password in `REDIS_URL`, private network or TLS | Room fan-out. **Not yet implemented**: no service uses Redis |
| CI (GitHub Actions) | Pushes and PRs to the repo | GitHub | Production credentials only inside the GitHub Environment `production` (`deploy-prod.yml`). Task-issue workflows use only the built-in `GITHUB_TOKEN` |
| Agents (Claude) | The developer, in their checkout | `.claude/settings.json` allow / ask / deny rules | The local checkout. Denied: force-push, pushing to `production` or `develop`, `gh` commands that write issues or labels, reading `.env` files and `supabase/signing_keys.json`. Agents never write task issues |

**Merge tickets.** A guest moving into an account proves it owned the guest with a one-use merge ticket: 32 random bytes, stored only as a SHA-256 hash, valid 24 hours, spent in the same transaction as the move ([data-and-isolation.md](../architecture/data-and-isolation.md), "Account functions"). The client keeps it in `localStorage` until it's redeemed. Anyone holding it can only move that guest's history into their own account. Tickets are never logged.

**Tokens outlive deleted users.** A merged-away guest's or a deleted account's access token stays valid until it expires (at most 1 h, `jwt_expiry`). Writes with it fail (no profile; foreign keys), and reads find nothing of theirs. The client drops the session at once. Changing a password revokes the account's other sessions; their access tokens likewise last until they expire.

**Services do not call each other.** `api` returns the game socket URL to the client, and the client connects to `game` itself. Services share state only through Postgres, plus pgmq and Redis when those are built. Service-to-service tokens therefore don't apply. Revisit this if a direct call between services is ever added.

## 2. Roles

**Identity**

| Role | What it can do | Enforced by |
|---|---|---|
| Anonymous player | Play and join by code. History is kept while the session lasts | Supabase Auth issues a JWT; services treat it as any other user |
| Host | A player (guest or account) who entered the current host code: also create rooms, Start, Rematch | `public.hosts`, checked in `create_room()` and `start_game()` (and before a Rematch). Removing the row removes access |
| Full admin | An account (never a guest) listed in `private.admins`, set by the owner in SQL: reads the host code, rotates it, lists and removes hosts, edits host notes, reads the audit log, deletes an account on request, and takes time-limited staff access to one player, room, or game (section 4). Sees hosts' account emails | `private.require_admin()` in every admin function, checked on each call; the api's `/v1/admin/*` routes answer a missing page to everyone else, rate-limited. Used from devtools on the admin's own computer (CORS allows `http://localhost:5174`), and, for the host code and Rotate now only, from the web app's `/admin`, shown to an account only when `private.caller_admin_level()` says it's an admin. The allowlist is the boundary |
| Grantor | A full admin the owner marked in SQL (`private.admins.can_grant`): also looks up an account by exact email, and lists, adds and removes app admins, in the web app's `/admin/people`. Can't make full admins or grantors. Sees app admins' emails | `private.require_grantor()` in those four functions. Emails are unconfirmed, so the app shows the account's name and creation date first, and the grant goes to the account that was shown. Each grant alerts the owner |
| App admin | An account in `private.app_admins`, added by a grantor: reads and rotates the host code in the app, so it can hand out hosting. Nothing else | `private.require_host_code_admin()` in the two host-code functions; every other admin function refuses it (`supabase/tests/app_admins.test.sql` fails for one that isn't classified) |
| Signed-in player | Same as anonymous, plus history, seen clues, and host access on every device they sign in on. Signs in with email and password | Supabase Auth issues the JWT (`is_anonymous: false`); account-only actions are refused for guests by `private.*` functions, which check both the token and `auth.users.is_anonymous` |

Supabase Auth's Email provider is off and anonymous sign-ups are limited per IP: nobody signs in with email, and Schmegettes sends no email ([private access](../../product-docs/features/private-access/feature-brief.md)).

**In a room** (`public.player_role`)

| Role | What it can do | Enforced by |
|---|---|---|
| `host` | Start the game, judge answers, control the board | `game/` compares the caller's user ID with the room's host (`HostID`) |
| `contestant` | Buzz, answer, wager | `game/`, from the room's member list |
| `spectator` | Watch | `game/`, from the room's member list |

Every socket connection first passes `public.is_room_member`, run as the caller under RLS (`game/internal/socket`).

**Database** roles (`authenticated`, `app_service`, `game_engine`, owner, `anon`) are described in [data-and-isolation.md](../architecture/data-and-isolation.md), "Roles".

## 3. Isolation

A player sees only their own profile and the rooms and games they belong to. Postgres row-level security enforces this per transaction, never `WHERE` clauses in application code. Details and the policy table are in [data-and-isolation.md](../architecture/data-and-isolation.md).

## 4. Rate limits, audit, and staff access

### Rate limits

Every `api` route has a per-user limit (`api/cmd/api/routes.go`, `routeGroup`), applied after authentication and keyed by the caller's user ID. Admin routes are limited during authentication, before the caller is known, so missing and invalid tokens share one `unauthenticated` bucket. A limited call gets 429 with `Retry-After` (problem type `rate-limited`), and the log line names only the group. `/healthz` and `/version` are exempt.

| Group | Routes | Per minute / burst |
|---|---|---|
| `read` (default) | every GET not listed below, and unknown paths | 120 / 40 |
| `write` (default) | every POST, PATCH, DELETE not listed below | 60 / 20 |
| `room-options` | `PATCH /v1/rooms/{roomId}` (a host dragging the season slider) | 120 / 40 |
| `join` | `POST /v1/rooms/join`, `GET /v1/rooms/by-code/{code}`, `POST /v1/games/{gameId}/resume` | 10 / 10 |
| `host-code` | `POST /v1/host-access/redeem` | 5 / 5 |
| `account` | `POST /v1/me/merge-tickets`, `POST /v1/me/merge`, `DELETE /v1/me` | 10 / 3 |
| `admin` | `/v1/admin/*` not listed below, and unauthenticated calls to any of it | 5 / 5 |
| `admin-lookup` | `POST /v1/admin/app-admins/lookup` | 5 / 5 |
| `app-admins` | the other `/v1/admin/app-admins*` routes | 20 / 10 |

These are starting numbers, to be revised from a week of production logs (`"rate limited"` lines by `group`). `api/cmd/api/limits_test.go` replays a full game night (a host and six contestants, 60 slider changes in a minute, rejoins, a rematch) and expects no 429. Supabase Auth limits anonymous sign-ups per IP, which bounds how many identities one address can use. The buckets live in each `api` instance; a second instance needs them in Redis.

### Audit log

`private.audit_log` records host access granted and removed, host code rotations, accounts created, guests merged, password changes (by the player, or by the admin in SQL), account deletions (by the player or the admin), app admins added and removed, and every staff-access grant, read and revocation, each with the actor, subject, time and request ID. No app role can read, change or delete it; the admin reads it through `GET /v1/admin/audit`. A failed write never blocks the action; it logs `ERROR` "audit write failed", which observability alerts on. Details: [data-and-isolation.md](../architecture/data-and-isolation.md), "Audit log and staff access".

### Staff access

Owner-role access is for migrations and the clue import only. To look at a player's, room's or game's data in production, the admin runs `scripts/staff-access.mjs` ([operator-scripts.md](../operations/operator-scripts.md)): it creates a grant with a reason and a duration (default 1 hour, at most 8), then reads through the api, which returns only that subject in a fixed shape (no emails, password hashes or tokens) until the grant expires or is revoked. Each grant logs `WARN` "staff access granted" (alerting the admin on it is **not yet implemented**), and the grant and every read are audited.

## 5. Known gaps

Keep this list current. A PR that closes a gap removes its line.

| Gap | Planned approach |
|---|---|
| **Unverified account emails** | Email confirmation is off, so anyone can register an address they don't own and block its owner. The admin deletes the squatting account on request. Revisit if an email provider is ever added. |
| **Password guessing** | Limited only by Supabase Auth's per-IP limit on sign-ins and sign-ups (30 per 5 minutes, `sign_in_sign_ups`). No per-account lockout. Leaked-password checks are not enabled. |
| **Change password is checked on the client** | The web app verifies the current password by signing in with it before `updateUser`, because Supabase's server-side check (secure password change) needs email. Someone holding a stolen access token can change the password directly. |
| **No self-service password reset** | Resets need email. The admin resets by hand (deployment.md, "Supabase Auth settings"). |
| **Supabase Data API is exposed** | Any signed-in player can query `public` directly with their JWT, so RLS and function grants are the only boundary there. Decide whether to stop exposing `public` (the services don't need the Data API) or keep it and test it as a public surface. |
| **Alerts on audit failures and staff grants** | The api and `golib/db` write the log lines ("audit write failed", "staff access granted"), but the alert rules wait for observability. **Not yet implemented** |
| **Web security headers** | Built: CSP, HSTS, `nosniff`, Referrer-Policy, Permissions-Policy and `X-Robots-Tag` on every web response, written into `vercel.json` by `web/scripts/vercel-deploy.mjs` with the CSP built from each environment's origins; `web/scripts/vercel-deploy.test.ts` fails if a header is dropped. `style-src` allows `'unsafe-inline'` because Mantine renders `<style>` elements at runtime. `script-src` allows `'wasm-unsafe-eval'` (WebAssembly compilation only, never JavaScript `eval`) and `connect-src` allows `https://huggingface.co` and `https://*.hf.co`, both for the host device's narrator; the voice files are pinned by commit and checked by SHA-256 before use ([stack](../engineering/stack.md), Narration). CORS is already tested in `api/internal/server/server_test.go`, and the game's Origin check in `game/internal/socket/socket_test.go`. |
| **Required checks** | Branch protection and rulesets were not available on the private repo's GitHub plan (the API returned 403). Once the repo is public, `develop` and `production` are protected (section 7), but `CI Complete` is not yet a required check, so never merge a release with red CI ([release-strategy.md](../operations/release-strategy.md)). |
| **Security assessment** | First assessment before launch, then every six months and after major architecture changes. Findings go in `docs/security-assessments/{date}/remediation-tracker.md`, updated only through PRs. |
| **LLM appeal judge** (when built) | Player answers are untrusted input to the model. Tools get the least privilege that works. |

## 6. Scans

In `ci.yml` on every PR into `develop` or `production`:

- secret scan: gitleaks, over the PR's commits
- workflow policy: `scripts/workflow-policy.test.mjs` (in `mise run test:scripts`), the rules in section 7
- dependency audits: `bun audit` (web, devtools), `govulncheck` (api, game), `pip-audit` (worker)

Dependabot keeps bun, Go (`api/`, `game/`, `golib/`), uv, and GitHub Actions dependencies current. A high-severity finding blocks a release until it is fixed or explicitly accepted in the release's internal notes.

A full-history secret scan (`scripts/history-scan.sh`, [operator-scripts.md](../operations/operator-scripts.md#history-secret-scan)) ran clean before the repository was made public: 0 findings over 563 commits on every ref (2026-11-23). Run it again before any other history is published, for example a long-lived branch pushed from elsewhere.

## 7. Public repository

The repository has been public since 2026-11-23 (runbook below, steps 1–8 applied that day), so anyone can read every branch, tag, issue and pull request, fork it, and open a pull request that starts workflows.

### Trusted and untrusted pull requests

A **trusted PR** comes from a branch in this repository (`github.event.pull_request.head.repo.full_name == github.repository`). A **fork PR** does not. GitHub gives a fork PR a read-only `GITHUB_TOKEN` and no secrets, and a maintainer must approve its workflows before they run.

- CI runs for fork PRs, without secrets. `evals` needs `ANTHROPIC_API_KEY`, so it runs only for trusted PRs.
- `create-task-issue.yml` and `task-issue-transitions.yml` write issues, labels and commits, so their jobs run only for trusted PRs or a manual dispatch. A fork PR skips them; it doesn't fail.
- Deploy, E2E and catalog workflows have no pull-request trigger. They run only from pushes by maintainers or a maintainer's dispatch, and use protected GitHub Environments.
- Grafana config (`ops/grafana/`) is checked on PRs by `grafana-check.yml`, which holds no credentials and runs no plan: a plan needs a Grafana token. `grafana.yml` plans and applies only on pushes to `develop` (or a dispatch), in the `grafana` environment, whose deployment branches are `develop` only, so no other branch's workflow can read its secrets ([observability.md](../operations/observability.md#3-config-as-code)).
- Jobs that hold an issue- or contents-write token run scripts from the base branch and check out the PR's files as data only. A PR that edits `.github/` doesn't get its own copy run with that token.

### Workflow rules

`scripts/workflow-policy.test.mjs` fails CI when a workflow breaks one of these:

| Rule | Why |
|---|---|
| No `pull_request_target` or `workflow_run` trigger | Both run with the base repository's secrets and write token, which makes running a fork's code dangerous. |
| `permissions` at the workflow level, or on every job | No job falls back to the repository's default token permissions. |
| Every non-local `uses:` is pinned to a full commit SHA (Docker actions by `sha256` digest) | A moved tag can't change what runs. Dependabot (`github-actions`) updates the pins. |
| No `${{ github.event.pull_request.title/body/head.ref }}`, `github.head_ref`, issue, comment, review, commit or `inputs.*` expression inside a `run:` script | Script injection. Pass those values through `env:` and quote the variable. |
| A job that a `pull_request` can start and that has write permissions or a secret (other than `GITHUB_TOKEN`) carries the trusted-PR guard | A fork PR fails cleanly instead of reaching a write path. |
| No self-hosted runner | A fork PR could run code on the machine. |

### Publishing runbook

Run by the maintainer, in order. `{repo}` is `gh repo view --json nameWithOwner -q .nameWithOwner`. Branch protection and environment rules need the public plan, so they're applied right after the visibility change, before the repository is announced.

**Before the change**

1. Run `scripts/history-scan.sh` against freshly fetched refs; it must report 0 unclassified findings. Rotate any real finding at its provider ([configuration-and-secrets.md](./configuration-and-secrets.md#3-owners-and-rotation)) before continuing.
2. Settle the content review recorded on the hardening PR.
3. Delete merged remote branches. List them, read the list, then delete the ones you confirm:
   ```bash
   git fetch --prune origin
   git branch -r --merged origin/develop | grep -vE 'origin/(HEAD|develop|production|main)$' | sed 's|^ *origin/||'
   git push origin --delete <branch> [<branch> ...]
   ```

**The change**

4. `gh repo edit {repo} --visibility public --accept-visibility-change-consequences`

**Right after**

5. Require approval before any outside contributor's workflows run:
   `gh api -X PUT repos/{repo}/actions/permissions/fork-pr-contributor-approval -f approval_policy=all_external_contributors`
6. Protect `develop` and `production` (PRs required, no force pushes or deletion; required status checks left off for now):
   ```bash
   for branch in develop production; do
     gh api -X PUT "repos/{repo}/branches/$branch/protection" --input - <<'JSON'
   {"required_status_checks": null, "enforce_admins": true,
    "required_pull_request_reviews": {"required_approving_review_count": 0},
    "restrictions": null, "allow_force_pushes": false, "allow_deletions": false}
   JSON
   done
   ```
7. Protect the environments. `production`: the maintainer approves every run, and only the `production` branch may deploy. `staging`: only `develop` and `releases/*`:
   ```bash
   me=$(gh api user -q .id)
   gh api -X PUT repos/{repo}/environments/production --input - <<JSON
   {"reviewers": [{"type": "User", "id": $me}],
    "deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
   JSON
   gh api -X POST repos/{repo}/environments/production/deployment-branch-policies -f name=production -f type=branch
   gh api -X PUT repos/{repo}/environments/staging --input - <<'JSON'
   {"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
   JSON
   gh api -X POST repos/{repo}/environments/staging/deployment-branch-policies -f name=develop -f type=branch
   gh api -X POST repos/{repo}/environments/staging/deployment-branch-policies -f name='releases/*' -f type=branch
   ```
8. Turn on private vulnerability reporting, secret scanning with push protection, Dependabot alerts, and code scanning:
   ```bash
   gh api -X PUT repos/{repo}/private-vulnerability-reporting
   gh api -X PUT repos/{repo}/vulnerability-alerts
   gh api -X PATCH repos/{repo} --input - <<'JSON'
   {"security_and_analysis": {"secret_scanning": {"status": "enabled"},
                              "secret_scanning_push_protection": {"status": "enabled"}}}
   JSON
   gh api -X PATCH repos/{repo}/code-scanning/default-setup -f state=configured
   ```
9. Verify: open one PR from a fork and one from a branch here. The fork PR waits for approval, then runs CI without `evals` and creates no issue; the trusted PR runs CI and task-issue automation as before. Record both on the hardening PR.
