---
task-type: bug-fix
task-title: "The narrator says Schmegettes as sh-meg-gets"
---
# Task spec: narrator pronunciation

Product brief: [product-brief.md](product-brief.md). Rule: `docs/product-docs/features/gameplay/feature-brief.md` (The narrator's voice).

## Subtasks

### 1. `web/src/lib/spokenText.ts`: respell the name

Add a `brandName` step to `spokenText()`, first in the chain. It replaces `\bSchmegettes\b` (any case), including a possessive "Schmegettes'" or "Schmegettes's", with the respelling. The starting respelling is `Shmeg-gets`. Export it as a constant (`SCHMEGETTES_SPOKEN`) so it can be changed in one place.

The displayed text never goes through `spokenText`, so the screen keeps "Schmegettes".

### 2. Check by ear

Piper's phonemizer turns the respelling into sound, so the spelling may need tuning. In the dev app (`mise run dev`, host device), have each voice (Kristin, Norman, John) say "Double Schmegettes!" and "The Final Schmegettes category is: OPERA.". The target is sh-meg-gets: "shmeg" as one syllable, then "gets". If `Shmeg-gets` misses, try `Shmeggets`, then `Shmeg gets`. Record the choice and why in the PR. This needs a person; an agent can't judge it.

## Key files

`web/src/lib/spokenText.ts`, `web/src/lib/spokenText.test.ts`.

## Contracts preserved

All of them.

## Success criteria

- `spokenText("The Final Schmegettes category is: OPERA.")` contains the respelling and not "Schmegettes". Covered for mixed case and the possessive. A word that only contains the name (none exists today) isn't rewritten, thanks to `\b`.
- By ear, every voice says sh-meg-gets (human checklist, recorded on the PR).

## Test plan

`mise run test:web -- src/lib/spokenText.test.ts`.

## Database migration plan

None.

## Logging requirements

None.

## Docs to update

Remove **Not yet implemented** (`narrator-pronunciation`) from `docs/product-docs/features/gameplay/feature-brief.md`.

## Branch
`bug-fix/GH-353-narrator-pronunciation`, from and into `develop`
