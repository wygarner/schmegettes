# 0.13.0 tickets

Each line is the implementation PR.

## Enhancement

- Ad-hoc, no task issue: voice-pick-stop-on-match (#430). The board's spoken pick picks the clue as soon as what's heard names a category and an amount that match an open clue. Otherwise it stops after 1 s of quiet (`PICK_QUIET_MS` 3000 → 1000; includes `fix: shorten board voice pick delay`). A category alone, even with Lowest on, still waits for the quiet.

## Not in this release (docs and operations only)

- #429: clue-loading docs brought up to date; `load-clues.yml` reads `CLUE_DATASET_BASE_URL` from a GitHub Environment secret instead of a variable.
- #428: the release sign-off PR was dropped; `metadata.md` is set to released in the release PR itself.
