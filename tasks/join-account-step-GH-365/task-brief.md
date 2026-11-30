---
task-type: enhancement
task-title: "Create an account or sign in while joining a game"
---
# Task spec: account step while joining

Product brief: [product-brief.md](product-brief.md). Rules: `docs/product-docs/features/accounts/feature-brief.md` ("Signing in while joining") and `interaction-design.md` ("While joining a room (phone)").

## Approach

Web only. A new `account` stage in `JoinRoom`, between the microphone and the name, reusing `SignInSheet`. No api, game, database or `shared/` change:

- `GET /v1/rooms/by-code/{code}` already answers "is this player in the room?", for members and the host.
- `join_room` already returns a member's seat unchanged, and already matches a resumed game's seats by account.
- `GET /v1/me/current-room` already names a guest's other open room or game, and says when a player has a resume invite.

## Subtasks

### 1. `web/src/lib`: the facts the step needs

- `rooms.ts`: add `lookUpCurrentRoom(): Promise<{ ok: true; room: CurrentRoom | null } | { ok: false }>`. 200 with a body is the room, 204 is null, anything else (or a throw) is `ok: false`. `currentRoom()` becomes a wrapper returning the room or null; Home doesn't change. The step needs the difference: signing in deletes the guest and its memberships, so a failed lookup must skip the step, not show it.
- `account.ts`, `finishSignIn`: `needsName` is true only when `GET /v1/me` succeeded **and** its `accountName` is null. Today a failed `/v1/me` also gives a null name. While joining, that would overwrite an existing account's name with the room name. `currentAccount()` keeps its return shape. Effect elsewhere: after a failed `/v1/me`, the other sign-in screens no longer ask for a name.

### 2. `web/src/ui/SignInSheet.tsx`: a joining mode

- `onSignedIn` receives `(result: SignedIn, created: boolean)`. Existing callers ignore the arguments.
- New optional prop `joining` (default false). When true: no `AccountNameSheet`, even if `needsName`; no toast from the sheet (the sheet unmounts as the player moves on, so `JoinRoom` shows it); and closing (✕, backdrop, Escape, **Not now**) does nothing while a request is in flight. Otherwise a player could close the sheet, pick **Play as guest**, and change identity in the middle of a join.
- Without `joining`, the sheet behaves as it does now.

### 3. `web/src/pages/JoinRoom.tsx`: the account stage

**Deciding, during `checking`:** await `getUserId()` first (it creates the guest, and is what sets the signed-out notice). If `roomByCode` says the player isn't in the room, then get `currentAccount()` and, for a guest, `lookUpCurrentRoom()`. Offer the step only if all hold:
- no `?resume=1`
- `getUserId()` succeeded and the account is `{ kind: "guest" }` (null skips)
- the lookup is `ok`, and its room is null or a `resume_invite`. A `lobby` or `game`, this room included, skips: `roomByCode` may have failed for a guest who is a member here.

**Stages:** `mic` → `account` (if offered) → `name`. `MicGate`'s `onGranted` is an effect dependency and is called whenever it changes, so keep it stable (`useCallback`) once the stage is `mic`.

**The step:** phone look of the name step (`Container`, `PHONE_BG`, `HomeButton floating`): "ROOM {code}", the title, the text, the two account buttons and **Play as guest** as in the interaction design. If `signedOutNotice()` is true, use the signed-out copy and put **Sign in** first as the main button. Read it when the stage opens, not at mount. **Play as guest** doesn't touch the notice or the save prompt.

**After `onSignedIn`:**
1. Read `getUserId()` again (it may be a different user) and call `roomByCode(code)`. Found: stage `joined` with the new id. `ConnectedPlayer` already shows a seat or the host link. The microphone is already allowed, so not `rejoin`.
2. Not found: `lookUpCurrentRoom()`. A `resume_invite` for this code joins at once with `joinRoom`, as `?resume=1` does (share that code). A refusal shows its problem on the name step.
3. Otherwise the name step, with the name reset to `getPrefillName()`.

Show a loader during 1 and 2, so nothing can be tapped. An error in either falls through to the name step: `join_room` still returns an existing seat.

**Toast**, owned by `JoinRoom` and kept across the stage change: "Account created." when `created` and the merge didn't fail, else `signInMessage(result, false)`. It uses `Toast` as is.

**Name step:**
- **‹ Back** to the account step, only for a guest who was shown it. Clears `problem`.
- With `needsName`: "This will be your account name too." under the field. Tapping **Join** also calls `setAccountName(name)`, alongside `joinRoom` and without waiting for it. It's saved even if the join is refused, because a signed-in player isn't asked again. Once it succeeds, stop sending it; if it fails, the next tap of **Join** tries again. It never blocks or delays joining.

### 4. Tests and the E2E path

As in the test plan. `e2e/tests/critical-path.spec.ts`, `join()`: click **Play as guest** before filling the name. Without it the E2E run fails on every phone.

### 5. Docs

As in "Docs to update".

## Key files

| Subtask | Files |
|---|---|
| 1 | `web/src/lib/rooms.ts`, `web/src/lib/account.ts`, `web/src/lib/account.test.ts`, `web/src/lib/rooms.test.ts` (new) |
| 2 | `web/src/ui/SignInSheet.tsx`, `SignInSheet.test.tsx` |
| 3 | `web/src/pages/JoinRoom.tsx`, `JoinRoom.test.tsx` |
| 4 | `e2e/tests/critical-path.spec.ts` |

If `JoinRoom.tsx` gets crowded, the step's markup can go in `web/src/ui/AccountStep.tsx`.

## Contracts preserved

All of them: no change to `shared/`, REST, WebSocket messages or the database. `mise run gen` isn't needed.

## Success criteria

The brief's, plus:
- The step never appears when the guest's current-room lookup fails or finds a lobby or game.
- The sheet can't be closed mid-request while joining.
- A failed `/v1/me` after signing in never changes an account's name.
- `SignInSheet` on Home, My games, Stats and Account, including its name sheet and toasts, is unchanged, apart from the failed-`/v1/me` case.

## Test plan

Targeted only:

```bash
mise run test:web -- src/lib/account.test.ts src/lib/rooms.test.ts src/ui/SignInSheet.test.tsx src/pages/JoinRoom.test.tsx src/pages/Home.test.tsx
```

- **`rooms.test.ts`:** `lookUpCurrentRoom` for 200, 204, 500 and a throw; `currentRoom` still gives null for the last three.
- **`account.test.ts`:** `needsName` is false when `/v1/me` fails; true when it returns a null name (exists).
- **`SignInSheet.test.tsx`, joining:** `needsName` calls `onSignedIn` with the result and shows no name sheet or toast; Not now, Escape and the backdrop do nothing while busy, and work afterwards. Existing tests pass unchanged.
- **`JoinRoom.test.tsx`:** mock `currentAccount` and `setAccountName`, keeping the rest of `lib/account`, and add `lookUpCurrentRoom` to the `lib/rooms` mock. Default the mocks to a signed-in player, so the existing tests keep going straight to the name. Add:
  - guest: step after the microphone; **Play as guest** joins as before
  - skipped (one case each): signed in, unknown account, `?resume=1`, in another lobby, in another game, lookup failed, already a member
  - not skipped: the guest's only current room is a resume invite
  - signed in: into the seat with no name prompt and the new user id; host link; resume invite joins at once; a resume invite that is refused; otherwise the prefilled name
  - `needsName`: the note shows, Join sends the name, a failed save still joins, a refused join still saves it
  - signed-out copy, including when the notice is set during `checking`
  - **‹ Back** for a guest only; toast text for created, signed in, games added and merge failed
- **E2E:** after merge, dispatch `e2e.yml` on `develop` (the implementation agent doesn't run the suite locally).
- **Agent QA** (player-visible), on the local stack per `agent-qa.md`, evidence on the PR: guest path; create account then join; sign in from a second browser to an account already seated, in the lobby and mid-game; the host's account; a resume code.
- **By hand, human, before release:** on an iPhone in Safari, signing in and password autofill don't bring back the microphone question.

## Database migration plan

None.

## Logging requirements

None added. The api already logs merges by user id. Nothing new logs emails, passwords, tokens or merge tickets.

## Docs to update

In the implementation PR:
- `docs/product-docs/features/accounts/feature-brief.md`: remove the "Not yet implemented" marks; in "Signing in while joining", say the name is saved when **Join** is tapped, even if the join is refused, and that it's skipped when the current-room lookup fails.
- `docs/product-docs/features/accounts/interaction-design.md`: remove the marks; add that the sheet can't be closed while signing in.
- `docs/product-docs/features/lobby/feature-brief.md` and `interaction-design.md`: remove the marks; in the latter, number the account step as its own step.
- `docs/product-docs/features/navigation/interaction-design.md`: add the account step to the phone join steps that show the Home control.

## Decisions for approval

1. **The account name is saved when Join is tapped, even if the join is refused.** The docs say "the name it joins with". Otherwise a refused join leaves the account with no name and no later prompt.
2. **A reload on the name step loses the account-name prompt.** A new account reloaded there stays unnamed until the player sets a name on the Account page. Rare, so it's accepted.
3. **After one game, the step is skipped until that room closes.** A finished game's room goes back to open, so its guests still count as in a lobby if they join another host's room. Intended by the brief's skip rule: signing in would give up that seat. When the same host opens a new room, the old one closes and the step shows.

## Branch
`enhancement/GH-365-join-account-step`, from and into `develop`
