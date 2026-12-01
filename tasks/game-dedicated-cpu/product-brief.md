---
task-type: improvement
task-title: "The production game server has a dedicated CPU"
---
**Task Type:** Improvement

**Start when:** `staging-load-test` shows the shared CPU is the first limit, or production is expected to pass about 50 games at once. Not before: it costs more each month and gives today's players nothing.

**Problem:** `game` runs on `shared-cpu-1x`, guaranteed 6.25% of a CPU. Past that it spends a burst allowance, then is throttled: every room's timers and buzzes slow down together. The estimate is 115 to 180 sustained games; it is unmeasured on Fly.

**Outcomes:** CPU stops being the first limit. Production only; staging keeps the small machine.

**Player flow:** changing the machine restarts it, like a deploy: players reconnect and games resume paused, then continue when the TV is back. Do it when no games are in progress.

**Edge cases:**
- Still exactly one machine, never two, even during the change.
- Memory is stated explicitly, since a new machine size has its own minimum.
- `game/fly.toml` is shared by staging and production, so the size has to be set per environment, and every later deploy must keep it.
- Going back is the same change in reverse, and is written down.

**Success Criteria:**
- The monthly price is checked and approved by a human before the change.
- After it, production reports one dedicated-CPU machine, `/healthz` passes, and a game plays through.
- A second deploy doesn't put the old size back. Staging is unchanged.
- `deployment.md` states each environment's size.

**Out of scope:** more than one machine (`room-ownership`); the `api` machine.
