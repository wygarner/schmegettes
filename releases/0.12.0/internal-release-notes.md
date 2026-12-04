# 0.12.0 internal notes

## Before merging
- **No games in progress:** the deploy restarts the game server, and a game started on the old server would mix Daily Double rules. Check before approving the `production` environment.
- **CI:** green on #402 and #409, the two implementation PRs (#409's run was dispatched: 46938286789), on #406, and on `develop` at `b0205b1` (run 46943478222, dispatched).
- **Staging rehearsal:** Deploy Staging ran on `develop` at `833d4fe` (run 46972090365, passed). No migration in this release.
- **End-to-end on staging:** passed at `833d4fe` (run 46976510883), including the new Daily Double buzz-in path in `playDailyDouble`.
- **Agent QA on staging:** not run; the session preparing the release has no QA account credentials. Not checked by an agent on staging: GH-405, GH-399.
- **Release PR CI:** green on #416 (run 46976409083).
- **Production values to set first:** none found. No new secrets or variables.

## Migrations
None.

## Contracts
None changed in `shared/`. The game protocol's messages are unchanged; on a Daily Double the server now sends the buzzing phase it sends for any clue.

## Behavior changes to know
- **Daily Double (#409):** after the reading, the server opens buzzing with `2 × buzzWindow` (18 s by default). Only the picker's buzz counts; anyone else's is ignored, with no lockout. No buzz in the window is judged as nothing heard: −wager, an answer record with rule `nothing_heard`, and the picker keeps control. A resume re-reads the clue and opens a fresh window.
- **iPhone listening (#402):** the 1.5 s quiet timer restarts only when the transcript changes, and `stop()` aborts after 750 ms if the browser never fires `onend`.
- **Production deploys (#397):** a push to `production` that changes only `releases/**` starts no deploy. This release's sign-off is the first to rely on it.

## Not verified before release
- **GH-405 on a real stack:** agent QA was not run on #409 (no QA Host sign-in). Its QA table lists the steps to check on staging.
- **GH-399 on a real iPhone:** the local stack can't drive iPhone Safari's speech recognition. Check on staging: buzz, speak, go quiet; listening should end about 1.5 s later.
- **Narrator timing and the buzz-in sound on a Daily Double** with a real iPhone host.
- Still open from 0.11.0: GH-385 on staging; 256 MB on Fly under load. From 0.10.0: iPhone Safari sign-in and autofill while joining. From 0.9.0: each narrator voice by ear. From 0.8.0: iPhone host sound recovery, the Android keyboard on the Fold 8, a pause mid-answer.

## Known issues
- Carried from 0.11.0: `/admin` scrolls at 844×390 for a grantor; Grafana apply reports the same formatting changes every run.

## After deploy
- **Deployed on 2026-12-02** by `deploy-prod.yml` run 46979713976 at `8f3ad60` (the merge of #416), passed, including the deployed-commit check. No migration.
- **Production health confirmed by Wyatt** on 2026-12-03. No further evidence (dashboard view or smoke-test details) was recorded.
- **What's new:** post from the production devtools Admin page, using `user-release-notes.md`. Wyatt's step.
