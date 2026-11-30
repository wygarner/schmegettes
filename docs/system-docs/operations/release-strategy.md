# Release Strategy

**Source of truth:** `scripts/release-scope.cjs`, `scripts/release-metadata.mjs`, `scripts/release-health.mjs`, `e2e/tests/smoke.spec.ts`, `.github/workflows/deploy-prod.yml`, `release-health.yml`, `smoke-prod.yml`, `publish-whats-new.yml`

## Versioning

Strict semver. **Major**: breaking or significant. **Minor**: backwards-compatible additions. **Patch**: fixes only (every hotfix).

## Flow

```text
develop → releases/X.Y.Z → production
```

`develop` is never merged straight into `production`. Never cut a release from a red `develop`. Commits pushed straight to `develop` get no CI run (there is no push trigger), so dispatch `ci.yml` on `develop` first if any exist.

## Scope

```bash
git fetch origin
node scripts/release-scope.cjs origin/production origin/develop
```

The script reads commit bodies and PR descriptions as well as subjects (the three squashed daily PRs from before 2026-11-18 name no ticket in their subjects). Its output has three parts: **Implemented** (with task type, which sets the bump; tickets marked "already on origin/production" shipped in a hotfix and are excluded), **Task spec or docs only** (not in the release), and **Named without a type** (check by hand).

## Process

A release has two touchpoints for Wyatt, both in the chat with Claude: asking for it, and "go" (step 4). Claude does the rest.

1. **Scope:** run the script above. Claude presents the scope, the version and the checks to come.
2. **Cut the branch** from `develop`, then merge `origin/production` into it straight away, so hotfixes already on production don't conflict at merge time:
   ```bash
   git checkout -b releases/X.Y.Z origin/develop
   git merge origin/production
   mkdir -p releases/X.Y.Z
   ```
   **Write the four docs** in `releases/X.Y.Z/`: `metadata.md` (`released: false`, blank `release-date`, and the `whats-new` block; [format](../../../releases/README.md)), `tickets.md` (grouped by type), `user-release-notes.md`, `internal-release-notes.md` (migrations, config changes, breaking changes). Check the block with `node scripts/release-metadata.mjs check releases/X.Y.Z/metadata.md`. Open the PR to `production`, titled `[Release] X.Y.Z`.
3. **Verify:** CI green; migrations rehearsed on staging; the end-to-end suite passes against staging (`gh workflow run e2e.yml`; a failure blocks the release like red CI; [testing-strategy.md](../engineering/testing-strategy.md#6-end-to-end)). The internal notes record the run ids. Agent QA isn't a release step. Anything in the [human checklist](../quality/agent-qa.md#human-checklist) that the release touches is listed as "not checked" in the go-ahead message.
4. **Go-ahead:** Claude posts a summary in chat: the scope, the run ids, anything not checked, and the production config the release needs, with whether it is set ([rule](../engineering/development-workflow.md#step-4--implementation-pr)). Wyatt replies "go", for that release only. Claude merges `origin/production` in again, then **merges as a merge commit** (`gh pr merge --merge`). `deploy-prod.yml` runs, with no approval wait.
5. **Confirm the deploy.** `deploy-prod.yml` passed for the merge commit, including the deployed-commit check:
   ```bash
   gh run list --workflow deploy-prod.yml --commit "$(git rev-parse origin/production)"
   ```
   No run listed → dispatch it: `gh workflow run deploy-prod.yml --ref production`.
   Actions unavailable, or the run can't finish → Wyatt deploys the same merge commit by hand with the same command the workflow runs, [deploying without Actions](./deployment.md#deploying-without-actions): `git checkout --detach origin/production`, `mise run deploy -- preflight production all`, then `mise run deploy -- run production all`. No new commit and no dispatch are needed.

   Then check production. Both run on the `production` branch, the only one its environment accepts:
   ```bash
   gh workflow run release-health.yml --ref production
   gh workflow run smoke-prod.yml --ref production
   ```
   - `release-health.yml` asks Grafana about everything since the deploy annotation, waiting until 15 minutes have passed: no alert firing or pending, uptime, server errors, room crashes and stuck phases, client errors. A run that says "health unknown" (Grafana unreachable, or its token rejected) is a failure.
   - `smoke-prod.yml` signs the QA accounts in, makes a room and joins it, within [the production rules](../quality/agent-qa.md#production-rules). It starts no game, so a release that breaks starting a game is caught by the E2E suite on staging, not here.
6. **Sign-off, only if both pass.** Claude opens a sign-off PR to `production` setting `released: true` and `release-date: YYYY-MM-DD` in `metadata.md`, and merges it as a merge commit. `publish-whats-new.yml` then posts the `whats-new` block, once per version: a re-run changes nothing. Merging it also redeploys the same code.
   If health or the smoke fails, there is no sign-off: Claude reports it in chat with the run links and follows [Rollback](#rollback) or [incident-response.md](./incident-response.md). Wyatt decides between rollback and fix-forward.

The gap between "code is live" and "marked released" is deliberate: the automated checks confirm production before anyone is told the release shipped.

`releases/X.Y.Z/` stays on `production` permanently. Releases have no tracking issue.

## Hotfix

1. Branch `hotfix/X.Y.Z-description` from `production`. When possible, land the fix on `develop` first and cherry-pick it; test the cherry-pick before promising a hotfix, because production may be far behind `develop`.
2. PR to `production`, "go" from Wyatt, merge commit, then verify and sign off as in steps 4–6.
3. Backport to `develop` (a PR into `develop` like any task).
4. `releases/X.Y.Z/` with `tickets.md`, `metadata.md`, `internal-release-notes.md` (user notes only if user-visible). With no `whats-new` block, the sign-off's `publish-whats-new.yml` run fails with "the whats-new block is missing" and posts nothing, which is expected for a hotfix players can't notice.

## One-time setup for autonomous releases

By Wyatt Garner, once:

1. **Settings → Environments → production:** untick Required reviewers. Keep Deployment branches = `production`.
2. **`production` environment:** secrets `SMOKE_HOST_PASSWORD` and `SMOKE_PLAYER_PASSWORD`, and variables `SMOKE_HOST_EMAIL` (QA Host) and `SMOKE_PLAYER_EMAIL` (QA 1): the production QA accounts in the password manager.
3. **Grafana (the Schmegettes stack):** a service account with the **Viewer** role, and a token. Add it as the secret `GRAFANA_READ_TOKEN` in the `production` and `staging` environments.
4. Once these workflows are on `production`, run both by hand and check they pass: `gh workflow run release-health.yml --ref production -f since=<ISO time, an hour ago>` and `gh workflow run smoke-prod.yml --ref production`. Without `since`, the window starts at the last deploy, and a long one can pass the error thresholds.

## Rollback

Each deploy labels its Fly images with the commit, and Vercel keeps every deployment, so a rollback names the last good commit or deployment. None of it needs GitHub Actions. Run from the repo root so `mise` supplies the pinned `flyctl`; set `FLY_API_TOKEN` to that app's deploy token from the password manager. Practise on staging first.

| Component | Staging | Production |
|---|---|---|
| web | Vercel dashboard → `schmegettes-web-staging` → Deployments → the last good production deployment → **Instant Rollback** | Same, on `schmegettes-web-prod` |
| api | `mise exec -- flyctl releases -a schmegettes-api-staging --image` to find the last good image, then `mise exec -- flyctl deploy . -c api/fly.toml -a schmegettes-api-staging --image registry.fly.io/schmegettes-api-staging:{commit}` | The same with `schmegettes-api-prod` |
| game | `mise exec -- flyctl releases -a schmegettes-game-staging --image`, then `mise exec -- flyctl deploy . -c game/fly.toml -a schmegettes-game-staging --ha=false --image registry.fly.io/schmegettes-game-staging:{commit}` | The same with `schmegettes-game-prod` (keep `--ha=false`) |
| worker | None: no worker process is deployed | None |

**Then verify** that the component runs the restored commit, without changing anything (set that environment's version URL first): `mise run deploy -- verify production api --sha {commit}` (or `web`, `game`; `all` to see the whole environment).

A rollback is not a commit on `production`, so the next push to `production` deploys over it. Fix forward with a hotfix.

Code rollbacks do not undo migrations, and there is no database rollback: migrations are additive and forward-only (see [data-and-isolation.md](../architecture/data-and-isolation.md)), so rolling code back over a new migration is normally safe; evaluate each case. After a rollback, reopen the affected tickets and record the reason in the internal release notes.

## Communication

Players are anonymous by default, so there is no email list: players hear about releases and incidents through in-app notices, plus the externally hosted Instatus page. There is no separate support or internal team, so the guide's "Support" and "Internal team" rows don't apply.

| Event | Audience | Channel | Timing | Owner |
|---|---|---|---|---|
| Release | Players | What's new, from the `whats-new` block in `metadata.md` (the summary of `user-release-notes.md`), posted by `publish-whats-new.yml` | When the sign-off merges (Process step 6) | Wyatt Garner |
| Planned maintenance or downtime | Players | Devtools Maintenance notice; synchronized to Instatus | At least 24 hours ahead | Wyatt Garner |
| Incident players notice | Affected players | Devtools Incident notice; synchronized to Instatus | A first notice once the incident is confirmed, then an update every 6 hours until resolved, then a resolution notice | Wyatt Garner |
| Security or privacy incident | Affected players, and regulators where required | As the law requires | Within the legal deadline | Wyatt Garner |

Every message:

- says what is affected, what the player should do, and when the next update comes
- never includes another player's data
- after a postmortem, is followed by a short note to the players who noticed the incident
