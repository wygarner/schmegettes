---
task-type: enhancement
task-title: "Copy tidy: who's hosting, Ask / Lowest, Home, and the game page header"
---
# Task spec: copy tidy

Product brief: [product-brief.md](product-brief.md). Rules: `docs/product-docs/features/lobby/` (Host a game, the phone lobby, game options), `features/gameplay/` (Lowest), `features/game-history/interaction-design.md` (the game page).

## Subtasks

All in `web/`. No contract, server or database change.

1. **`pages/Home.tsx`:**
   - The **Host a game** row's `sub` becomes "Start a game for your friends to join".
   - The name `MenuSheet` loses its `description` ("Shown on the TV as 'Hosted by …'."). If `MenuSheet` needs a description, make it optional.
2. **`pages/JoinRoom.tsx` (`PlayerView`):** the lobby line becomes "Look for your name on the TV." The rematch line is unchanged ("Same room, fresh board. Waiting for {host} to start.").
3. **`game/GameOptionsSheet.tsx`:** the segmented control's second label "Lowest left" becomes "Lowest", and the `Text` under it ("When a player says just the category") goes. The values (`ask`, `lowest`) and `quickPicks` are unchanged.
4. **`pages/GameScoreboard.tsx`:** wrap the page in `MenuScreen` (`ui/menu.tsx`), as `MyGames.tsx` does, with `back={{ label: "My games", to: "/games" }}` and the game's date as the title. Use the same day format as the My games list (`listWhen` / `listMonth` in `lib/placement.ts`, whichever gives "Sat, Nov 28"). Under it, keep the start time and length line (`detailWhen`). Remove the "‹ My games" link and the "Hosted by {name}" title, as well as the hand-made header row. Loading, missing and error states render inside the same `MenuScreen`, with the title "Game" until loaded.

## Key files

`web/src/pages/Home.tsx`, `web/src/pages/JoinRoom.tsx`, `web/src/game/GameOptionsSheet.tsx`, `web/src/pages/GameScoreboard.tsx`, possibly `web/src/ui/menu.tsx` (optional description), and their tests.

## Contracts preserved

All of them.

## Success criteria

- None of the removed strings appear: "Shown on the TV as", "Hosted by" on the phone lobby and the game page, "When a player says just the category", "Lowest left", "On the device you'll put on the TV".
- The new strings appear where stated.
- The game page has the `MenuScreen` header: back goes to My games, and the title is the date.
- The TV lobby's "Hosted by {name}" ✎ footer is unchanged (`HostLobby.test.tsx` still passes).

## Test plan

`mise run test:web -- src/pages/Home.test.tsx src/pages/JoinRoom.test.tsx src/game/GameOptionsSheet.test.tsx src/pages/HostLobby.test.tsx src/pages/GameScoreboard.test.tsx`. Update the assertions on the old text (`GameOptionsSheet.test.tsx`, `HostLobby.test.tsx` "Lowest left", `GameScoreboard.test.tsx` "Hosted by Carol"), and add assertions for the new text and the header's back link.

## Database migration plan

None.

## Logging requirements

None.

## Docs to update

Remove **Not yet implemented** (`copy-tidy`) from `docs/product-docs/features/lobby/interaction-design.md`.

## Branch
`enhancement/GH-351-copy-tidy`, from and into `develop`
