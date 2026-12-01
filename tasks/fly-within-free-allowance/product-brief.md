---
task-type: improvement
task-title: "Fly costs nothing: hosting fits the free allowance"
---
**Task Type:** Improvement. Free tiers only (decided 2026-12-01). Fly has charged for hosting.

**Problem:** The repo's configuration can cost more than Fly's free allowance. `game` is 512 MB and `api` 256 MB, both always on, in staging and production. At list prices (2026-12-01, `iad`, 30 days) that is $3.69 + $2.19 in each environment, $11.76 in all, plus data sent. Fly's current Free plan, for personal organizations, covers $5 of usage and up to 3 machines; some older accounts have three 256 MB machines instead.

Two things can add to it:
- `scripts/deploy.mjs` passes `--ha=false` for `game` only. Without it, Fly may have made a second `api` machine in each environment ($2.19 each).
- Uptime checks call staging's `/healthz` every 60 s, so staging would not stay stopped even if allowed to stop.

**Outcomes:** the next full month's Fly charge is $0. Production stays always on, and players see no change.

**First, before changing anything:** a human reads the invoice's line items, the plan and its allowances, and `flyctl machine list` for all four apps. If the charge has another cause, this brief is revised.

**Change (expected; confirmed by that reading):**
1. One `api` machine in each environment. Extra ones are removed by a human, and deploys don't bring them back.
2. Production `game` goes to 256 MB, if memory allows (below).
3. Staging stops when idle and starts on a request. Its uptime checks and "no data" alerts stop, so nothing wakes or pages for it; production's are unchanged.

| Situation | Behavior |
|---|---|
| A request or socket reaches stopped staging | It starts; the first request is slower. The E2E suite and deploy verification wait for it, within a set limit |
| Staging has a game with sockets open | It doesn't stop |
| A staging room with no sockets when it stops | Resumes from Postgres, as after a restart. Its abandonment timer doesn't run while stopped |
| Staging `game` starts | One machine only, never two |
| Production `game` nears its memory limit | Seen before it crashes: an alert, or a documented check if Fly's figures aren't in Grafana |
| Resizing production | It restarts and players reconnect. Done with no games in progress |
| Still over the allowance afterward | Staging runs only when needed (started and stopped by hand), before anything in production is reduced further |

**Options considered:**

| Option | For | Against |
|---|---|---|
| **Smaller production `game`, staging stops when idle (recommended)** | Production list price $4.38; both environments kept | Little room left in $5 for staging hours and data; stopped machines may still count toward 3 |
| Staging deleted between releases | Fewest machines | Each merge's staging deploy, E2E and migration rehearsal need it back |
| Production stops when idle | Cheapest | First player waits; rooms' timers stop. Not acceptable |

**Memory:** a local test used 107 MB of Go memory for 200 six-player games, without tracing or Postgres. 256 MB is accepted once 50 games on staging at 256 MB stay under 180 MB in use.

**Success Criteria:**
- The machine list for each app, its size and its stop rule are in `deployment.md`, with the expected monthly cost.
- `fly.toml` is shared by both environments, so each one's settings survive a second deploy.
- Staging is seen to stop when idle and to start again; E2E passes from a stopped start.
- Production: health passes, one `game` machine, a game plays through.
- Usage at the list price projects to within the allowance after a week; a human confirms the next full month's invoice is $0.

**Out of scope:** moving off Fly; Supabase, Vercel and Grafana.
