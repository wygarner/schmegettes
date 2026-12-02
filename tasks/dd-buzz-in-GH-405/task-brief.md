---
task-type: enhancement
task-title: "Daily Doubles: buzz in like any clue, with twice the time"
---
# Task spec: dd-buzz-in

Product brief: [product-brief.md](./product-brief.md). Durable docs (already merged in #400): `docs/product-docs/features/wagers/{feature-brief,interaction-design}.md`, and one line each in `gameplay/feature-brief.md`, `gameplay/interaction-design.md` and `sound-effects/feature-brief.md`.

## Summary

Today a Daily Double goes `clue_reading → answering` and the picker's phone starts listening on its own (`afterReading` → `startDDAnswer`). The new flow is `clue_reading → buzzing_open → answering`, as for any clue, with three differences:

1. Only the picker (`g.control`) may buzz. Every other buzz is ignored, during the reading too.
2. The window is **2 × the game's buzz window** (18 s at the standard 9 s).
3. If the window runs out, it's no answer: **−wager**, recorded as a judged answer (rule "nothing heard"), then the clue ends. There's no reopen.

Answering after the buzz is unchanged: `startAnswer`, 6 s to begin and 6 s to finish.

## Contracts preserved

No change in `shared/`. Phones and the TV already get `phase`, `deadlineAt` and `activeClue.dailyDouble`. `deadlineAt` is the real clock. The bar's full length (`total`) is computed on the client as twice `buzzWindowMs` on a Daily Double. `buzzWindowMs` in the snapshot stays the regular window. `buzz_result` (won / locked out) is sent as for any clue. No `mise run gen`.

## Subtasks

### 1. `game/`: server flow

**Key files:** `game/internal/play/game.go`, `game/internal/play/wager.go`

- Add `func DDBuzzWindow(buzz time.Duration) time.Duration { return 2 * buzz }` (or a `g.ddBuzzWindow()` method) next to `Windows`, with a comment citing the wagers doc. It is not a fixed constant: it follows `g.buzzWindow`.
- `afterReading`: drop the Daily Double branch, so a Daily Double also calls `openBuzzing`. In `openBuzzing`, use the doubled window when `g.ddActive()`. Delete `startDDAnswer` once it's unused.
- `Buzz`: replace `|| g.ddActive()` in the guard with `|| (g.ddActive() && user != g.control)`, so a non-picker gets `ErrIgnored` (no reject, no lockout). The picker goes through the normal path: an early buzz during `stepReading` gets the 250 ms lockout, and a buzz during `stepBuzzing` wins and calls `startAnswer`.
- `Timeout`, `case stepBuzzing`: on a Daily Double, set `g.answering = g.control` and call `g.judge(now, &e, []string{""})`. That gives −wager, an `answer_judged` with `wager`, an answer record with rule "nothing heard", and `endClue(Unanswered)` through the existing `dd` branch. Regular clues keep `endClue` as today.
  - Check that `judge.Judge([]string{""}, …)` really gives the nothing-heard rule, and that the `answer_judged` for an empty answer looks the same as an answering timeout with silence (it should: that path already calls `judge` with `""`).
- `Disconnect`: no change needed. The picker disconnecting during `stepBuzzing` doesn't touch the clue, so the deadline runs on and the timeout costs the wager. The existing `!g.ddActive()` guard on the answering branch stays.
- `pause` / `resume`: no change. `resume` already re-reads from `stepBuzzing`, then opens a full window again through `afterReading → openBuzzing`.
- `recoverDailyDouble`: no change (a locked wager resumes in `clue_reading`).
- Update the comments that say a Daily Double has no buzzing (`afterReading`, `Buzz`, `ddActive` callers).

### 2. `web/`: phone, host device, timing

**Key files:** `web/src/game/timing.ts`, `web/src/game/buzzerState.ts`, `web/src/game/PlayerControls.tsx`, `web/src/game/HostGame.tsx`, `web/src/game/PlayerColumn.tsx`

- `timing.ts`: add `ddBuzzWindowMs(s) = 2 * buzzWindowMs(s)` with a comment that mirrors the server. Add a helper (for example `clueBuzzWindowMs(state)`) that picks the right one from `state.activeClue?.dailyDouble`.
- `buzzerState.ts` `canBuzz`: on a Daily Double, return true only for `state.controllingUserId === userId` (the other conditions still apply). Everyone else keeps `idle`. The rest of `buzzerState` then gives the picker `dim` while the clue is read, `early` after a lockout, `lit` in `buzzing_open`, and `answering` after the buzz.
- `PlayerControls.tsx`:
  - DD `clue_reading`, picker: "Listen…" with the sub "Buzz when it lights up." Remove "you'll answer when the clue ends."
  - DD `buzzing_open`, picker: the regular "BUZZ IN!" with `Countdown total={ddBuzzWindowMs(state)}`.
  - DD `buzzing_open`, anyone else: "{Name} is answering a Daily Double." (today's `buzzing_open` case would show BUZZ IN! to them, which is wrong).
  - DD `answering`: unchanged.
  - The press handler (around line 89) already sends `buzz` only when `canBuzz` says so. Confirm that a non-picker's press on a Daily Double only animates and sends nothing.
- `HostGame.tsx`:
  - The stage countdown (line ~460) uses the helper, so a Daily Double bar is scaled to 18 s. The lit `yellow.4` border appears as for any `buzzing_open`.
  - The buzz-in sound (line ~220) already fires on `buzzing_open → answering`, so it now plays on Daily Doubles too. Update the comment that says a Daily Double never reaches `buzzing_open`.
  - When the host is the picker, the host's buzzer in the player column goes `lit` through the same `buzzerState`, and the space bar buzzes. Check that the space-bar handler gates on `canBuzz`.
- `PlayerColumn.tsx` (line ~56): during a Daily Double's `buzzing_open`, the picker's chip reads "BUZZ IN" instead of "PICKING", so the room can see whose turn it is. Other tiles are unchanged.

### 3. `e2e/`: critical path

**Key file:** `e2e/tests/critical-path.spec.ts`

- `playDailyDouble` (line ~195) waits for the phone to listen on its own after the wager. Change it to call `buzzAndAnswer(ctl.page, "a daily double guess")` after the wager: wait for "Buzz now", press, then say it. Use `CLUE_TIMEOUT` for the wait, because the reveal and the reading come first.
- Update the `say` doc comment (line ~139), which describes the old auto-listen after a wager.
- Section 6 (the rest of the board "times out"): a Daily Double there is still wagered and answered through `playDailyDouble`, so it needs no other change.

### 4. Docs

- `docs/system-docs/architecture/realtime-game-server.md`:
  - line ~55: "A won buzz (or a Daily Double answer)" becomes "A won buzz (a Daily Double's too)".
  - line ~66, the Daily Double bullet: after the reading, `buzzing_open` for the picker only, at 2 × the buzz window. Buzzes from anyone else are ignored. A won buzz answers for ± the wager. The window running out is judged as nothing heard (−wager). A disconnect doesn't stop the window.
- `docs/system-docs/engineering/testing-strategy.md` line ~69: "a Daily Double is wagered, buzzed and answered".
- Code comments: `game.go` / `wager.go` / `timing.ts` / `HostGame.tsx`, as above.

## Success criteria

- After a Daily Double reading, the phase is `buzzing_open` with `deadlineAt` = now + 2 × buzz window. Nobody is answering and no microphone opens.
- Only the picker can buzz: a buzz from any other contestant (or the host when not the picker) is `ErrIgnored` in both `clue_reading` and `buzzing_open`, with no `buzz_result` sent.
- The picker's early buzz gets the 250 ms lockout. Their buzz in the window wins and moves to `answering` with the normal begin/finish stages.
- Correct: +wager, the picker keeps control. Incorrect or silent: −wager, the clue ends, no reopen.
- The window runs out: −wager, an answer record with rule "nothing heard" and `amount` = wager, `clue_ended` unanswered, the picker keeps control.
- Picker disconnects in the window: the deadline runs on; back in time they can buzz; otherwise −wager.
- Host device pause during the window: on resume the clue is read again and a fresh 18 s window opens.
- Regular clues are unchanged: 9 s window, reopen after a miss.
- Phone and TV: the countdown bar is scaled to 18 s on a Daily Double. The picker sees `dim` → `lit` → `answering`. Others see `idle` and "Alice is answering a Daily Double." The buzz-in sound plays on the TV when the picker buzzes.

## Test plan

### game

Update `game/internal/play/wager_test.go`:

- `TestDailyDoubleWagerAndAnswer`: after `ReadingDone`, assert `buzzing_open`, `answering == ""` and the deadline `now + 2*BuzzWindow`. Bob's buzz → `ErrIgnored`. Alice buzzes → `answering`, then answers correctly as today.
- `TestDailyDoubleDefaultsAndMisses`: rework for the window. One case where Alice never buzzes: timeout → −5, `stepClueEnd`, control kept, and an answer record with an empty answer and the nothing-heard rule. One case where Alice disconnects during the window and the timeout still costs the wager. Keep a case where she buzzes and stays silent → −wager, no reopen.
- New `TestDailyDoubleOnlyPickerBuzzes`: Bob's buzz during the reading and during the window → `ErrIgnored`, no `BuzzResult`. Alice's buzz during the reading → `locked_out` with a 250 ms lockout.
- New or extended pause case: pausing during the DD window, then resuming, re-reads and reopens with the full doubled window.
- Check `override_test.go` `TestDailyDoubleOverrideKeepsControl`, `sound_test.go` and `TestDailyDoubleRecovery` / `TestDailyDoubleBlink` still pass. Fix any that walk through the old auto-answer step.

```bash
mise run test:game -- ./internal/play/...
```

### web

- `buzzerState.test.ts`: on a Daily Double, the picker is `dim` during the reading, `lit` in `buzzing_open` and `answering` after; a non-picker is `idle` in each.
- `PlayerControls.test.tsx`: replace "nobody can buzz on a Daily Double" with: the non-picker's press sends nothing and shows "Bob is answering a Daily Double." in both phases. The picker's press in `buzzing_open` sends `buzz`, and they see "BUZZ IN!".
- `HostGame.test.tsx`: a Daily Double moving `buzzing_open → answering` plays the buzz-in sound. The countdown uses 18 s for a 9 s `buzzWindowMs` (assert through the helper in a small `timing` test if the bar is hard to inspect).
- `PlayerColumn.test.tsx`: the picker's chip reads "BUZZ IN" during a Daily Double's `buzzing_open`.

```bash
mise run test:web -- src/game/buzzerState.test.ts src/game/PlayerControls.test.tsx src/game/HostGame.test.tsx src/game/PlayerColumn.test.tsx
```

### e2e

`critical-path.spec.ts` changes as in subtask 3. It needs the local stack and the host credentials (see `testing-strategy.md`). Run it if the stack is up; CI runs it otherwise.

```bash
mise run test:e2e
```

### Agent QA

A player-visible change: run agent QA on the local stack per `docs/system-docs/quality/agent-qa.md`. Play to a Daily Double and check the picker's lit buzzer and the 18 s bar, a non-picker's idle buzzer, the buzz-in sound, and a no-buzz timeout (−wager). Attach the evidence to the PR.

## Database migration plan

None. Answers are recorded through the existing `RecordAnswer` path.

## Logging requirements

No new log events. The existing buzz and answer logs cover it. Logging stays as it is: no answer text above `debug`, no tokens, no emails.

## Docs to update

- Product docs: already merged (#400). Re-read them against the final behavior, and fix any mismatch in the same PR.
- `docs/system-docs/architecture/realtime-game-server.md` and `docs/system-docs/engineering/testing-strategy.md`, as in subtask 4.
- Code comments as listed above.

## Branch
`enhancement/GH-405-dd-buzz-in`, from and into `develop`
