---
task-type: enhancement
task-title: "Copy tidy: who's hosting, Ask / Lowest, Home, and the game page header"
---
**Task Type:** Enhancement (copy and one header). QA (production, 2026-11-28), second list.

**Product docs:** `docs/product-docs/features/lobby/feature-brief.md` and `interaction-design.md` (display names; Host a game; the phone lobby; game options), `features/gameplay/feature-brief.md` and `interaction-design.md` (Lowest), `features/game-history/interaction-design.md` (the game page). All updated in the qa-2026-11-28b docs change.

**Problem:** Several lines are wordy or say things players don't need. Phones tell players who's hosting, which they can see on the TV. The game options explain a setting under its own label. The game page in My games has its own header, unlike every other menu screen.

**Changes:**
1. **Home → Host a game → "What's your name?"**: remove the line under the title ("Shown on the TV as 'Hosted by …'."). `web/src/pages/Home.tsx`, the `MenuSheet` `description`.
2. **Phone lobby**: "Hosted by Wyatt. Look for your name on the TV." becomes "Look for your name on the TV." On a rematch it stays "Same room, fresh board. Waiting for {host} to start." `web/src/pages/JoinRoom.tsx`.
3. **Game options → Default spoken clue value**: remove "When a player says just the category" under the control. `web/src/game/GameOptionsSheet.tsx`.
4. **Same control**: "Lowest left" becomes **Lowest**. The value and the saved setting are unchanged (`quickPicks: true`).
5. **Home → Host a game subtitle**: "On the device you'll put on the TV" becomes **"Start a game for your friends to join"**.
6. **My games → a game**: replace the page's own header ("‹ My games" link, with "Hosted by {name}" as the title) with `MenuScreen` (`web/src/ui/menu.tsx`), as My games and Stats use. Back goes to My games, the title is the game's date (as in the My games list), and the start time and length go under it. "Hosted by" is no longer the title. `web/src/pages/GameScoreboard.tsx`.

**Unchanged:** the TV lobby's "Hosted by {name}" ✎ footer, where the host renames themself.

**Success Criteria:**
- Each string above is gone or changed as stated, and the tests asserting the old text are updated (`Home.test.tsx`, `JoinRoom`/`PlayerView` tests, `GameOptionsSheet.test.tsx`, `GameScoreboard.test.tsx`).
- The game page has the same header as My games: back to My games works, and the title is the date.
- No other screen changes.

**Out of scope:** the TV lobby footer, and any other copy.
