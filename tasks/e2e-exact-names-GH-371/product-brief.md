---
task-type: bug-fix
task-title: "The E2E suite finds buttons by exact name, whatever the board's categories are"
---
**Task Type:** Bug Fix (test only; players see no change). Found on staging, 2026-11-30 ([run 46451210805](https://github.com/wygarner/schmegettes/actions/runs/46451210805)).

**Problem:** The critical path taps **Pick** with `getByRole("button", { name: "Pick" })`, which matches any button whose name *contains* "pick". Board cells are buttons named after their category, and boards are random: "DRAFT PICKS for 200" matched too, and the run failed. `"Buzz"` has the same flaw (a category like "BUZZWORDS") and is used on the same screens.

A suite that fails on the luck of the board costs a rerun, and teaches people to ignore red.

**Outcome:** No category name can change what the suite taps or reads.

**Change:** In `e2e/tests/critical-path.spec.ts`, every locator by name that can be on screen with a board matches exactly, or is scoped to its own region or sheet:
- **Pick** (`pick`) and **Buzz** (`pick`, `buzzAndAnswer`): exact.
- Check the rest of the file for names or text a category could match (for example **Wager**, **Override …**, and the Final Schmegettes text in `boardBack`); fix any that could.

**Success Criteria:**
- With a board whose categories include "DRAFT PICKS" and "BUZZWORDS", each affected locator finds only its own control.
- The suite's steps and checks are otherwise the same, with no new retries or longer waits.
- After merge, one E2E run on `develop` gets past picking. A failure from saving options (`lobby-options-saved`) is that task's, not this one's.

**Out of scope:** the options race (`lobby-options-saved`); retries; a fixed board for the suite; the microphone failures of 2026-11-28 (GH-358); covering the account step's sign-in paths.
