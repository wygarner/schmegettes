---
task-type: bug-fix
task-title: "The host device gets its sound back after leaving the app, or the game waits for a tap"
---
# Host loses audio after leaving the app: task spec

Product brief: [product-brief.md](./product-brief.md). The rule it enforces is already in `docs/product-docs/features/sound-effects/feature-brief.md` ("Sound is required on the host device"). Production (0.12.1) breaks it: the host comes back to the app, the game resumes, and the TV is silent.

## Diagnosis (from the code; not yet reproduced on a device)

`web/src/lib/hostSound.ts` (GH-330) decides that sound is on with one test: `AudioContext.state === "running"`. But the narrator and the sound effects play through more than the context. Both connect to `narratorOutput(ctx)` (`web/src/lib/piper/audio.ts`; `narrator.ts:141`, `sfx.ts:92`). Three things can leave the TV silent while that test passes:

1. **The `<audio>` bridge is paused.** On Safari before 16.4 (no `navigator.audioSession`), `narratorOutput` sends everything into a `MediaStreamAudioDestinationNode` that plays through an `<audio>` element. iOS pauses that element when the page goes to the background. Only `unlockAudio()` calls `element.play()` again.
   - On the way back, `check()` resumes only the context. Safari often allows that without a tap, so the state goes back to `running`, no overlay shows, `host_sound` on is sent, and the game resumes while the bridge stays paused.
   - The overlay tap works today only by accident: the button's `onClick` calls `hostSound.tap()`, and the same click then bubbles to `HostLayout`'s document listener, which calls `unlockAudio()`.
2. **The context is "running" but its clock is frozen.** This is a known iOS Safari failure after a background trip or an interruption. `state` says `running` (sometimes after `interrupted`), but `currentTime` doesn't advance and nothing is heard, so the existing check passes. The only reliable fix is to close the context and create a new one, inside a tap.
3. **The audio session type isn't reasserted.** On iOS 16.4 and later, nothing sets `navigator.audioSession.type = "playback"` again on the way back. If iOS (or a recognizer the browser ended while the page was hidden) left it on something else, the silent switch can mute the TV. This is cheap to reassert and harmless when it's already right.

We can't confirm which of these happened in the reported case without the device. The fix covers all three, and the new telemetry (Subtask 3) records which one occurs, so a repeat can be diagnosed from Grafana. **Before opening the PR, the implementation agent checks Faro in Grafana Cloud for the last 14 days of production `host_sound_off` / `host_sound_on` events.** That shows whether hosts are getting stuck with no `host_sound_off` at all (consistent with causes 1–3) or are hitting `resume_failed` (a different problem). Put what you found in the PR description.

## Approach and decisions

- **Sound counts as on only if the output is verifiably alive**, not just when `state === "running"`. "Alive" means all of:
  - (a) `state === "running"`;
  - (b) `currentTime` advances over a short sample: at least 50 ms of audio time across 150 ms of wall time;
  - (c) if the bridge is in use, `bridge.element.paused === false`.

  This is what the product brief means by "audible". We can't measure sound reaching the speaker, but these are the failure modes we know of.
- **Recovery without a tap does everything `unlockAudio()` does**: reassert the playback session, resume the context, and `play()` the bridge element. Then it verifies. If verification fails, the device shows the overlay and reports `host_sound` off, as the brief requires.
- **The overlay tap restores everything, explicitly.** `tap()` calls `unlockAudio()` itself, synchronously, at the start of the handler. It no longer relies on the click bubbling to `HostLayout`. If the last failure was a **frozen clock**, the tap first **recreates the AudioContext** (also synchronously, inside the tap: iOS only lets a context start from a gesture).
- **Recreating the context** is a new function in `audio.ts`. It closes the old context, clears the cached context and bridge, creates new ones inside the gesture, and notifies subscribers.
  - It's safe while paused: the game is paused for sound, so `HostGame` has already called `stopNarration()` and `stopEffects()` (`HostGame.tsx` ~195).
  - `narrator.ts` and `sfx.ts` already call `audioContext()` every time they play, so they pick up the new context.
  - `hostSound` must move its `statechange` listener to the new context, so `audio.ts` exposes a way to subscribe to context changes.
- **Desktop and Android are unchanged in practice**: their clock advances and they use no bridge. The extra check adds about 150 ms before `host_sound` on is reported after a return. That's within the existing 500 ms resume wait and has no effect on game timing, because the game is paused until then anyway.
- **No server change.** `host_sound` already carries on/off, and the server's pause and resume behavior stays exactly as it is.
- **The microphone:** `VoicePick` runs on players' phones, not on the host device, so no recognizer is listening on the TV when it comes back. Reasserting `playback` there can't cut off listening.

## Subtasks

### 1. `web/src/lib/piper/audio.ts`: check output health, restore, recreate

Add, exported and documented:

- `outputHealth(ctx, opts?): Promise<"ok" | "suspended" | "stalled" | "bridge_paused">`.
  - Checks (a), then samples `currentTime` over `STALL_SAMPLE_MS = 150` for (b), then checks (c).
  - The sampling and timing can be injected (`now`, `wait`), so tests don't use real timers.
  - Returns the first failure in that order.
- `restoreOutput(): void`. Does what `unlockAudio()` does: `ensurePlaybackSession()`, `ctx.resume()`, and a bridge `play()` that ignores rejections. `unlockAudio()` becomes a call to `restoreOutput()`, so the two can't drift apart.
- `recreateAudioContext(): AudioContext | null`. Closes the old context (ignoring errors), clears `ctx` and `bridge`, and calls `audioContext()` and `unlockAudio()`. It's **synchronous**, because it must run inside a tap. Subscribers are notified.
- `onAudioContextChange(fn): () => void`. Subscribes to recreations and returns an unsubscribe function.
- `bridgeInUse(): boolean`. For telemetry.

Keep `setAudioContextForTest` working, and extend it if needed so tests can inject a fake bridge element.

### 2. `web/src/lib/hostSound.ts`: verify, don't assume

- `HostSoundDeps` gains `restore: () => void`, `health: (ctx) => Promise<Health>`, `recreate: () => AudioContext | null` and `onContextChange`. Defaults come from `audio.ts`, and tests inject fakes. `context` stays.
- `check(cause)`:
  - When hidden, report off with cause `"hidden"` (as today).
  - Otherwise, call `restore()`.
  - If not running, race the resume against `waitMs` (as today).
  - Re-check `hidden()`, then call `health(ctx)`.
  - On `"ok"`: unblock and report on (`via: "auto"`).
  - On anything else: block, report off with that health value as the cause, and remember it as `lastFailure`.
- `tap()`:
  - **Synchronously:** if `lastFailure === "stalled"`, call `recreate()`; otherwise call `restore()`.
  - Then wait for the resume as today and call `health()`.
  - On `"ok"`: unblock and report on with `via: "tap"`, or `"tap_recreated"` when the context was recreated.
  - On failure: return false. The overlay stays, `lastFailure` is updated, and a second tap with `"stalled"` recreates the context.
- `statechange` listener: it's attached to the current context and moved to the new one through `onContextChange`. The function returned by `start()` removes it from whichever context it's on.
- The cause `"interrupted"` stays for `statechange`-triggered checks that fail.
- `SoundOffCause` gains `"stalled"` and `"bridge_paused"`. `"suspended"` from health maps to the trigger's existing cause (`"resume_failed"` or `"interrupted"`), so existing dashboards keep their meaning.
- Keep the `reported` de-duplication and `resync()` behavior.

### 3. Telemetry (Faro `track`, no server logs)

- `host_sound_off`: `{ cause, bridge: "yes" | "no" }`. `cause` now includes `stalled` and `bridge_paused`.
- `host_sound_on`: `{ via: "auto" | "tap" | "tap_recreated", bridge: "yes" | "no" }`.
- No other fields. No user, room, or device identifiers are added beyond what Faro already attaches.

### 4. `web/src/game/HostGame.tsx` / `useHostSound.ts`

- `useHostSound` passes the defaults from `audio.ts`. No other change to the hook's API.
- `unblockSound` keeps calling `hostSound.tap()` as the first statement in the handler. `HostLayout`'s document listeners stay: they unlock sound on other taps.

### 5. Docs

`docs/product-docs/features/sound-effects/feature-brief.md`, in "Sound is required on the host device", gets one sentence: sound counts as back only when it's actually playing (the narrator's output is running and moving), and one tap brings back the narrator and sound effects together. No other doc changes.

## Key files

| File | Change |
|---|---|
| `web/src/lib/piper/audio.ts` | `outputHealth`, `restoreOutput`, `recreateAudioContext`, `onAudioContextChange`, `bridgeInUse`; `unlockAudio` → `restoreOutput` |
| `web/src/lib/hostSound.ts` | Verify with health; recovery steps for auto and tap; follow a recreated context; new causes |
| `web/src/game/useHostSound.ts` | Wire the defaults |
| `web/src/lib/hostSound.test.ts`, `web/src/lib/piper/audio.test.ts` | Tests below |
| `docs/product-docs/features/sound-effects/feature-brief.md` | One sentence |

## Contracts preserved

No `shared/` change. `host_sound { on }` is unchanged, and the game server is untouched. Faro event names are unchanged. Their `cause` and `via` values are extended, and a `bridge` field is added, which is additive.

## Success criteria

From the product brief, checked by hand on a device during review:

- On iPhone Safari, mid-game, after 10 s in another app and after the lock screen:
  - Either the narrator is heard on the next line with no tap,
  - or the overlay shows, the game is paused, and after **one** tap the narrator and sound effects are heard.
- The same on the 3rd consecutive trip away in one game.
- It never happens that the overlay is gone, the game is running, and the TV is silent.
- On desktop Chrome and Safari, switching tabs and coming back never shows the overlay.
- `host_sound_on` / `host_sound_off` in Faro carry `via` / `cause` and `bridge` as specified.

From the code, checked by unit tests:

- A context that reports `running` with a frozen `currentTime`, or a paused bridge, never produces `host_sound` on.
- `tap()` calls restore (or recreate after `"stalled"`) synchronously, before its first `await`.

## Test plan

`web` only, run with `mise run test:web -- src/lib/hostSound.test.ts src/lib/piper/audio.test.ts`, plus `cd web && npm run typecheck`.

**`audio.test.ts`** (fake `AudioContext` with a settable `state` and `currentTime`, plus a fake bridge element):
- `outputHealth` returns `ok` when running with the clock moving; `suspended` when not running; `stalled` when `currentTime` doesn't move; `bridge_paused` when the bridge exists and is paused.
- `restoreOutput` sets the session to `playback`, calls `resume()`, and calls bridge `play()`. A rejected `play()` is swallowed.
- `recreateAudioContext` closes the old context, returns a new one, resets the bridge, and notifies subscribers; unsubscribing works.

**`hostSound.test.ts`** (extend the existing harness with fake `restore`, `health`, `recreate`, `onContextChange`):
- Return with health `ok` sends on with `via: "auto"` and no overlay. This is the existing behavior, now through health.
- **Regression:** the context resumes on its own but health is `bridge_paused` or `stalled`. The overlay shows, off is sent with that cause, and on is never sent.
- `tap()` after `stalled` calls `recreate` synchronously (assert before awaiting), then on `ok` sends on with `via: "tap_recreated"`.
- `tap()` after `bridge_paused` calls `restore` synchronously, not `recreate`.
- A tap that fails keeps the overlay; a second tap that succeeds clears it.
- Three hide/show cycles in a row each end with sound on (fake health `ok`), with exactly one on and one off per cycle.
- After a recreate, a `statechange` on the new context triggers a check, and one on the old context doesn't.
- Hidden during the health sample reports `hidden`, not a health failure.

No `game`, `api`, `worker`, or `supabase` tests: nothing there changes.

## Database migration plan

None.

## Logging requirements

No server logs change. The browser telemetry is in Subtask 3. Per `logging-conventions.md` §5, the events carry only enum values (`cause`, `via`, `bridge`): no tokens, answers, emails, or room or user identifiers are added. No `console.*` output is added.

## Docs to update

- `docs/product-docs/features/sound-effects/feature-brief.md` (Subtask 5)
- The header comment in `web/src/lib/hostSound.ts` describes the new rule (verified output, recreate on a frozen clock).

## Branch

`bug-fix/GH-425-host-loses-audio-after-leaving-app`, from and into `develop`
