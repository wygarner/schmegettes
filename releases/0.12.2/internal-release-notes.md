# 0.12.2 internal notes

## Before merging
- **CI:** green on #426 (implementation), #424 (task spec) and #423 (product brief).
- **Staging rehearsal:** Deploy Staging ran on `develop` at `4fbf6b7` (run 47188484349, passed). No migration in this release.
- **End-to-end on staging:** passed at `4fbf6b7` (run 47199098572). The suite runs in E2E mode, which skips narration, so it doesn't exercise host sound.
- **Agent QA on staging:** not run. The session preparing the release has no QA account credentials, and headless browsers can't reproduce the iOS failures this fixes. Unit tests cover the health check, restore, recreate, and the return and tap paths (`hostSound.test.ts`, `audio.test.ts`).
- **Human checks on staging (required: narrator sound on a real iPhone host is on the human checklist).** Host on an iPhone, mid-game, with phones joined:
  1. Switch to another app for 10 s and come back. Either the narrator is heard on the next line with no tap, or **Tap to turn on sound** shows, the game is paused, and one tap brings back the narrator and sound effects.
  2. Lock the screen for 10 s and unlock. Same result.
  3. Do step 1 three times in a row. Sound comes back every time.
  4. Never: the overlay is gone, the game is running, and the TV is silent.
  5. The overlay never shows when sound is actually fine, and a tap always clears it, possibly after a second tap (review finding 1, below).
  6. Desktop Chrome and Safari: switching tabs and coming back never shows the overlay.
  Result: **not reported before merge.** Wyatt approved the merge on 2026-12-03 without reporting these checks. Run them on production after deploy; if checks 4 or 5 fail, fix forward (see review finding 1 below).
- **Release PR CI:** green on #427 (run 47198879431) after one rerun. The first attempt failed in `src/pages/Home.test.tsx` ("a device without host access enters its host code before the name": `Your name` not found within the 1 s `waitFor`). That's a timing flake unrelated to this release: the branch differs from `develop` only in `releases/`, and the same code passed on #426 and on the rerun.
- **Production values to set first:** none. No new secrets or variables.
- **No games in progress** when approving the `production` environment: the web deploy reloads hosts' pages on their next navigation, and the game server is redeployed with the same code.

## Migrations
None.

## Contracts
None changed. `host_sound {on}` is unchanged. Faro events `host_sound_off` / `host_sound_on` are additive:
- `host_sound_off.cause` gains `stalled` and `bridge_paused`.
- `host_sound_on.via` gains `tap_recreated`.
- Both carry `bridge: yes|no`.

## Behavior changes to know
- **Host device (`web/src/lib/hostSound.ts`, `web/src/lib/piper/audio.ts`):**
  - Sound counts as on only when `outputHealth` is `ok`: the context is running, its clock moves at least 50 ms in 150 ms, and the bridge isn't paused.
  - On every return (visibility change, `pageshow`, a `statechange`, or a resync after a reconnect), the device calls `restoreOutput()` (playback session, context resume, bridge `play()`) before checking.
  - The overlay tap restores sound synchronously before its first `await`. After a `stalled` result, it replaces the `AudioContext` (`recreateAudioContext()`) instead.
- **Reporting sound on takes about 150 ms longer** after a return, for the clock check. The game is paused until then anyway, so no game timer is affected.
- **Telemetry gap fixed:** a cause found after the device was already reported off (`hidden`) is now tracked without re-sending `host_sound`. Before this, `resume_failed` on the way back never reached Faro, so older data under-counts failed returns.

## Not verified before release
- **Review finding 1 (accepted unfixed at merge):** a single 150 ms clock sample may read a just-resumed or just-created iOS context as `stalled`. That would show an unneeded overlay. In the worst case each tap would recreate the context and fail again, leaving the host stuck behind the overlay. Human check 5 covers it. If it happens, fix forward by requiring 3 consecutive stalled samples.
- **A frozen clock found only during a tap** (the overlay came from another cause) takes two taps, because a new context can only be created inside a tap.
- **Production telemetry before the fix:** the 14-day `host_sound_off` / `host_sound_on` check in Schmegettes' Grafana stack wasn't done. The agent's Grafana connection is a different stack.
- **The root cause of the reported bug** isn't confirmed on a device. The fix covers the three causes found in the code (paused bridge, frozen clock, playback session not reasserted).
- Still open from 0.12.1: spoken-pick per-device details. From 0.12.0: GH-405 on a real stack; GH-399 on a real iPhone; narrator timing and the buzz-in sound on a Daily Double with a real iPhone host. From 0.11.0: GH-385 on staging; 256 MB on Fly under load. From 0.10.0: iPhone Safari sign-in and autofill while joining. From 0.9.0: each narrator voice by ear. From 0.8.0: Android keyboard on the Fold 8, a pause mid-answer. (0.8.0's "iPhone host sound recovery" is covered by this release's human checks.)

## Known issues
- New: `Home.test.tsx` "a device without host access enters its host code before the name" can time out in CI (seen once on #427).
- Carried from 0.11.0: `/admin` scrolls at 844×390 for a grantor; Grafana apply reports the same formatting changes every run.

## After deploy
- Pending.
