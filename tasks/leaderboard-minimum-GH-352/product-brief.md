---
task-type: enhancement
task-title: "No minimum to be on the leaderboard"
---
**Task Type:** Enhancement to stats and leaderboard. QA (production, 2026-11-28): "Remove 10 game leaderboard requirement." Wyatt: no minimum.

**Product docs:** `docs/product-docs/features/stats-and-leaderboard/feature-brief.md` and `interaction-design.md`, updated in the qa-2026-11-28b docs change.

**Problem:** Players need 10 counted games to appear. In a small group that takes weeks, so the leaderboard stays empty, and Stats says "Play 7 more games to get on the leaderboard."

**Change:**
- **Database:** `private.ranked_players()` (`supabase/migrations/20261121011645_stats_and_leaderboard.sql`) drops `having count(c.game_id) >= 10`. Anyone signed in, with an account name, with at least one counted game, and not hidden, is ranked. A migration replaces the function (`create or replace`), keeping the same signature and grants.
- **Ranking is unchanged:** win rate, then more wins, then more games, sharing a rank when still tied. A player with one win leads at 100%. That's accepted.
- **The "games to go" count:** whatever the stats contract carries for it (for example `gamesToGo`) is 0 once a player has a counted game. If the field is only used for the "Play N more games" message, keep it in the contract (always 0) and stop showing the message, so the contract is unchanged.
- **Copy** (`web/src/pages/Stats.tsx`, `web/src/pages/Account.tsx`): remove "Play N more games to get on the leaderboard.", "More players appear after 10 games." and "10 games to qualify." The empty leaderboard says "Nobody's on the leaderboard yet. Finish a game to get on it." The Account toast becomes "You'll appear after your first game." (only for an account with no counted game).

**Success Criteria:**
- pgTAP (`supabase/tests/stats_and_leaderboard.test.sql`): a player with 1 counted game is ranked; a hidden player isn't; ties and shared ranks are as before. Update the tests that assumed the 10-game cut.
- Stats and Account show none of the old 10-game lines (`Stats.test.tsx`, `Account.test.tsx`).
- QA accounts still never appear.

**Out of scope:** a different ranking metric, and per-group leaderboards.
