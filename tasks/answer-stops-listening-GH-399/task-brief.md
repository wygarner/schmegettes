---
task-type: bug-fix
task-title: "On iPhone, listening ends after the player stops talking"
---
# Task spec: answer stops listening

No product brief: the intended behaviour is already documented, and this restores it. [gameplay feature brief](../../docs/product-docs/features/gameplay/feature-brief.md): "Once the player has begun, up to 6 s to finish. It ends earlier when they've been quiet for 1.5 s." The same rule is in [interaction-design.md](../../docs/product-docs/features/gameplay/interaction-design.md) ("Answer" row).

Production bug (0.11.0, iPhone Safari): after a player buzzes and speaks, the microphone keeps listening. It stops only when the server's finish deadline (6 + 1.5 s after the first word) judges the last `answer_progress` text. The phone's final transcript and its alternatives are never sent, so lenient judging loses them. Shipped as hotfix 0.11.1 (see Branch).

## Cause

GH-339 switched recognition to `continuous = true` with restarts and removed the client's answer cap. Since then, the only thing that ends listening is the quiet timer in `useAnswerCapture`, and two defects defeat it:

1. **The quiet timer re-arms on every result, not on new words.** `onInterim` (`web/src/game/useAnswerCapture.ts`) clears and restarts the `ANSWER_QUIET_MS` timer on each call, even when the text is unchanged. In continuous mode, Safari (and Chrome) keep sending results with the same transcript, so 1.5 s of quiet never comes.
2. **`stop()` has no fallback.** `Recognizer.stop()` (`web/src/lib/speech.ts`) calls `rec.stop()` and relies on the browser's `onend` to call `finish()`. WebKit in continuous mode doesn't reliably fire `onend` after `stop()`, so `onFinal` never runs and nothing is submitted.

## Subtasks

### 1. `web/src/lib/speech.ts`: `stop()` always finishes

- `stop()` sets `stopping`, calls `rec.stop()`, and starts a timer of `STOP_FALLBACK_MS` (new export, **750 ms**). If `onend` hasn't finished the recognizer by then: call `rec.abort()` (in a `try`), then `finish()` with the transcript and alternatives heard so far.
- `finish()` clears that timer. The `done` flag already makes `onFinal` fire once, whichever comes first.
- `abort()` clears the timer too.
- 750 ms is below `ANSWER_GRACE_MS` (1.5 s), so after the 1.5 s of quiet the answer still reaches the server inside its finish-stage grace.
- Update the `Recognizer` doc comment: `stop()` ends it within `STOP_FALLBACK_MS` even when the browser doesn't say it stopped.

### 2. `web/src/game/useAnswerCapture.ts`: quiet means no new words

- Keep the last transcript seen in a ref, reset wherever `heard` is reset (`start`, `reset`).
- In `onInterim`, re-arm the quiet timer only when `text` differs from that ref. The first begun transcript arms it as now.
- No other behaviour changes: `answer_progress` throttling, `begun` reporting, `submit`, and buzz-time listening stay as they are.

## Key files

- `web/src/lib/speech.ts`
- `web/src/game/useAnswerCapture.ts`
- `web/src/lib/speech.test.ts`, `web/src/game/useAnswerCapture.test.ts`

## Contracts preserved

All of them. `submit_answer`, `answer_progress` and `answer_status` are sent as now; no `shared/`, server or database change.

## Success criteria

- After the first non-filler word, if the transcript doesn't change for 1.5 s, the phone stops listening and sends `submit_answer`, even when the browser keeps sending identical results.
- After `stop()`, `onFinal` fires within 750 ms whether or not the browser fires `onend`, and only once.
- New words within 1.5 s still extend the answer (the lenient "pause doesn't end it" behaviour from GH-339 stays).
- The diff is limited to the two source files and their tests.

## Test plan

```bash
mise run test:web -- src/lib/speech.test.ts src/game/useAnswerCapture.test.ts
bun run --cwd web typecheck
```

New tests (Vitest fake timers):

- **`speech.test.ts`, "the browser recognizer":**
  - `stop()` finishes after `STOP_FALLBACK_MS` when the browser never fires `onend` (a `FakeRecognition` whose `stop()` does nothing), with what was heard, and calls `abort()`.
  - When `onend` arrives after the fallback already finished, `onFinal` isn't called a second time.
  - The existing "a pause doesn't end it" test still passes (`onend` from `stop()` finishes at once).
- **`useAnswerCapture.test.ts`:**
  - Identical interim results every 300 ms after a begun word: listening stops (`stop()` called) 1.5 s after the last *change*, not after the last event.
  - Changing text within 1.5 s keeps listening.

**Agent QA:** not possible (needs iPhone Safari's recognizer). **Human check after staging deploy:** on an iPhone, buzz, say an answer and go quiet. Listening ends about 1.5 s later and the verdict follows at once, without waiting for the countdown to run out.

## Database migration plan

None.

## Logging requirements

None. No new log lines; transcripts are not logged.

## Docs to update

None. The product docs already describe this behaviour; `realtime-game-server.md` is unchanged.

## Hotfix

Normal task PR into `develop` first. Engineering then cuts `hotfix/0.11.1-answer-stops-listening` from `origin/production` and cherry-picks the squash commit. `speech.ts` and `useAnswerCapture.ts` are identical on `production` and `develop`, so it applies cleanly. Engineering also runs the targeted tests on the hotfix branch and opens the PR to `production` (merge commit) with `releases/0.11.1/` (`tickets.md`, `metadata.md`, `internal-release-notes.md`, `user-release-notes.md`: the fix is user-visible).

## Branch
`bug-fix/GH-399-answer-stops-listening`, from and into `develop`
