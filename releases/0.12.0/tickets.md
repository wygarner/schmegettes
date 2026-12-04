# 0.12.0 tickets

Each line is the implementation PR.

## Enhancement

- GH-405 dd-buzz-in (#409): after a Daily Double is read, the picker buzzes in like on any clue, with twice the game's buzz window (18 s); no buzz costs the wager

## Bug Fix

- GH-399 answer-stops-listening (#402): on iPhone Safari, listening ends about 1.5 s after the player stops talking, instead of running until the server's deadline

## Other changes

- Release sign-off pushes no longer start a production deploy (#397)
- Dependency bumps: the patch group (#406), anthropic 2.14.0 in worker (#387), Playwright 1.65.1 (#389), Vite 8.4.0 (#390)

## Not in this release

- Task specs only: GH-411 narrator-reports (#410), GH-413 narrator-fixes (#412, #415)
- Product docs and briefs only: narrator-reports (#403, #407), narrator-fixes (#408), pronunciations-in-database (#414)
