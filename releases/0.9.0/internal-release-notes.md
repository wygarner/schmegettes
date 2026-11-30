# 0.9.0 internal notes

## Before merging
- **CI:** green on every PR in this release; every commit since 0.8.0 came through a PR.
- **Staging rehearsal:** Deploy Staging ran on `develop` at `263f532` (#359, 2026-11-28, passed), so the migration below is applied on staging.
- **End-to-end on staging:** passed at `263f532` (run 46197265488). It failed for 0.8.0 (runs 46158757551, 46193033174) at the Daily Double answer; that was GH-358, fixed here.
- **Agent QA on staging:** not run. As for 0.7.0 and 0.8.0, the session preparing the release has no QA account credentials (GH-322 covers this). Not checked by an agent: every change in this release.
- **Production values to set first:** none. No new secrets or variables.

## Migrations
One:
1. `20261128210000_leaderboard_no_minimum` (#355): `create or replace` of `private.ranked_players()` and the stats functions, the same signatures and grants, without the 10-game cut. Compatible with the code already running: the 0.8.0 web app only shows a "games to go" message the new functions no longer trigger.

## Contracts
None changed. Only `web` and the database change; the game server and API are rebuilt from the same code.

## Not verified before release
- **Pronunciation by ear:** each narrator voice (Kristin, Norman, John) saying "Double Schmegettes" and "The Final Schmegettes category is…" (#356).
- **Daily Double on a real phone** after a quick buzzed answer (#359): covered by a unit test and the E2E critical path, not by a person.
- Still open from 0.8.0: iPhone host sound recovery, the Android keyboard on the Fold 8, a pause mid-answer.

## Known issue
- **Faro on staging:** the E2E trace shows the browser refusing every send to the Grafana Faro collector (CORS preflight), so staging's web telemetry isn't arriving. Check whether production is affected before relying on Faro events after this deploy. Not yet a task.

## After deploy
- **Production health** (release-strategy.md step 6): uptime checks green, and no new server errors, client errors, room crashes or stuck phases since the deploy annotation.
- **Deployed on 2026-11-28** by `deploy-prod.yml` run 46198213186 at `1977977` (#360). Migration applied; api, game and web deployed; the deployed-commit check passed for all three (`schmegettes-api-prod.fly.dev`, `schmegettes-game-prod.fly.dev`, `schmegettes.app` all report `1977977`); deploy annotation written to Grafana.
- **Production health confirmed by Wyatt** on 2026-11-30, after the 0.10.0 deploy.
- **Post What's new** from the production Admin page, using `user-release-notes.md`.
