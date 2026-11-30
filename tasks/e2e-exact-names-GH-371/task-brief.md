---
task-type: bug-fix
task-title: "The E2E suite finds buttons by exact name, whatever the board's categories are"
---
# Task spec: exact names in the E2E suite

Product brief: [product-brief.md](product-brief.md).

## Cause

Playwright's `name: "Pick"` matches any accessible name containing "pick", ignoring case. Board cells are buttons named "{category} for {value}" (`web/src/game/Board.tsx`), and the phone with control shows the board beside the Pick and Buzz buttons.

## Subtasks

### 1. `e2e/tests/critical-path.spec.ts`

| Where | Today | Change |
|---|---|---|
| `pick`, confirming | `button "Pick"` | `exact: true` |
| `pick`, waiting for the clue | `button "Buzz"` | `exact: true` |
| `buzzAndAnswer` | `button "Buzz"` | `exact: true` |
| `pick`, tapping the clue | `button` named by the cell's label, exact | Tap the cell by its `data-clue-id`. Two categories with the same name, or spacing the accessible name collapses, can't change which cell is tapped |

For the last one, read `data-clue-id` with the label in the same `evaluateAll`, and sort by value as now.

### 2. The rest of the file

Reviewed for this spec; no change needed:
- Wager, Lock in and number buttons, the override buttons and sheet, and the options sheet are scoped to their own region or dialog, or carry a player's name no category has.
- Sign-in, Host a game, Join, Play as guest and Start are tapped with no board on screen.
- `boardBack`'s `/Final Schmegettes/i`: no category has that name.
- `[aria-label$=', done']`: a cell's label always ends with its value, or ", done", whatever the category.

## Key files

`e2e/tests/critical-path.spec.ts` only.

## Contracts preserved

All of them. Test code only.

## Success criteria

- The brief's.
- The diff touches only the locators in the table: no new waits, retries, timeouts or skipped steps.

## Test plan

```bash
bun run --cwd e2e typecheck
bunx biome check e2e
```

- **Proof of the fix, not committed:** a throwaway Playwright script with `page.setContent`: cells named "DRAFT PICKS for 200" and "BUZZWORDS for 200", two cells with the same label, a "Pick" button and a "Buzz" button. Each old locator matches more than one; each new one matches exactly one. Put the output on the PR.
- **After merge:** dispatch `e2e.yml` on `develop`. It may still fail on `lobby-options-saved` until that merges; getting past picking is this task's bar.
- **Agent QA:** not required (no visible effect).

## Database migration plan

None.

## Logging requirements

None.

## Docs to update

None. `testing-strategy.md` doesn't describe locators.

## Branch
`bug-fix/GH-371-e2e-exact-names`, from and into `develop`
