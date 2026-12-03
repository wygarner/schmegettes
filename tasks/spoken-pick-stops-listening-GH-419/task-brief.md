---
task-type: bug-fix
task-title: "A spoken pick stops listening after 3 seconds of quiet, and the narrator says \"Come again?\" on a miss"
---
# Task brief: spoken-pick-stops-listening

Product brief: [product-brief.md](product-brief.md)

## Root cause

GH-339 made the recognizer in `web/src/lib/speech.ts` continuous (`rec.continuous = true`). It now restarts after a pause, up to `MAX_RESTARTS`, and only `stop()` ends it. Answers got a quiet timer that calls `stop()` (`useAnswerCapture.ts`, `ANSWER_QUIET_MS`, tuned in GH-399). `useVoicePick` (`web/src/game/VoicePick.tsx`) never calls `stop()`: it starts the recognizer and waits for `onFinal`, which only comes after `stop()` or after the browser gives up. So the buzzer stays `listening` indefinitely.

## Approach

1. **Phone:** give `useVoicePick` its own quiet timer of 3 s (`PICK_QUIET_MS`). It's armed on start and re-armed only when the heard text changes, the same "new words" rule as answers. When it fires, it calls `rec.stop()`. The existing `onFinal` path then picks or reports the miss. `speech.ts` is unchanged: its `STOP_FALLBACK_MS` already finishes a `stop()` when Safari never fires `onend`.
2. **Server:** the `voice_pick_missed` report the phone already sends on every miss also triggers a new broadcast, `pick_missed`. The broadcast happens only from the controller on the board while not paused, at most once every 3 s per room. It's independent of the existing log rate limit (1/s, 20 per game), which stays as it is.
3. **TV:** the host device turns `pick_missed` into a one-off narrator line, "Come again?", through the existing `currentSpeech` / `say` path in `HostGame.tsx`. It's never replayed after a pause or a reload.

Picks get a new constant instead of `ANSWER_QUIET_MS` (1.5 s), because the product brief sets 3 s for picks and answers must not change.

## Subtasks

### 1. `shared/`: new server message `pick_missed` (additive)

- `shared/schemas/protocol/server-message.schema.json`: add `PickMissed` to `oneOf` and `$defs`:
  - `type`: const `"pick_missed"`; `roomId`: string; `seq`: integer; `userId`: string (who missed).
  - All four are required. Description: "A spoken pick by the player in control picked nothing. The host device says 'Come again?'. Sent live only; never in a snapshot."
  - No other fields: the reason and the words heard stay on the phone and in the server log.
- Run `mise run gen` and commit the generated TS and Go (`shared/generated/ts/…`, `game/internal/contracts/contracts_gen.go`).

**Key files:** `shared/schemas/protocol/server-message.schema.json`, generated outputs.

### 2. `game/`: broadcast `pick_missed`

In `game/internal/room/game.go`, case `"voice_pick_missed"`:

- Keep the existing checks in order: decode/validate, then `r.game == nil`, phase not `board`, or sender not `Controller()` → return.
- **New:** if `!r.game.Paused()` and `now.Sub(r.lastPickMissedAt) >= pickMissedEvery` (3 s; the zero time always passes), set `r.lastPickMissedAt = now` and `r.broadcast(contracts.PickMissed{Type: "pick_missed", RoomId: r.roomID, UserId: c.UserID})`. Stamp `Seq` in `broadcast()`'s type switch, like `PhaseChanged`.
- Then the existing `allowVoicePickMiss` log limit and the Info log, unchanged. The broadcast **must not** depend on `allowVoicePickMiss`, because that limit stops after 20 misses per game.
- `lastPickMissedAt` is a `Room` field. Reset it to zero when a new game starts (where `voicePickMisses` is keyed by `gameID`), or key it by `gameID` the same way.
- Constant: `pickMissedEvery = 3 * time.Second`, next to the handler, with a comment pointing at the product brief.

**Key files:** `game/internal/room/game.go`, `game/internal/room/room.go` (field and `broadcast` seq switch), `game/internal/room/game_test.go`.

### 3. `web/`: the phone stops listening after 3 s of quiet

- `web/src/game/timing.ts`: `export const PICK_QUIET_MS = 3000;` with a comment: a spoken pick ends 3 s after the last new words, or 3 s after the press if nothing is said.
- `web/src/game/VoicePick.tsx` (`useVoicePick`):
  - `quietRef` timer and `lastTextRef`.
  - After `rec.start()` succeeds, arm `setTimeout(() => recRef.current === rec && rec.stop(), PICK_QUIET_MS)`.
  - In `rec.onInterim`: `setHeard(text)` as now. If `text !== lastTextRef.current`, re-arm the timer. A resent identical result doesn't re-arm it.
  - Clear the timer in `cancel`, in `onFinal`, and on unmount.
  - The `onFinal` logic is unchanged. Empty text gives "Didn't hear anything." and a `nothing-heard` report; no match gives the reason and a report; a match calls `onPick`. Every miss already sends `voice_pick_missed`, which now also drives "Come again?".
  - Cancel (press again), tap-pick, and loss of control go through `cancel()` → `abort()`. `abort()` sets `done`, so no `onFinal` fires and no report is sent, which means no "Come again?". Keep it that way.
- `web/src/game/PlayerControls.tsx`: no change expected. The `listening` hint text is unchanged.

**Key files:** `web/src/game/VoicePick.tsx`, `web/src/game/timing.ts`, new `web/src/game/VoicePick.test.ts`.

### 4. `web/`: the TV says "Come again?"

- `web/src/lib/room.ts`:
  - Add `pickMissed?: { seq: number; userId: string }` to `RoomState`.
  - Reducer `case "pick_missed"`: set `pickMissed` from the event (`seq` from the message).
  - Clear `pickMissed` (set to `undefined`) on `phase_changed`, `round_started`, `game_paused` (paused or resumed), `room_snapshot`, and `game_over`. So a miss is never said after a pause or a reload, or once the board is gone.
- `web/src/lib/speech.ts` (next to the other narrator lines): `export const COME_AGAIN = "Come again?";`
- `web/src/game/HostGame.tsx`, `currentSpeech`: **before** the `if (!clue) return null` guard, add: if `state.phase === "board"` and `state.pickMissed` and `!revealing`, return `{ key: \`again:${state.pickMissed.seq}\`, text: COME_AGAIN, clueId: "", reportDone: false }`.
  - The existing effects already give the right behavior. Each miss has a new key, so it's said once. Leaving the board changes the key and stops it. A pause stops it, and the reducer clears `pickMissed`, so it isn't said on resume.
  - On "waits for the current line": when the board comes back, `clueEnd` is gone and the correct-response line has already been stopped by the existing `!speechKey` / key change. So no line is playing on the board when a miss arrives, and no queueing is needed. Implement this as a new keyed speech; don't add a queue.
- Phones ignore `pick_missed` apart from the reducer field (no UI).

**Key files:** `web/src/lib/room.ts`, `web/src/lib/speech.ts`, `web/src/game/HostGame.tsx`, tests in `web/src/lib/room.test.ts` and `web/src/game/HostGame.test.tsx`.

### 5. Docs

See "Docs to update".

## Contracts

- **Changed, additively:** a new server message `pick_missed` (`type`, `roomId`, `seq`, `userId`). Per `docs/system-docs/architecture/api-contract.md`, a new message type is compatible, so no subprotocol bump. An older web client still running during deploy falls through the reducer's `default` and ignores it.
- **Preserved:** `voice_pick_missed` (client → server) is unchanged in shape and meaning. `RoomSnapshot` and `PhaseChanged` are unchanged. `pick_missed` is never in a snapshot.
- No REST or database change.

## Database migration plan

None.

## Success criteria

- Saying a valid pick and staying quiet picks the clue about 3 s after the last new word (unit: fake timers; by hand: iPhone Safari and desktop Chrome).
- Pressing and saying nothing ends listening about 3 s after the press, shows "Didn't hear anything.", and the TV says "Come again?".
- A non-matching pick ends about 3 s after the last new word, shows its reason, and the TV says "Come again?".
- A repeated identical interim result doesn't extend listening.
- Cancelling with a second press, tapping a clue, or losing control never sends `voice_pick_missed`, so no "Come again?".
- The server broadcasts `pick_missed` only from the controller, on the board, while not paused, at most once per 3 s per room, and still after the 20-miss log limit is reached.
- After a pause and resume, or a reload, a miss from before is not said.
- Answers are unchanged: `useAnswerCapture` and `ANSWER_QUIET_MS` are untouched, and their tests pass.

## Test plan

**game** (`mise run test:game -- ./internal/room/...`), in `game/internal/room/game_test.go`, next to the existing `voice_pick_missed` tests:
- The controller's miss on the board → every client receives `pick_missed` with `userId` and an increasing `seq`.
- A miss from a non-controller, outside `board`, or while paused → no `pick_missed`.
- Two misses less than 3 s apart → one `pick_missed`; a third 3 s or more after the first → a second broadcast (inject `now`).
- After 20 logged misses (the log limit is exhausted), a miss 3 s later still broadcasts `pick_missed`.
- An invalid `problem` still gets `invalid_message` and no broadcast.

**web** (`mise run test:web -- <file>`):
- New `src/game/VoicePick.test.ts` (fake recognizer via the `speech.ts` factory hook, fake timers):
  - No interim for 3 s after start → `stop()` called; then `onFinal("")` → problem "Didn't hear anything." and the report has `nothing-heard`.
  - Interim "science", then "science for 400" at 2 s → no stop at 3 s; stop at 5 s; final matches → `onPick` called, no report.
  - The same interim text repeated → the timer is not re-armed.
  - `cancel()` before 3 s → no `stop()`, no `onPick`, no report; the timer is cleared.
  - Unmount clears the timer.
- `src/lib/room.test.ts`: `pick_missed` sets `pickMissed`; `phase_changed`, `game_paused`, `room_snapshot`, and `round_started` clear it.
- `src/game/HostGame.test.tsx`: on the board with `pickMissed` → narrates `"Come again?"` once; a new `seq` narrates again; paused → nothing; not on the board → nothing.
- Run the existing `src/game/useAnswerCapture.test.ts` and `src/lib/speech.test.ts` to confirm answers are unchanged.

**shared:** `mise run gen` produces no diff after committing.

No E2E change: E2E mode skips narration and the recognizer.

## Logging requirements

- No new log events. The existing Info `voice pick` / `outcome=missed` log (with `game_id`, `user_id`, `problem`, `heard` clipped, `alternatives` clipped, `categories`) stays as it is and keeps its own rate limit.
- Optional: one Debug event `pick missed sent` with `game_id`, `user_id` when broadcasting. Nothing else.
- No tokens, emails, or answers above `debug` are logged. `pick_missed` carries no heard text.

## Docs to update

- `docs/product-docs/features/gameplay/interaction-design.md`:
  - The `listening` buzzer row: "Listening ends 3 s after the last new words (or 3 s after the press if nothing is said). A press stops listening; nothing is picked."
  - The spoken-pick flow: a miss shows its reason and the TV says "Come again?".
  - Edge-case table: cancel, tap, or loss of control means no "Come again?"; not said while paused or after a resume.
- `docs/product-docs/features/gameplay/feature-brief.md`: spoken picks: 3 s of quiet ends listening; "Come again?" on a miss.
- `docs/system-docs/architecture/realtime-game-server.md`: next to `voice_pick_missed`, document `pick_missed` (who triggers it, the 3 s room limit, live only, independent of the log limit).

## Branch
`bug-fix/GH-419-spoken-pick-stops-listening`, from and into `develop`
