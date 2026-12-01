---
task-type: improvement
task-title: "Starting a game doesn't scan the whole clue catalog"
---
**Task Type:** Improvement. From the capacity review of 2026-12-01.

**Problem:** Start runs `build_board_round` for each round, and each run groups that round's clues to find its complete categories. The catalog has about 413,000 clues and changes only on an import. On a developer machine, a simplified version of the Single query took about 85 ms on 413,000 made-up rows, so a full Start is estimated at about 0.2 s there, and more on Supabase's free compute. It has not been timed on staging. Each Start holds one of the game server's database connections throughout.

**Outcomes:** Start reads a list of complete categories made ahead of time. Boards are chosen by exactly the same rules.

**Player flow:** no visible change, apart from a shorter wait at Start. Edge cases:

| Situation | Behavior |
|---|---|
| Clues are imported | The list is refreshed as part of the import. If that fails, the import reports failure |
| A Start during a refresh | Uses the old list or the new one, whole; never an empty or partial one |
| A fresh environment, or seeds and tests that insert clues directly | The list is filled, or kept current, so Start never says "catalog too small" when there are clues |
| Season filter | A category counts only if its clues in the chosen seasons make a complete set, as today |
| Difficulty ratings change | Used at the next Start; difficulty isn't copied into the list |

**Options considered:**

| Option | For | Against |
|---|---|---|
| **A table of complete categories, refreshed by the import (recommended)** | Plain reads; simple to test | Imports must refresh it |
| A materialized view | Less code | No RLS on a view; needs grants and a refresh by its owner |
| A better index only | No new data | Still groups every clue at each Start |

**Success Criteria:**
- First time Start on staging, before and after, with the full catalog. Target: at least 5 times faster; if the first measurement shows Start is already under 100 ms, stop and drop the task.
- For a fixed catalog, the categories eligible for each round, season filter and difficulty are the same before and after.
- Unseen-first, difficulty order and Daily Double placement keep their tests.
- The database stays inside the free plan's 500 MB; the list's size is measured.
- The table has RLS, explicit grants and a pgTAP test. The migration works with the code already running.

**Out of scope:** new selection rules; changing how clues are imported beyond the refresh; pool and timeouts (`game-db-pool-timeouts`).
