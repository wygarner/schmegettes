# Deployment and Environments

**Source of truth:** `scripts/deploy.mjs` (the only deploy implementation; `mise run deploy -- --help`), `.github/workflows/deploy.yml` (its caller, from `deploy-staging.yml` and `deploy-prod.yml`), `api/fly.toml` and `game/fly.toml` (production), `staging/fly.toml` (staging), `scripts/staging.mjs`, `web/scripts/vercel-deploy.mjs`

Hosting was decided on 2026-11-10: **Fly.io** for `api` and `game`, **Vercel** for `web`, **Supabase** for the database. A push to `develop` deploys staging (`deploy-staging.yml`; skipped when the push changes only `docs/`, `tasks/`, `releases/` or `.md` files, so staging can trail `develop` by docs commits) and a push to `production` deploys production (`deploy-prod.yml`; skipped when the push changes only `releases/`). Both run `deploy.yml`, which calls the shared deploy command (`scripts/deploy.mjs`); an operator runs the same command when Actions is unavailable ([Deploying without Actions](#deploying-without-actions)). Players use **`https://schmegettes.app`** (production) and **`https://staging.schmegettes.app`** (staging); see [Domains](#domains). The api and game keep their `fly.dev` hostnames: production `schmegettes-{api,game}-prod.fly.dev`; staging `schmegettes-api-staging.fly.dev` for both, with game on port 8443. Every URL comes from configuration, so changing a domain changes configuration only.

## Environments

| Environment | Source branch | Purpose |
|---|---|---|
| Local | any | Developer machines; local Supabase only |
| Staging | `develop` | Integration testing, migration rehearsal, release verification |
| Production | `production` | Players |

Staging and production are separate projects with every provider: two Supabase projects, two Redis instances, separate hosting projects and secret stores. A wrong local `.env` then cannot reach production data.

## Components

| Component | Requirement | Host | Deploy mode |
|---|---|---|---|
| web | Static/edge host, SPA fallback to `index.html`, CSP + HSTS headers, serves `/version.json` | Vercel (`schmegettes-web-staging`, `schmegettes-web-prod`) | The deploy command builds the bundle; `web/scripts/vercel-deploy.mjs` uploads it with a `vercel.json` (headers, fallback) through Vercel's REST API and waits for the production deployment. No Vercel CLI: the job holding the token runs no npm packages. The projects' Git integration is off. The largest files are the narrator's `piper_phonemize.data` (about 17 MB) and `ort-wasm-simd-threaded.wasm` (about 14 MB), hashed and cached as immutable; keep every file under 25 MB |
| api | Runs a build of an exact commit; pre-release step not needed (migrations run in CI); health check on `/healthz`; horizontal scaling | Fly.io (`schmegettes-api-prod`; staging: [one machine](#staging-runs-on-one-machine)) | `flyctl deploy --ha=false` from the deploy command, image built on Fly's remote builder and labelled with the commit; rolling, waits for `/healthz` |
| game | Long-lived WebSockets (no request timeout under 1 h), graceful SIGTERM with ≥20 s drain, sticky sessions not required. **One instance** until room ownership exists | Fly.io (`schmegettes-game-prod`; staging: [one machine](#staging-runs-on-one-machine)) | `flyctl deploy --ha=false` from the deploy command; one machine, replaced in place, waits for `/healthz`; `kill_timeout` 30 s |
| worker | Same commit as the others, separate process, no inbound traffic | None yet: the worker is only the `import-clues` and `rate-clues` commands, run by `load-clues.yml` and `rate-clues.yml`. **Not yet implemented:** a long-running worker process | — |
| Database | Supabase (managed, backups, point-in-time restore, TLS); pooler connection for services | Supabase | The deploy command runs `supabase db push` before any service deploys |
| Redis | Managed, private network or TLS + auth | None yet: no service uses Redis | — |
| Secrets | Fly secrets per app (set by hand); GitHub Environments `staging` and `production` for the deploy workflows; the operator's copy for deploying without Actions ([configuration-and-secrets.md](../security/configuration-and-secrets.md#2-ci-and-operator-secrets)) | — | — |

Each environment is built from its own branch's commit, so staging and production never share an image: a release merge commit on `production` is a different commit from anything on `develop`.

### game runs on one machine

Rooms live in one `game` process until room ownership in Redis exists ([realtime-game-server.md](../architecture/realtime-game-server.md)). So `game` runs on exactly one Fly machine: `--ha=false` on deploy, `auto_stop_machines = "off"`, and never `fly scale count` above 1. A rolling deploy of one machine replaces it in place, so two instances never split rooms. Never switch it to bluegreen or canary. A deploy costs players a reconnect; the game resumes from Postgres.

### Staging runs on one machine

Fly's free allowance is $5 of usage a month and three machines, so Schmegettes runs three: production's two and one for staging. Staging's app is `schmegettes-api-staging`. Its image (`staging/Dockerfile`) holds the same `api` and `game` programs production runs, and a launcher (`golib/cmd/staging`) that starts both. If either exits, the launcher stops the other and exits 1, and Fly restarts the machine. There is no other staging Fly app to deploy.

| | Address | Inside |
|---|---|---|
| api | `https://schmegettes-api-staging.fly.dev` | 3001 |
| game | `wss://schmegettes-api-staging.fly.dev:8443` | 3002 |

**It stops when idle, and no request starts it** (`auto_stop_machines = "stop"`, `auto_start_machines = false`): scanners and open tabs would use up the allowance. While it's stopped, the staging site says it can't reach the server. These start it:

- a deploy (the deploy command starts it after deploying and again before verifying)
- `e2e.yml`, in a job of its own
- `mise run staging:start`, with `FLY_APP_API` and `FLY_API_TOKEN_API` for staging in the shell. `mise run staging:stop` stops it at once.

Never give it a second machine: game rooms would split. The deploy and `staging:start` refuse if there are two.

### Cost

Free tiers only (decided 2026-12-01). List prices on 2026-12-01, 30 days, `iad`:

| Machine | Size | A month |
|---|---|---|
| `schmegettes-api-prod` | shared-cpu-1x, 256 MB, always on | $2.19 |
| `schmegettes-game-prod` | shared-cpu-1x, 256 MB, always on | $2.19 |
| `schmegettes-api-staging` | shared-cpu-1x, 256 MB, on when used | about $0.003 an hour |

Production is $4.38, which leaves about $0.62 for staging hours (about 200) and data. `game` at 256 MB: 50 games of 6 phones and a TV for 30 minutes peaked at 58 MB in a local 256 MB container, with tracing on and a local Postgres (2026-12-01, GH-393); Fly's network and CPU weren't part of it. Passing $5 moves the organization to Pay As You Go and bills the whole month, so check usage on Fly's Billing page weekly and keep staging stopped when it's close.

## The deploy contract

Every deploy, staging and production, automatic or by hand, runs `scripts/deploy.mjs`, which in order:

1. **Checks before changing anything.** The checkout is clean; staging deploys a commit on `origin/develop`, production only the current `origin/production` tip (the release merge commit); every setting and tool the scope needs is present. A failed check changes nothing. Each build gets the commit as `GIT_SHA`, the Fly image label, and `APP_ENV`.
2. **Runs migrations before new code takes traffic,** against that environment's database as the owner role. A failed migration stops the deploy before any service. On staging this is the rehearsal for the next release.
3. **Deploys api, game, then web** (staging: api and game in one step, `services`), each health-checked by its platform (`/healthz` on Fly) before traffic shifts.
4. **Verifies the deployed commit.** It reads each component's `/version` (web: `/version.json`) from `API_VERSION_URL`, `GAME_VERSION_URL` and `WEB_VERSION_URL` for up to 15 minutes and fails unless every one reports the commit. Without it, a skipped platform deploy looks like a release.
5. **Adds telemetry when configured** ([observability.md](./observability.md)), each step skipped, and said so, when its values are unset. Before deploying api and game, it stages `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS` on each Fly app (`flyctl secrets import --stage`, values on stdin), so the deploy applies them. The web build gets `VITE_FARO_URL`, whose origin goes into the CSP. After the run, on success or failure, it writes a Grafana annotation tagged `deploy`, the environment and the scope (plus `failed` and the step that failed). A failed annotation is a warning, never a failed deploy.
6. **Reports partial state honestly.** On any failure it exits nonzero and lists which steps finished, which failed and which never started, plus the rollback reference. It never prints a secret.
7. **Keeps rollback one command away** ([release-strategy.md](./release-strategy.md#rollback)). A code rollback does not undo migrations.

Deploys of one environment never overlap: each workflow has a `concurrency` group, and an operator doesn't run a deploy while the workflow is running one.

## Deploying without Actions

The workflows and the operator run the same command, so this path is the same deploy, not a second one. Use it when Actions can't start or finish a deploy, or to redeploy one component. Only Wyatt Garner runs it; implementation agents never deploy, migrate a hosted database, or release.

1. A clean checkout of the exact commit: `git fetch origin`, then `git checkout --detach origin/develop` (or an older `develop` commit) for staging, or `git checkout --detach origin/production` for production.
2. Load that environment's settings into the shell from the password manager ([configuration-and-secrets.md](../security/configuration-and-secrets.md#2-ci-and-operator-secrets)). Never write them to a file, and use a fresh shell per environment.
3. `mise run deploy -- preflight staging all`. It prints the commit, the Fly apps, the Vercel project and the version hosts; check they're the environment you mean.
4. `mise run deploy -- run staging all`, or one scope:

| Scope | Does | Use when |
|---|---|---|
| `all` | migrations, api, game, web, then verifies all three | A normal deploy |
| `migrate` | migrations only | Applying a schema change before a component-only deploy |
| `api`, `game`, `web` | that component, then verifies it. On staging `api` and `game` each deploy and verify both | Recovering one component. Never runs migrations; the output says the other components may run other commits |

5. If it fails, it says what deployed. Fix the cause and run it again, or roll back ([release-strategy.md](./release-strategy.md#rollback)). `mise run deploy -- verify staging all --sha <commit>` checks any time which commit each component runs, without changing anything.

A production deploy by hand doesn't replace the release steps: health confirmation and What's new follow as usual ([release-strategy.md](./release-strategy.md)).

## Setting up an environment

Once per environment (staging, then production), by Wyatt Garner. Deploys fail until every step is done, and the failing job names what is missing.

1. **Supabase:** create the project (`schmegettes-staging` / `schmegettes-prod`) in us-east-1, next to Fly's `iad` region set in both `fly.toml` files. Apply the [Supabase Auth settings](#supabase-auth-settings), and turn on asymmetric JWT signing keys (services verify tokens against the JWKS).
2. **Fly.io:** create the apps (production `schmegettes-{api,game}-prod`; staging `schmegettes-api-staging` only) and a deploy token per app: `fly tokens create deploy -a {app}`.
3. **Vercel:** create the project (`schmegettes-web-staging` / `schmegettes-web-prod`) and disconnect its Git integration, so CI is its only deployer. On the staging project, turn off Deployment Protection for production deployments if testers have no Vercel login. Add the environment's domain and its redirects ([Domains](#domains)).
4. **GitHub and the operator copy:** in the Environment (`staging` / `production`), add the secrets and variables listed in [configuration-and-secrets.md](../security/configuration-and-secrets.md#2-ci-and-operator-secrets), and keep the same values in the password manager for [deploying without Actions](#deploying-without-actions).
5. **First deploy:** run the deploy workflow from the Actions tab (Deploy Staging on `develop`). Migrate creates the `app_service` role; the app deploys fail until step 6.
6. **App credentials:** set the `app_service` password ([below](#database-roles-per-environment)), then `fly secrets set` on each app ([configuration-and-secrets.md](../security/configuration-and-secrets.md#1-variables-per-package)). Run the deploy again.
7. **Clues and hosting:** run Load Clues ([below](#loading-the-clue-catalog)) and give out the first host code ([Host access after a release](#host-access-after-a-release)).

Production goes through the same steps, with the first deploy coming from the first release ([release-strategy.md](./release-strategy.md)).

## Database roles per environment

The `app_service` role is created by the first migration without LOGIN. In each Supabase project, once:

```sql
alter role app_service with login password '<generated, stored only in the secret store>';
```

Services connect through the Supabase pooler (transaction mode, port 6543) as `app_service`. Append `?default_query_exec_mode=simple_protocol` to that `DATABASE_URL`: pgx caches prepared statements by default, and the transaction pooler can't serve them. Only `deploy.yml` (for `deploy-staging.yml` and `deploy-prod.yml`), `load-clues.yml` and `rate-clues.yml` hold an owner credential (`*_OWNER_URL`).

If a service can't log in, its log shows `password authentication failed for user "app_service"` (SQLSTATE 28P01) on every boot, the process exits, and after 10 restarts Fly leaves the machine **stopped**: `/healthz` times out and the deploy's "Verify deployed commit" step fails after 15 minutes. A running machine keeps its pooled connections, so a password change can go unnoticed until the next deploy restarts it. Fix: set the password again and `fly secrets set DATABASE_URL=…` on that environment's Fly apps ([rotation](../security/configuration-and-secrets.md#3-owners-and-rotation)).

Staging was down this way from 2026-11-19 03:54 UTC (the first deploy after the password stopped matching) until about 00:25 UTC on 2026-11-20, when `DATABASE_URL` was reset on both staging apps. What changed the password was not determined. Production was not affected.

## Loading the clue catalog

A new environment has no clues: Start fails until the catalog is loaded. Run **Load Clues** (`.github/workflows/load-clues.yml`) from the Actions tab:

- `environment`: `staging` or `production`; `seasons`: `1-40` for everything. It reads `STAGING_SUPABASE_DB_OWNER_URL` or `PROD_SUPABASE_DB_OWNER_URL` from that GitHub Environment, and the dataset folder from that Environment's `CLUE_DATASET_BASE_URL` secret, which you set yourself (no default ships with the repo). It is not set as of 2026-12-01, so the workflow fails until it is.
- It takes about a minute for all 40 seasons (about 413,000 clues, 160 MB). The run's summary shows one row per season. Running it again inserts nothing; it retries seasons that failed.
- **Production**: run it on the `production` branch, and only after private access is live. The loader refuses a database without `public.hosts` ([clue catalog](../../product-docs/features/clue-catalog/feature-brief.md#source)).

## Rating the clue catalog

Every category gets a difficulty (Easy, Medium or Hard) so a host can keep a game to one level ([clue catalog](../../product-docs/features/clue-catalog/feature-brief.md#difficulty)). Until an environment is rated, every category plays as Medium, and Any (the default) works as before. Run **Rate Clues** (`.github/workflows/rate-clues.yml`) from the Actions tab, or with `gh workflow run rate-clues.yml -f environment=staging -f action=rate`:

- It reads that GitHub Environment's owner URL and its own Anthropic key: `STAGING_ANTHROPIC_API_KEY` or `PROD_ANTHROPIC_API_KEY`. The model is `claude-haiku-5-5` unless the variable `DIFFICULTY_MODEL` says otherwise.
- **Pilot first:** `action=rate`, `limit=500`. The summary ends with the tokens used and an estimated cost. A full catalog (about 90,000 categories) is about 180 pilots.
- **Recut:** `action=recut` clears every label and both scales, then cuts them again from the stored scores. It's free (nothing is sent to Claude) and is the one deliberate exception to "labels never change": use it only after the cut rule changes.
- **Full run:** `action=rate` with no limit. Batches usually finish within an hour, and can take up to 24. If the job times out first, run it again: it collects the batches it left and submits only what's still unrated. Run it again after loading new seasons, too. Categories that failed are retried on the next run, and the summary names them with the reason. One that has failed twice (one Claude keeps refusing, say) no longer holds back the cut points: it plays as Medium and is still retried on every run.
- **Quality checks.** Run them after any new rating. Labels that fail them ship only with the product owner's decision, recorded in the [clue catalog brief](../../product-docs/features/clue-catalog/feature-brief.md#difficulty). The current Haiku labels shipped that way on 2026-11-20, after failing the hand check (26 of 60):
  1. `action=check-order` (100 categories): Claude scores each board clue on its own; scores must climb from row 1 to row 4. The summary says PASS or FAIL.
  2. `action=handcheck-export`: download the `handcheck-{environment}` artifact, a sheet of 60 categories (20 per level) without Claude's labels. Fill in `my_label` (easy, medium or hard) for each.
  3. `action=handcheck-score` with the filled-in sheet: `gh workflow run rate-clues.yml -f environment=staging -f action=handcheck-score -f sheet="$(cat handcheck.csv)"`. At least 45 of 60 must agree.

  To rerate with another model: emptying `public.category_difficulty` and `public.difficulty_scale` in that environment's SQL editor, setting `DIFFICULTY_MODEL`, and running the full rating again.
- **Production**: run it on the `production` branch, after the catalog is loaded there and `PROD_ANTHROPIC_API_KEY` is set. The checks can be skipped there: the decision above covers the same model and prompt. Production's thirds are cut from its own scores, so its labels won't match staging's exactly.

## Domains

DNS for `schmegettes.app` is on Vercel (`ns1.vercel-dns.com`, `ns2.vercel-dns.com`). In each Vercel project the custom domain is primary, and every other domain on the project redirects to it with a permanent 308 that keeps the path and query:

| Project | Primary | Redirects to it |
|---|---|---|
| `schmegettes-web-prod` | `schmegettes.app` | `www.schmegettes.app`, `schmegettes-web-prod.vercel.app` |
| `schmegettes-web-staging` | `staging.schmegettes.app` | `schmegettes-web-staging.vercel.app` |

A new web origin also needs, on that environment:

- `ALLOWED_ORIGINS` on its api and game (Fly secrets; [configuration-and-secrets.md](../security/configuration-and-secrets.md#1-variables-per-package)). Add the new origin first and remove the old one only once the redirect is live, because the api and game reject any origin not listed. Set it with `fly secrets set`, which applies at once (the dashboard only stages secrets until the next deploy).
- `WEB_VERSION_URL` (GitHub Environment variable and the operator copy), pointing at the primary domain. The deployed-commit check doesn't follow redirects.
- The Supabase Auth URL configuration ([below](#supabase-auth-settings)).

## Supabase Auth settings

Set once per Supabase project (Authentication settings), matching `supabase/config.toml`:

- **Site URL** and **Redirect URLs**: the environment's web origin (`https://schmegettes.app`, `https://staging.schmegettes.app`). Nothing sends email today; this keeps auth links right if that changes.

- **Anonymous sign-ins**: on. Rate limit for anonymous users: 30 per hour per IP.
- **Email provider**: on, for email and password accounts ([accounts](../../product-docs/features/accounts/feature-brief.md)). **Confirm email: off** and **Secure password change: off**, so Schmegettes never sends email and needs no SMTP. Minimum password length 8, no other password requirements. Rate limit for sign-ins and sign-ups: 30 per 5 minutes per IP.
- No OAuth providers.

### Resetting a player's password

There is no reset email. When a player asks, set a new password in the project's SQL editor and tell them in person or by message; they can change it on their Account page. Devices already signed in stay signed in.

```sql
update auth.users
set encrypted_password = extensions.crypt('<new password>', extensions.gen_salt('bf'))
where email = lower('<their email>');
```

The change is audited (`password_changed`). To free an email someone else registered, delete that user with `private.admin_delete_account` ([operator-scripts.md](./operator-scripts.md), "Deleting an account on request"); it follows the account deletion rules.

## Host access after a release

Nobody can host until someone enters the current host code, which changes every 45 minutes. Read it on the devtools **Admin** page ([private access](../../product-docs/features/private-access/feature-brief.md#admin-page-devtools)).

Once per environment, before the release that brings the Admin page:

1. Sign up an account with email and password in that environment's web app.
2. In the project's SQL editor, put it on the admin list:
   ```sql
   insert into private.admins (user_id) select id from auth.users where email = 'you@example.com' and not is_anonymous;
   ```
3. Add `http://localhost:5174` to the api app's `ALLOWED_ORIGINS` (`fly secrets set ALLOWED_ORIGINS=… -a schmegettes-api-{staging,prod}`).
4. Fill in that environment's public values in `devtools/.env.local`, sign in on the Admin page, and check it shows a code.

To let an admin give other people the app's Admin screen, mark them a grantor ([operator-scripts.md](./operator-scripts.md#grantors-and-app-admins)).

The web host also sends `X-Robots-Tag: noindex, nofollow` on every response (`web/scripts/vercel-deploy.mjs`); the pages carry the meta tag too, and `robots.txt` disallows everything.

## Environment variables

Each package's `.env.example` lists its variables with placeholder values. Client-side variables (`VITE_*`) are public: anything bundled into the client can be read by anyone.

Every variable and secret, where each lives, its owner, and how to rotate it: [configuration-and-secrets.md](../security/configuration-and-secrets.md).
