# 0.10.0 internal notes

## Before merging
- **CI:** green on every PR in this release; every commit since 0.9.0 came through a PR.
- **Staging rehearsal:** Deploy Staging ran on `develop` at `1829707` (#373, 2026-11-30, passed). No migrations to rehearse.
- **End-to-end on staging:** passed at `1829707` (run 46462990794). Two earlier runs the same day failed at `be2693b`: run 46451210805 on a category named "DRAFT PICKS" (GH-371) and run 46451496669 on the options race (GH-370). Both are fixed here.
- **Agent QA on staging:** not run; the session preparing the release has no QA account credentials (GH-322 covers this). Not checked by an agent on staging: every change in this release.
- **Shipped without staging QA:** Wyatt's decision, 2026-11-30, when approving the merge. The iPhone Safari check below was not confirmed at that point either.
- **Local QA:** Wyatt reported passes for GH-365 and GH-370. The evidence isn't on #366 or #373, which still say "QA: partial" (stubbed browser checks by Claude).
- **Production values to set first:** none. No new secrets or variables.

## Migrations
None.

## Contracts
None changed. Only `web` changes for players; the game server and API are rebuilt from the same code.

## Behavior changes to know
- **Joining (#366):** one more screen for guests on a new join. It's skipped when the guest is in another room, has a resume invite, or either can't be told, because signing in deletes the guest and its seat.
- **Sign-in elsewhere (#366):** if the profile can't be read right after signing in, the player is no longer asked for a name (it could have replaced a real one).
- **Start (#373):** a press during an option save is held for at most 5 s. A save gives up after 10 s.

## Not verified before release
- **iPhone Safari:** signing in, and password autofill, while joining must not bring back the microphone question (#366). Not confirmed.
- **Creating an account and signing in while joining,** including taking a seat back in the lobby, mid-game and from a resume code: not covered by E2E (its phones play as guests), and no evidence recorded.
- **A save that can't complete** (the messages in the host lobby) on a real device.
- Still open from 0.9.0: each narrator voice by ear, and a Daily Double on a real phone after a quick buzzed answer. From 0.8.0: iPhone host sound recovery, the Android keyboard on the Fold 8, a pause mid-answer.

## Known issues
- **A very late option save** can reach the server after the lobby gave up on it, so "Start plays the ones shown in ⚙" can be wrong. Very unlikely; accepted in GH-370.
- **Two quick option changes, then Home** before the first is saved: the second isn't sent.
- **⚙ shows in a resume lobby** though the docs say it doesn't (from reading the code); changing options there has no effect.
- **Faro on staging** (from 0.9.0): the browser refused sends to the Grafana Faro collector. On 2026-11-30 the collector still didn't allow a preflight from `staging.schmegettes.app`; it accepted one from `schmegettes.app`. Not yet a task.

## After deploy
- **Production health** (release-strategy.md step 6): uptime checks green, and no new server errors, client errors, room crashes or stuck phases since the deploy annotation.
- **Deployed on 2026-11-30** by `deploy-prod.yml` run 46467371545 at `d57870a` (the merge of #374), after Wyatt approved the `production` environment. api, game and web deployed, with no migrations to apply; the deployed-commit check passed for all three (`schmegettes-api-prod.fly.dev`, `schmegettes-game-prod.fly.dev`, `schmegettes.app` all report `d57870a`); deploy annotation written to Grafana.
- **Production health confirmed by Wyatt** on 2026-11-30. No evidence of the production smoke or the iPhone Safari check was recorded with it. The sign-offs for 0.8.0 and 0.9.0 are also still pending.
- **Production smoke** with QA accounts, within the production rules.
- **Post What's new** from the production Admin page, using `user-release-notes.md`.
