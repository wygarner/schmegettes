# 0.12.2 tickets

Each line is the implementation PR.

## Bug Fix

- GH-425 host-loses-audio-after-leaving-app (#426): the host device counts sound as on only once it's verified to play (the context is running, its clock is moving, and the `<audio>` bridge isn't paused). Coming back restores every part of sound. A frozen clock makes the overlay tap create a new audio context.

## Not in this release

- Task spec only: GH-425 (#424)
- Product brief only: host-loses-audio-after-leaving-app (#423)
