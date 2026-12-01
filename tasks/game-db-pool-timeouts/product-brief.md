---
task-type: improvement
task-title: "A slow database doesn't freeze live games"
---
**Task Type:** Improvement. From the capacity review of 2026-12-01 (code read and a local test; not seen in production).

**Problem:** `game` opens its database pool with pgx's default: 4 connections on our one-CPU machine, unless `DATABASE_URL` sets `pool_max_conns` (not checked). Every room shares them. A room handles one event at a time and makes its database calls inside that loop, with no time limit (`flush`, `tick`, `reload` and `start` in `game/internal/room/`). When the pool is busy, for example when several hosts press Start together or everyone reconnects after a deploy, a room waits, and its buzzes wait behind it. `realtime-game-server.md` says "the in-memory game never waits on the database"; the code doesn't do that.

**Outcomes:**
- A burst of Starts or reconnects in some rooms doesn't hold up buzzing in others.
- No database call can hold a room forever.
- No judged answer is lost because the database was slow.

**Player flow:**

| Situation | Behavior |
|---|---|
| A record (clue, answer, wager) is slow or times out | Play goes on. It is retried later, in order |
| The database stays slow for minutes | Records wait in memory. A timeout alone never drops one. Today a record is dropped after 3 failures, so a timeout can't simply count as a failure |
| A timed-out write had in fact been saved | The retry changes nothing (the functions are safe to repeat) |
| Start times out | The lobby shows "Couldn't build a board. Try again." If the board had in fact been saved, the room goes into that game; it isn't stuck and no second game is made |
| A new socket's membership check times out | Refused as unavailable, as today; the page reconnects |
| The periodic room check times out | Skipped until the next one; the room stays open |
| SIGTERM with records waiting | They get a last try within the existing shutdown time |

**Options considered:**

| Option | For | Against |
|---|---|---|
| **Bigger pool, plus a time limit on every call (recommended)** | Small change; bounds every wait | A room can still wait up to the limit |
| Also write records outside the room's loop | A room never waits on a record | More code; ordering and shutdown need care. Take this if the limit can't be short enough to keep buzzing smooth |
| Bigger pool only | One line | One hung call still freezes its room |

**Assumptions:** the pool is set in code, for `game` only, at about 10; `api` keeps its default, so together they stay under Supabase's default pool of 15 (Nano to Small compute). Start gets a longer limit than a record.

**Success Criteria:**
- With every connection held by slow Starts, a buzz in another room is still resolved within an agreed bound (proposed: 1 s).
- With a store that hangs, then recovers, every answer is recorded once and in order.
- Each row of the table has a targeted test.
- `realtime-game-server.md` describes what the code does.

**Out of scope:** making Start faster (`faster-game-start`); Redis; a paid Supabase plan or any other paid service (free tiers only, decided 2026-12-01).
