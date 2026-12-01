---
task-type: improvement
task-title: "Rooms can run on more than one game server"
---
**Task Type:** Improvement

**Start when:** one of these is true: a deploy or crash interrupting every game is no longer acceptable; or measured load comes near what one dedicated machine can run. Not before: it adds a paid service and a new way to fail.

**Problem:** All rooms live in one `game` process. A crash or deploy disconnects every game, and a second machine can't be added, because the two would each run their own copy of a room. The design is in `docs/system-docs/architecture/realtime-game-server.md` (Room ownership); none of it is built.

**Outcomes:** exactly one server runs each room; a player may be connected to any server; a deploy hands rooms over.

**Player flow:**

| Situation | Behavior |
|---|---|
| Two players of a room are on different servers | Same messages, same order, same `seq` |
| Two buzzes arrive at different servers | The first the room's owner receives wins, as today |
| A deploy | Rooms move within about a second and phones reconnect by themselves |
| The owner crashes | Another server takes over once the lease ends (10 s). The game continues from its last saved step |
| An owner is cut off from Redis | It stops acting for the room before its lease can be taken; two owners never both accept a buzz or write a score |
| An old owner wakes up late | What it sends or writes is refused |
| Redis is down | Decided in the spec: pausing every game is the safe default |
| TV and phone-only messages | Clue text, responses and Final wagers stay private: they go only to the sockets allowed today |

**Options considered:**

| Option | For | Against |
|---|---|---|
| **Redis leases and fan-out (recommended, as designed)** | Handover in about a second; already documented | A new service to run and pay for |
| Send each room's sockets to one machine | Little or no fan-out | Who owns a room still has to be settled, and routing it on Fly needs proving |
| Leases in Postgres | No new service | More load on the database; slower handover |

**Success Criteria:**
- With two servers, a full game plays with its players split between them.
- Killing the owner in each phase loses no recorded answer and never runs two owners.
- A cut-off owner is refused (tested).
- A rolling deploy with two servers leaves every game playable.
- `fly.toml`, `deployment.md` and `realtime-game-server.md` drop the one-machine rule only once these pass.

**Out of scope:** several regions; scaling up and down by itself.
