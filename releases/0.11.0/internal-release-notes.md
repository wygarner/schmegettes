# 0.11.0 internal notes

## Before merging
- **No games in progress:** the deploy restarts the game server. Check before approving the `production` environment.
- **CI:** green on #386 and #394, the two implementation PRs.
- **Staging rehearsal:** Deploy Staging ran on `develop` at `315018b` (run 46696363219, passed), including its migrate step. The first run at that commit (46695085181) was cancelled: it hung in verify because the staging variables still named the old game address.
- **End-to-end on staging:** passed at `315018b` (run 46715547925). It started staging from not running.
- **Phone game on staging:** Wyatt reported it works, 2026-12-01, after the Fly secret was set.
- **Agent QA on staging:** not run; the session preparing the release has no QA account credentials. Not checked by an agent on staging: GH-385.
- **Shipped without staging QA:** Wyatt's decision, 2026-12-01, when approving the scope.
- **Local QA:** GH-385 passed; the evidence is on #386.
- **Production values to set first:** none found. No new secrets or variables.

## Migrations
- `20261130220000_app_admins.sql`: `private.app_admins` (RLS on, no direct grants), `private.admins.can_grant`, and the app-admin functions. It replaces `caller_is_admin`, `admin_current_host_code` and `admin_rotate_host_code` with the same signatures, and adds two audit actions. Additive; compatible with the code already running.

## Contracts
Additive: four `/v1/admin/app-admins` routes and `Profile.adminLevel`.

## Behavior changes to know
- **App admins (#386):** nothing changes for anyone until the owner marks a grantor in SQL (operator-scripts.md, "Grantors and app admins"). `private.require_admin()` is unchanged, so every other admin function refuses app admins.
- **Production game machine (#394):** 512 MB to 256 MB, with `GOMEMLIMIT=200MiB`. If it runs out of memory, Fly restarts it and every live game is interrupted; restore `memory = "512mb"` in `game/fly.toml` with a hotfix.
- **Staging (#394):** already live. Its uptime checks and the "Uptime check failing (staging)" alert were removed by Grafana apply run 46714615523.

## Not verified before release
- **GH-385 on staging:** marking a grantor, adding an account, and the "App admin added" alert firing (and whether its instance carries a `request_id` label). Nothing recorded. A real iPhone was not used in its local QA.
- **256 MB on Fly under load:** tested only locally, in a 256 MB container: 50 games for 30 minutes, peak 57.9 MB, no OOM, errors or reconnects.
- **Staging machine:** a 30-minute game not being stopped, idle stop, and restart after a program is killed. Nothing recorded. Settle idle stop before switching Fly to the Free plan.
- Still open from 0.10.0: iPhone Safari sign-in and autofill while joining must not bring back the microphone question. From 0.9.0: each narrator voice by ear, and a Daily Double on a real phone after a quick buzzed answer. From 0.8.0: iPhone host sound recovery, the Android keyboard on the Fold 8, a pause mid-answer.

## Known issues
- **`/admin` scrolls at 844×390** for a grantor, though the design says it doesn't (#386).
- **Grafana apply** reports the same formatting changes on every run (`1d` to `24h`, `query_type` unset) in the notification policy and rule groups.
- Carried from 0.10.0, not rechecked: a very late option save; two quick option changes then Home; ⚙ in a resume lobby; Faro refusing sends from staging.

## After deploy
- **Deployed on 2026-12-01** by `deploy-prod.yml` run 46724889786 at `03f9846` (the merge of #395), after Wyatt approved the `production` environment. Migration `20261130220000_app_admins.sql` applied; api, game and web deployed; the deployed-commit check passed for all three; deploy annotation written to Grafana.
- **Production health confirmed by Wyatt** on 2026-12-01, with a production smoke test reported as passed. No further evidence of either was recorded.
- **Production game machine size:** 256 MB and one machine, not recorded as checked. `flyctl machine list --app schmegettes-game-prod`.
- **Keep watching** for game restarts or out-of-memory events.
- **Fly Free plan:** only after this, with three machines at most and no old remote builder.
- **What's new:** nothing for players, so a post is Wyatt's call.
