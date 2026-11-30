---
task-type: bug-fix
task-title: "The game plays the options the host chose, even when Start is pressed right away"
---
# Task spec: options saved before Start

Product brief: [product-brief.md](product-brief.md).

## Cause

`useGameOptions` (`web/src/pages/HostLobby.tsx`) sends `PATCH /v1/rooms/{id}` without waiting, and Start sends `start_game` over the socket at once. They're separate connections, so Start can arrive first. `start_game` takes the room row `for update` and copies its options onto the game, holding the lock while it builds the board. `set_room_options` then waits for that lock, finds the room `in_game`, and is refused (409 `game-started`).

So the 1.6 s in the brief was the save waiting behind Start, not a slow save. Saves are normally quick, and holding Start should rarely be noticeable.

The same hook puts back `room.room` (the options at page load) on any failure, and lets several requests run at once, each answer overwriting the screen.

## Approach

Web only. Saves go one at a time, the newest choice last, and Start waits for them. Every PATCH already carries all four options, so the last one sent decides them all.

## Subtasks

### 1. `web/src/lib/rooms.ts`: a save that always ends

`updateRoomOptions` gets a 10 s limit (`AbortSignal.timeout`, passed as `signal`). Reaching it counts as a failure (null), as any other. Otherwise a hung request would hold up newer choices. An older jsdom or browser without `AbortSignal.timeout` must not throw: use an `AbortController` and `setTimeout` if needed.

### 2. `web/src/lib/useGameOptions.ts` (new; moved out of `HostLobby.tsx`)

Returns `{ options, change, saving, problem }`; `problem` is `null | "reverted" | "unknown"`.

- `change(next)`: show it, `saveOptions(next)`, clear `problem`. Nothing in flight: send it. Otherwise it's the queued choice, replacing any other.
- `saving` is true while anything is in flight or queued, the re-read below included, with no gap between one request and the next.
- **Answer OK:** a queued choice is sent next, and the screen isn't touched. With none, show what came back and clear `problem`.
- **Answer failed, with a queued choice:** send the queued one; it carries everything.
- **Answer failed, nothing queued:** read the room (`roomByCode`).
  - Read, and its options equal the choice: it was saved and only the answer was lost. No problem.
  - Read, and they differ: show the room's, `problem = "reverted"`.
  - Not read: show the last options known to be the room's (the last OK answer or read; at first, page load), `problem = "unknown"`.
  - A choice made during the read wins: send it, and ignore the read.
- Remembered options are sent once on opening, under today's conditions. They stay remembered if they fail.
- After unmount: no state updates and no further sends.

`saving` must be true in the same render that shows a choice, so a Start press right after a change sees it. Keep the queue in refs; don't depend on an effect to begin a save.

### 3. `web/src/pages/HostLobby.tsx`: hold Start

`HostLobbyView` gets `saving` (default false) and `optionsProblem` (default null).

- **Press Start, `saving` false, or the 5 s limit below already passed for the choice being saved:** as today.
- **Press Start, `saving` true:** hold. The button shows its spinner (`starting`), ⚙ is disabled, and a 5 s timer starts. `stopNarration()` runs at the press, as today.
  - `saving` ends with no problem: send `start_game`, once, if the lobby can still start: phase `lobby`, connection `open`, `canStart`. Otherwise release.
  - `saving` ends with a problem: release. Nothing is sent.
  - 5 s pass: release, and show the "unconfirmed" message. The save goes on. If it works, the message clears; if it fails, its own message replaces it. A second press starts at once. A new choice is a new save, with its own 5 s.
  - Connection lost, phase left `lobby`, or unmounted: the hold ends and nothing is ever sent for it, reconnecting included.
- **Resume lobby** (`state.resume`): never hold, never show a message. A resumed game keeps its own options.
- Existing `starting` resets (phase, `state.error`) still apply; a `state.error` ends a hold.

**Message**, one line under the code, styled like the narrator notice, only in `lobby`:

| State | Text |
|---|---|
| `reverted` | Couldn't save the game options. Start plays the ones shown in ⚙. |
| `unknown`, or unconfirmed after 5 s | Couldn't save the game options. Starting may use earlier ones. |

Only one at a time. Cleared by a new choice, a save that works, or the game starting. Use `role="status"`.

Hooks go before the view's early returns.

### 4. Docs

As in "Docs to update".

## Key files

| Subtask | Files |
|---|---|
| 1 | `web/src/lib/rooms.ts`, `rooms.test.ts` |
| 2 | `web/src/lib/useGameOptions.ts`, `useGameOptions.test.ts` (both new) |
| 3 | `web/src/pages/HostLobby.tsx`, `HostLobby.test.tsx` |

## Contracts preserved

All of them: no change to `shared/`, REST, WebSocket messages, api, game or the database.

## Success criteria

The brief's, plus:
- Never two PATCHes in flight from one lobby.
- `start_game` is sent at most once per press, and never by a hold that ended.
- Every lobby test that doesn't involve a save passes unchanged.

## Test plan

```bash
mise run test:web -- src/lib/rooms.test.ts src/lib/useGameOptions.test.ts src/pages/HostLobby.test.tsx
```

- **`rooms.test.ts`:** `updateRoomOptions` gives null after 10 s with no answer (fake timers).
- **`useGameOptions.test.ts`** (`renderHook`; `updateRoomOptions` and `roomByCode` mocked with promises resolved by hand):
  - a change shows at once with `saving` true in that render; OK ends it
  - three quick changes: two requests, the second with the last choice; the first answer doesn't change the screen
  - failure, then: reverted, equal after all, unreadable (last known, not page load)
  - failure with a queued choice; a choice made during the re-read
  - remembered options are sent, and a failure keeps them remembered; not sent for a non-default room or one not open
  - unmounted mid-save: nothing more is sent
- **`HostLobby.test.tsx`:** held, then sent once on success; released with each message; 5 s then a second press; a late success clears the message; pressing twice sends once; ⚙ disabled while held; connection lost while held then back sends nothing; last contestant leaves while held; resume lobby isn't held; nothing to save sends at once.
- **E2E:** unchanged; don't add waits. After both E2E tasks merge, dispatch `e2e.yml` on `develop`.
- **Agent QA** (player-visible), local stack per `agent-qa.md`, evidence on the PR: delay the PATCH in the browser, change Double, press Start at once: one board. Block the PATCH: the message, and the second press. The message at 667 × 320, on one line.

## Database migration plan

None.

## Logging requirements

None. No new logs, and no failure path on a server changes.

## Docs to update

In the implementation PR:
- `docs/product-docs/features/lobby/feature-brief.md`: "Game options" (the game plays the options shown at Start; saves go in order; failure); the **Start** bullet (waits for a save, 5 s).
- `docs/product-docs/features/lobby/interaction-design.md`: "Game options" (messages, reverting), "Start" (held press), and the brief's edge cases.

## Decisions for approval

1. **No answer after 5 s shows "Starting may use earlier ones."** The brief says to show what the room has, and promises Start plays it. While the request may still arrive, that promise can't be kept, so this uses the brief's more careful message.
2. **A request given up at 10 s can still reach the server late,** after a newer one. Nothing in the web app can call it back; ruling it out needs versioned saves in the api. Accepted as very unlikely.
3. **Not fixed here:** ⚙ shows in a resume lobby, though the docs say it doesn't. Changing options there has no effect. It needs its own bug fix if it matters.

## Branch
`bug-fix/GH-370-lobby-options-saved`, from and into `develop`
