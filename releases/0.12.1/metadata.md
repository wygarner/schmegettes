---
version: 0.12.1
released: false
release-date:
---

# 0.12.1

A spoken pick stops listening on its own: 3 seconds after the player stops talking, or 3 seconds after the press if they say nothing. When a spoken pick misses, the TV says "Come again?".

- Cut from `develop` at `1d63aca` (#420) on 2026-12-03, with `origin/production` merged in.
- Version: one bug fix and no migration, so a patch. It adds one live server message (`pick_missed`), a new message type that older clients ignore.
