---
task-type: bug-fix
task-title: "The narrator says Schmegettes as sh-meg-gets"
---
**Task Type:** Bug Fix. QA (production, 2026-11-28): "Fix 'Schmegettes' pronunciation." Wyatt: it's pronounced **sh-meg-gets**.

**Product docs:** `docs/product-docs/features/gameplay/feature-brief.md` (The narrator's voice), updated in the qa-2026-11-28b docs change.

**Problem:** The narrator (Piper, on the host device) reads "Schmegettes" from its spelling, which comes out wrong. Lines that say it today include "The Final Schmegettes category is: …" (`finalAnnouncement`, `web/src/lib/speech.ts`), and any clue, category or correct response containing it.

**Change:** `spokenText()` (`web/src/lib/spokenText.ts`), which already rewrites text for the narrator, respells **Schmegettes** (any case, as a whole word, including "Schmegettes'") to a spelling Piper says as sh-meg-gets. Start with **"Shmeg-gets"**. Check it with all three voices (Kristin, Norman, John) by generating the line and listening. If it isn't right, try alternatives such as "Shmeggets" or "Shmeg gets", and record the one chosen with a note on why. The screen keeps showing "Schmegettes"; only what's spoken changes.

**Success Criteria:**
- `spokenText("The Final Schmegettes category is: OPERA.")` returns the respelled word. Unit tests cover case, possessive, and not touching other words.
- By ear, on the host device, each voice says sh-meg-gets in "Double Schmegettes" and "The Final Schmegettes category is…". This needs a human, so it goes on the human checklist and is recorded on the PR.

**Out of scope:** other pronunciations, and voice changes.
