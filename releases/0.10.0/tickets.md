# 0.10.0 tickets

Each line is the implementation PR.

## Enhancement

- GH-365 join-account-step (#366): create an account, sign in or play as a guest while joining a game; signing in returns a seat the player already had
- No ticket (#361): shorter host lobby and leaderboard copy; the player menu's "Hosted by" footer and its ✎ are gone; two entries removed from `.claude/settings.json`

## Bug Fix

- GH-370 lobby-options-saved (#373): Start waits for the game options to be saved, and the lobby says when they couldn't be
- GH-371 e2e-exact-names (#372): the E2E suite finds board controls by exact name (test only)

## Not in this release

- GH-322 autonomous-release: spec only
