---
task-type: bug-fix
task-title: "A Daily Double listens for a new answer, not a player's last one"
---
# Task spec: Daily Double stale answer

Product brief: [product-brief.md](product-brief.md).

## Cause

`web/src/game/useAnswerCapture.ts` keeps an answer the recognizer finished before this player was confirmed (`onFinal` while `confirmedRef` is false) in `finalRef`. When `answering` arrives for this player, the effect submits `finalRef`. Nothing clears `finalRef` after that submit.

A buzz calls `begin()`, then `start()`, which sets `finalRef` to null, so ordinary buzzes never see the old value. A Daily Double has no buzz: the effect runs with `finalRef` still holding the last answer, and submits it for the Daily Double's clue.

`reset()` also clears it, but it only runs when a recording or confirmation is in progress, and after a submit there is neither.

## Subtasks

### 1. `web/src/game/useAnswerCapture.ts`: forget an answer once it's sent

In `submit()`, set `finalRef.current = null`. That covers both paths (the effect's held answer and `onFinal` after confirmation). The effect reads `finalRef` before calling `submit`, so pass the values first, as it does today.

### 2. A unit test for the sequence

Add `web/src/game/useAnswerCapture.test.ts`, which uses `renderHook` with a fake recognizer through `setRecognizerFactory`. The sequence:
1. `buzzing_open`: `begin("c1")`; the recognizer finishes with "my answer".
2. `answering` for this player on c1: "my answer" is submitted for c1.
3. `board`.
4. `answering` for this player on the Daily Double "dd", with no buzz: no `submit_answer` is sent, a recognizer starts, and its start sends `answer_status` listening for "dd".

The test fails without subtask 1.

## Key files

`web/src/game/useAnswerCapture.ts`, `web/src/game/useAnswerCapture.test.ts` (new).

## Contracts preserved

All of them. No message changes.

## Success criteria

- The unit test above passes, and fails on the current code.
- The existing PlayerControls tests pass.
- The E2E critical path passes on develop after merge (dispatched by hand).

## Test plan

`mise run test:web -- src/game/useAnswerCapture.test.ts src/game/PlayerControls.test.tsx`. After merge, dispatch `e2e.yml` on develop.

## Database migration plan

None.

## Logging requirements

None.

## Docs to update

None. The rule is unchanged.

## Branch
`bug-fix/GH-358-dd-stale-answer`, from and into `develop`
