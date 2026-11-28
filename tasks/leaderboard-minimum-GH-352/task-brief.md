---
task-type: enhancement
task-title: "No minimum to be on the leaderboard"
---
# Task spec: leaderboard minimum

Product brief: [product-brief.md](product-brief.md). Rules: `docs/product-docs/features/stats-and-leaderboard/`.

## Subtasks

### 1. `supabase/`: rank everyone with a counted game

Migration `supabase migration new leaderboard_no_minimum`, with `create or replace` for three functions from `20261121011645_stats_and_leaderboard.sql`. Keep their signatures, `security definer`, `search_path` and grants exactly as they are (re-issue the `revoke` and `grant` lines after each).

- `private.ranked_players()`: drop `having count(c.game_id) >= 10`. The join with `counted_games` already limits it to players with at least one counted game. Ranking is unchanged.
- `private.my_stats()`: the `needs-games` state can now only mean "no counted games yet", so its `gamesToGo` is `1` in both places (it was `greatest(10 - counted, 1)` and `10`).
- `private.leaderboard()`: a caller who reaches it always has a counted game (it raises `no counted games` otherwise), so they are ranked or hidden. Remove the `gamesToGo` branch (`10 - counted`), so the field is never sent.

No contract change: `NeedsGamesState.gamesToGo` (1–10) and the leaderboard's optional `gamesToGo` still validate.

### 2. `web/`: remove the 10-game copy

- `pages/Stats.tsx`: remove "Play {n} more games to get on the leaderboard." (three places) and "More players appear after 10 games." / "Win rate across finished games. 10 games to qualify." The last becomes "Win rate across finished games." The empty leaderboard ("Nobody's played 10 games yet. Keep playing.") becomes "Nobody's on the leaderboard yet. Finish a game to get on it."
- On the **You** tab, the leaderboard line for `needs-games`, which an account with no counted games can't normally reach, says nothing. The "Play a game to see your stats." empty state already covers it.
- `pages/Account.tsx`: the toast "You'll appear after 10 games." becomes "You'll appear after your first game."

## Key files

`supabase/migrations/<ts>_leaderboard_no_minimum.sql`, `supabase/tests/stats_and_leaderboard.test.sql`, `web/src/pages/Stats.tsx`, `web/src/pages/Account.tsx`, and their tests.

## Contracts preserved

All of them (see above).

## Success criteria

- A signed-in, named, visible player with 1 counted game is ranked. Hidden players and QA accounts are not.
- The ranking order and shared ranks are unchanged for players who already qualified.
- No "10 games" or "more games" text remains in `web/src`.

## Test plan

- `mise run db:test`: in `stats_and_leaderboard.test.sql`, update the tests that relied on the 10-game cut, and add: a player with 1 counted game is ranked; `my_stats` with no counted games returns `needs-games` with `gamesToGo` 1; `leaderboard()` never returns `gamesToGo`.
- `mise run test:web -- src/pages/Stats.test.tsx src/pages/Account.test.tsx`: update the old-copy assertions and add the new empty-state text.

## Database migration plan

- File: `supabase migration new leaderboard_no_minimum`.
- `create or replace function` for `private.ranked_players`, `private.my_stats` and `private.leaderboard`, with identical signatures, re-issued `revoke` and `grant`, and no table, RLS or grant changes.
- Compatible with the code already running: the API reads the same JSON shapes.

## Logging requirements

None.

## Docs to update

Remove **Not yet implemented** (`leaderboard-minimum`) from `docs/product-docs/features/stats-and-leaderboard/feature-brief.md`.

## Branch
`enhancement/GH-352-leaderboard-minimum`, from and into `develop`
