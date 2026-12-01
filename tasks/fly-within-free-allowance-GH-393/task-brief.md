---
task-type: improvement
task-title: "Fly costs nothing: hosting fits the free allowance"
---
# Task Spec: Fly within the free allowance

Product brief: `product-brief.md` in this folder. No paid service, plan or machine (decided 2026-12-01).

## Design

**Staging is one Fly machine, in the existing app `schmegettes-api-staging`.** The app keeps its hostname, so `VITE_API_URL` and `API_VERSION_URL` don't change. One image holds the unchanged `api` and `game` binaries and a small launcher that starts both.

| Service | Inside | Public |
|---|---|---|
| api | 3001 | `https://schmegettes-api-staging.fly.dev` (443) |
| game | 3002 | `wss://schmegettes-api-staging.fly.dev:8443` (8443, `tls` and `http` handlers) |

Fly documents TLS-handler ports other than 443 on a free shared IPv4; no dedicated IPv4 ($2 a month) is needed. Try 8443 on staging first. If it doesn't work, the fallback is a path-prefix reverse proxy in the launcher on 443: stop and report before building that.

Production keeps two apps. Its only change is `game` memory.

**Starting and stopping.** `auto_stop_machines = "stop"`, `auto_start_machines = false`, `min_machines_running = 0` on both services. Fly advises against that pair because requests fail while stopped; here that is intended. The docs don't say whether open WebSockets count as traffic, or how two services on one machine are weighed, so this must be observed (Success criteria).

## Subtasks

1. **Launcher** (`golib/cmd/staging`, standard library and `golib/logging`). Starts `/api` with `PORT=3001` and `/game` with `PORT=3002`, each with the rest of its own environment. Passes SIGTERM to both and waits up to 25 s. If either exits without a SIGTERM, stops the other and exits 1, so Fly's default `on-failure` policy restarts the machine. After a SIGTERM, exits 0. Child output goes to stdout and stderr unchanged. It never logs the environment.
2. **Image and config** (`staging/Dockerfile`, `staging/fly.toml`). Same pinned Go image, build flags and distroless base as today's Dockerfiles. `shared-cpu-1x`, 256 MB, `iad`, `kill_signal = "SIGTERM"`, `kill_timeout = "30s"`, `strategy = "rolling"`, one machine, `/healthz` check on both services.
3. **Deploy command** (`scripts/deploy.mjs`).
   - Staging: one `services` step replaces `api` and `game` in `all`. It deploys `staging/fly.toml` to `FLY_APP_API` with `FLY_API_TOKEN_API` and `--ha=false`, staging telemetry secrets once. Scopes `api` and `game` both run it and verify both.
   - Staging no longer needs `FLY_APP_GAME` or `FLY_API_TOKEN_GAME`. Production is unchanged, apart from `--ha=false` on `api` too.
   - After `services`, start the machine if it is stopped (`flyctl deploy` may leave a stopped machine stopped), and again right before `verify`. Refuse if the app has more than one machine.
   - `deploy.yml` stays a thin caller; its policy tests still pass.
4. **Start and stop commands.** `mise run staging:start` and `mise run staging:stop`, through one script that only accepts the staging app. Start waits for both `/healthz`, 60 s at most. The token comes from the environment.
5. **E2E** (`e2e.yml`). A separate job starts staging before the suite. The Fly token is in that job only, never in the job that runs npm packages.
6. **Alerts** (`ops/grafana/alerts.tf`). Create "Uptime check failing" only for environments present in `health_targets`; today its `no_data_state = "Alerting"` would page for staging forever. Other staging rules treat missing data as OK and stay.
7. **Production memory** (`game/fly.toml`): 512 MB to 256 MB, with `GOMEMLIMIT=200MiB` in `[env]`. **Its own commit, after the memory check passes** (Test plan). `game/fly.toml` becomes production only, and its header says so; likewise `api/fly.toml`.
8. **CI** (`ci.yml` boot job): build the staging image and check both `/healthz`, as it does for the two images today.
9. **Docs** (below).

## Key files

`golib/cmd/staging/`, `staging/`, `scripts/deploy.mjs`, `scripts/deploy.test.mjs`, a new staging script and test in `scripts/`, `mise.toml`, `.github/workflows/{ci,e2e}.yml`, `ops/grafana/alerts.tf`, `game/fly.toml`, `api/fly.toml`.

## Contracts preserved

No change in `shared/`. `game_socket_url` already comes from configuration (`GAME_SOCKET_BASE_URL`). `/healthz` and `/version` are unchanged for both services. No change to `api` or `game` code.

**Database migration plan:** none.

## Test plan

| Package | Tests | Command |
|---|---|---|
| golib | Launcher: both children get their own `PORT`; one exiting stops the other and returns 1; SIGTERM reaches both and returns 0; a child that ignores SIGTERM is killed at the limit | from `golib/`: `go test -race ./cmd/staging/...` |
| scripts | Staging plan and flags; one telemetry import; only the api token; production plan unchanged; refuses two machines; starts a stopped one before verify; start/stop refuses a non-staging app | `mise run test:scripts` |
| ops | The existing Terraform check | `grafana-check.yml` on the PR |
| web | CSP keeps `wss://host:8443` as an origin with its port | `mise run test:web -- scripts/vercel-deploy.test.ts` |

**Memory check** (local, decided 2026-12-01; before the PR opens). Run the built `game` image with `--memory=256m --memory-swap=256m --cpus=1` and `GOMEMLIMIT=200MiB`, against the local Supabase database, with telemetry exported to a local collector. Drive 50 games of 6 phones and a TV for 30 minutes, at a realistic pace. It passes if the container's memory stays under 180 MB, it is never killed for memory, and no client is dropped as too slow. The driver and its data stay local; nothing it needs (test players, a catalog) goes to a hosted project. Record the peak, commit and method on the PR. If it fails, leave out subtask 7, stop and report: production at 512 MB doesn't fit $5.

A pass is evidence, not proof: Fly's network and CPU aren't included.

## Rollout (by Wyatt Garner; agents never run these)

1. List every app and machine; remove an old remote builder, if there is one.
2. Copy any secret only the staging `game` app has to `schmegettes-api-staging`. `DATABASE_URL`, `SUPABASE_*`, `ALLOWED_ORIGINS` are expected there already. Stage `GAME_SOCKET_BASE_URL=wss://schmegettes-api-staging.fly.dev:8443`.
3. In the GitHub Environment `staging` and the operator copy: `GAME_SOCKET_ORIGIN=wss://schmegettes-api-staging.fly.dev:8443`, `GAME_VERSION_URL=https://schmegettes-api-staging.fly.dev:8443/version`.
4. Remove `staging` from `HEALTH_TARGETS` and run the grafana workflow.
5. Merge the PR. Staging deploys. Between step 3 and the end of that deploy, staging's game socket may fail for a few minutes.
6. Check E2E, a game on phones, idle stop, and sockets holding the machine up. Then destroy the machine in `schmegettes-game-staging`; keep the empty app until production has been released once.
7. Release production with no games in progress. Watch `game` memory on Fly during the first games.
8. Switch to Free on Fly's Billing page. Doing it earlier would go over $5 and bill the whole month.
9. Read usage weekly for a month. Over the projection: keep staging stopped.

**Rollback:** redeploy staging's previous two apps from the commit before this one, restoring step 2 and 3 values. Once on Free, a fourth machine isn't allowed, so production memory rolls back by editing `game/fly.toml`, which costs about $1.50 a month.

## Success criteria

- Fly shows 3 machines, and the organization is on Free.
- Staging, with no one connected, stops by itself; a request doesn't start it; `mise run staging:start` and a deploy do.
- A staging game with its sockets open for 30 minutes is not stopped.
- Killing either program restarts the machine, and the game resumes from Postgres.
- E2E passes starting from a stopped machine. `verify` passes for `api` and `game` on one commit.
- A second deploy of each environment leaves one machine per app and the same sizes.
- No staging uptime alert fires while it is stopped; production's still does.
- Projected at list price, a week's usage fits $5 a month. A human confirms the next full month's invoice is $0.

## Logging requirements

Launcher, at `info`: child started, SIGTERM received; at `error`: child exited (`service`, exit code). JSON through `golib/logging`, as the services use. No environment values, tokens or request data.

## Docs to update

`deployment.md` (staging shape, sizes, monthly cost, start and stop, setting up an environment), `release-strategy.md` (staging rollback), `configuration-and-secrets.md` (staging values), `observability.md` and `incident-response.md` (staging has no uptime check), `testing-strategy.md` (E2E starts staging), `realtime-game-server.md` only if it names machine sizes, `stack.md` Hosting row.

## Out of scope

Moving off Fly; changes to `api` or `game`; Supabase, Vercel and Grafana plans.

## Branch

`technical-improvement/GH-393-fly-within-free-allowance`, from and into `develop`
