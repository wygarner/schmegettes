# 0.13.0 internal notes

## Before merging
- **CI:** green on #430 (implementation), #429 and #428 (docs). #430 was an ad-hoc change with no task issue.
- **Staging rehearsal:** Deploy Staging ran on `develop` at `24ed1a7` (run 47269606146, passed, including the deployed-commit check). No migration in this release.
- **End-to-end on staging:** passed at `24ed1a7` (run 47270819434). The suite picks by tapping, so it doesn't exercise spoken picks.
- **Release PR CI:** green on #431 (run 47270899525).
- **Agent QA on staging:** not run. The session preparing the release has no QA account credentials, and a headless browser has no microphone, so it can't exercise spoken picks. Unit tests cover an immediate pick on a match, a category alone waiting for the quiet, an amount with no open clue waiting for the quiet, and late recognizer results being ignored (`VoicePick.test.ts`).
- **Human checks on staging (spoken picks on a real phone are on the human checklist).** With control on a phone:
  1. Press the buzzer and say "Science for 400" (a real category and value on the board). The pick goes through with no pause after the last word.
  2. Say only a category with Lowest on. The lowest clue is picked about 1 s after you stop.
  3. Say only a category with Lowest off. "Didn't catch the amount." shows about 1 s after you stop.
  4. Say nothing. "Didn't hear anything." shows about 1 s after the press.
  5. Host device: the same with the space bar or the host's buzzer.
  Result: **not reported before merge.** Wyatt approved the merge on 2026-12-04 without reporting these checks. Run them on production after deploy; if an early pick goes wrong, fix forward.
- **Production values to set first:** none. No new secrets or variables are needed by the services. `CLUE_DATASET_BASE_URL` is now read as a GitHub Environment **secret** by Load Clues. It is not set, which is intentional (see 2026-12-01), and nothing in this release runs Load Clues.
- **No games in progress** when approving the `production` environment: the web deploy reloads players' pages on their next navigation.

## Migrations
None.

## Contracts
None changed.

## Behavior changes to know
- **Spoken picks (`web/src/game/VoicePick.tsx`, `web/src/game/timing.ts`):**
  - Each new interim transcript is checked with `fullPick()`: an amount on the board must be heard (`spokenValue`) and `matchPick` (without Quick picks) must return an open clue. On a match the recognizer is aborted and the clue is picked at once. Later interim or final results are ignored.
  - `PICK_QUIET_MS` is 1000 (was 3000). It still applies after the press if nothing is said, and after the last new words when the pick isn't complete.
  - Risk: a fuzzy category match on a partial transcript could pick early. A value is required before an early pick, and players usually say the category before the value, which limits this. Misses are still reported as `voice_pick_missed`.
- **`load-clues.yml`** reads `secrets.CLUE_DATASET_BASE_URL` (was `vars.`). This is an operator-only workflow and the services don't change.

## Not verified before release
- Spoken picks on real devices (human checks above).
- Still open from 0.12.2: human checks for host sound on a real iPhone (review finding 1). From 0.12.1: spoken-pick per-device details. From 0.12.0: GH-405 on a real stack; GH-399 on a real iPhone; narrator timing and the buzz-in sound on a Daily Double with a real iPhone host. From 0.11.0: GH-385 on staging; 256 MB on Fly under load. From 0.10.0: iPhone Safari sign-in and autofill while joining. From 0.9.0: each narrator voice by ear. From 0.8.0: Android keyboard on the Fold 8, a pause mid-answer.

## Known issues
- Carried from 0.12.2: `Home.test.tsx` "a device without host access enters its host code before the name" can time out in CI.
- Carried from 0.11.0: `/admin` scrolls at 844×390 for a grantor; Grafana apply reports the same formatting changes every run.

## After deploy
- Pending.
