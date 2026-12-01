---
task-type: improvement
task-title: "Fly costs nothing: hosting fits the free allowance"
---
**Task Type:** Improvement. Free tiers only (decided 2026-12-01). Fly has charged for hosting.

**Problem:** The repo's configuration can cost more than Fly's free allowance. `game` is 512 MB and `api` 256 MB, both always on, in staging and production. At list prices (2026-12-01, `iad`, 30 days) that is $3.69 + $2.19 in each environment, $11.76 in all, plus data sent. Fly's current Free plan, for personal organizations, covers $5 of usage and up to 3 machines, counting remote builders. Our organization is on Pay As You Go, which has no allowance, and can't switch to Free while it has more than 3. Usage over $5 moves it back and bills the whole month. The brief's earlier version kept four machines, so it could not have qualified.

The first month's usage (read 2026-12-01) fits four machines running about half the month, with no spare `api` machines. Machines and their extra memory are nearly all of it; data sent is about a cent. A full month at this rate is over $5.

Uptime checks call staging's `/healthz` every 60 s, so staging would not stay stopped even if allowed to stop.

**Outcomes:** the next full month's Fly charge is $0. Production stays always on, and players see no change.

**First, before changing anything:** a human runs `flyctl apps list` and `flyctl machine list` for every app, and removes any old remote builder. (Deploys build with Depot and don't need one.)

**Change:**
1. Staging's `api` and `game` share one 256 MB machine: 4 machines become 3.
2. Staging stops when idle. It starts only for a deploy, an E2E run, or a command, never on a request: scanners and open tabs would use up the allowance. Its uptime checks and alert stop; production's are unchanged.
3. Production `game` goes to 256 MB, if memory allows (below).
4. A human switches the organization to Free.

| Situation | Behavior |
|---|---|
| A request reaches stopped staging | It fails; the staging site says it can't reach the server, until someone starts it |
| Staging has a game with sockets open | It doesn't stop |
| A staging room with no sockets when it stops | Resumes from Postgres, as after a restart. Its abandonment timer doesn't run while stopped |
| Staging `game` starts | One machine only, never two |
| `api` or `game` exits on staging | The machine restarts both |
| Production `game` nears its memory limit | Seen before it crashes: an alert, or a documented check if Fly's figures aren't in Grafana |
| Resizing production | It restarts and players reconnect. Done with no games in progress |
| Still over the allowance afterward | Staging runs only when needed (started and stopped by hand), before anything in production is reduced further |

**Options considered:**

| Option | For | Against |
|---|---|---|
| **Shared staging machine, smaller production `game` (chosen 2026-12-01)** | 3 machines; production list price $4.38 | Staging is a little less like production; about $0.62 of $5 left, roughly 200 hours a month of staging, less data |
| Four machines, staging stopped | Simplest | Over the limit: builders count, so stopped machines very likely do |
| Staging deleted between releases | Fewest machines | Each merge's staging deploy, E2E and migration rehearsal need it back |
| Production stops when idle | Cheapest | First player waits; rooms' timers stop. Not acceptable |

**Memory:** a local test used 107 MB of Go memory for 200 six-player games, without tracing or Postgres. 256 MB is accepted once 50 games for 30 minutes, run locally in a 256 MB container with Postgres and tracing on, stay under 180 MB.

**Success Criteria:**
- The machine list for each app, its size and its stop rule are in `deployment.md`, with the expected monthly cost.
- `fly.toml` is shared by both environments, so each one's settings survive a second deploy.
- The organization has 3 machines and is on Free.
- Staging is seen to stop when idle, and not to stop with a game's sockets open; E2E passes from a stopped start.
- Production: health passes, one `game` machine, a game plays through.
- Usage at the list price projects to within the allowance after a week; a human confirms the next full month's invoice is $0.

**Out of scope:** moving off Fly; Supabase, Vercel and Grafana.
