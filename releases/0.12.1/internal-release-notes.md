# 0.12.1 internal notes

## Before merging
- **CI:** green on #420, the implementation PR (including the review fix at `c8d9985`), and on #417 and #418.
- **Staging rehearsal:** Deploy Staging ran on `develop` at `1d63aca` (run 47141830805, passed). No migration in this release.
- **End-to-end on staging:** passed at `1d63aca` (run 47148216536). The suite doesn't speak picks: E2E mode skips the recognizer and narration.
- **Agent QA on staging:** not run; the session preparing the release has no QA account credentials. Unit and integration tests cover the server's `pick_missed` rules, the phone's quiet timer, and the TV's "Come again?".
- **Human checks on staging (required: spoken input through a real phone microphone is on the human checklist).** On desktop Chrome and on an iPhone:
  1. Press, say "<category> for <value>", go quiet: the clue is picked about 3 s after the last word.
  2. Press and say nothing: after about 3 s the phone shows "Didn't hear anything." and the TV says "Come again?".
  3. Say a category not on the board: the phone shows "Didn't catch the category." and the TV says "Come again?".
  4. Press, then press again before 3 s: listening stops, nothing picked, the TV says nothing.
  5. Press, then tap a clue: listening stops, the Pick/Cancel sheet opens, the TV says nothing.
  6. Answers (after a buzz) still end about 1.5 s after the last word.
  Result: **passed**, reported by Wyatt on 2026-12-03 (devices and per-step details not recorded).
- **Release PR CI:** green on #422 (run 47148192106).
- **Production values to set first:** none. No new secrets or variables.
- **No games in progress** when approving the `production` environment: the deploy restarts the game server.

## Migrations
None.

## Contracts
- **Added:** server message `pick_missed {type, roomId, seq, userId}` (`shared/schemas/protocol/server-message.schema.json`). Additive, no subprotocol bump. A web client still on 0.12.0 tracks its `seq` and ignores it, so it causes no sequence-gap reconnect.
- `voice_pick_missed` (client → server) is unchanged.

## Behavior changes to know
- **Phone (`useVoicePick`):** stops the recognizer `PICK_QUIET_MS` (3 s) after the press, or after the last new words. Since GH-339 the recognizer listens through pauses until `stop()`, and spoken picks never called it, so listening ran until the browser gave up. A tapped pick's confirmation sheet (the phone's, or the host device's stage board) cancels listening.
- **Game server:** on `voice_pick_missed` from the controller, on the board and not paused, the room broadcasts `pick_missed` at most once every 3 s. This is independent of the miss log's own limit (1/s, 20 per game per player). One new Debug log, `pick missed sent` (`game_id`, `user_id`).
- **TV:** says "Come again?" once per `pick_missed` while the board is up. Any phase change, pause or resume, snapshot, round start or game over drops it, so it's never said late.
- The 3 s counts from the press, not from when the microphone opens. On iPhone the dictation chime uses part of it; if picks get cut off, that's the thing to change (a product decision).

## Not verified before release
- Still open from 0.12.0: GH-405 on a real stack; GH-399 on a real iPhone; narrator timing and the buzz-in sound on a Daily Double with a real iPhone host. From 0.11.0: GH-385 on staging; 256 MB on Fly under load. From 0.10.0: iPhone Safari sign-in and autofill while joining. From 0.9.0: each narrator voice by ear. From 0.8.0: iPhone host sound recovery, the Android keyboard on the Fold 8, a pause mid-answer.

## Known issues
- Carried from 0.11.0: `/admin` scrolls at 844×390 for a grantor; Grafana apply reports the same formatting changes every run.

## After deploy
- Pending.
