---
task-type: improvement
task-title: "We know how many games staging can run at once"
---
**Task Type:** Improvement

**Problem:** Capacity has only been estimated. The real room and socket code, on one developer CPU core with a pretend database, ran 500 six-player games at 8.6% of the core. From that, production is estimated at about 100 games sustained, limited by the shared CPU's 6.25% guarantee. Tracing, real Postgres, the network and Fly's CPU were not included.

**Outcomes:** a repeatable test, started by a person, that gives the number of games staging runs well and names what gives out first. The number is how many games we can run for free.

**Scenarios:**

| Scenario | What it shows |
|---|---|
| Steady play: 10, 25, 50, then 100 games of 6 phones and a TV, at a realistic pace | The sustained limit |
| 50 games for at least 30 minutes | Whether the CPU's burst allowance runs out (a short test would miss it) |
| 20 Starts within 5 s, with games in progress | Whether Start holds up other rooms |
| A `game` restart with 50 games in progress | How long reconnecting takes |

**A level passes when** buzz to result is under 250 ms at p95, measured from the load client; no buzz or recorded answer is lost; no client is dropped as too slow; no timer fires over 1 s late; and the CPU isn't throttled.

**Rules:**
- Staging only: it refuses any other target. Run by hand, never by CI or a schedule.
- It stops itself if errors pass a set rate, and has a time limit.
- Staging's anonymous sign-in limit is 30 an hour per IP, so test players need another way in. Production limits never change. Any staging change is written down and put back.
- Test players, rooms and games can be told apart, and are removed afterward, after a failed run too.
- Say beforehand that staging alerts may fire, and check what is left of the Supabase, Fly and Grafana free allowances first.
- **It costs nothing.** The run uses existing machines, adds no service or plan, and has a stated budget (time and data sent) that fits inside what is left of the free allowances. It stops at the budget. If what is left can't be read, or isn't enough, it doesn't run.
- No tokens in the repo, the output or logs.

**Success Criteria:**
- One documented command runs a scenario and prints the results.
- A dated results record, with machine size and commit, states the safe number and the first limit.
- Staging is clean afterward, and the run added nothing to any bill.

**Out of scope:** fixing what it finds; paying for more capacity (free tiers only, decided 2026-12-01); testing production; browser rendering, narration and speech.
