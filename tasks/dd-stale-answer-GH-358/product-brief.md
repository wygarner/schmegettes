---
task-type: bug-fix
task-title: "A Daily Double listens for a new answer, not a player's last one"
---
**Task Type:** Bug Fix. Found by the E2E critical path (runs 46158757551 and 46193033174, both failing at the Daily Double answer).

**Product docs:** `docs/product-docs/features/gameplay/feature-brief.md` (Daily Doubles). The rule doesn't change: the player with control wagers, hears the clue, then answers out loud.

**Problem:** Sometimes a player's spoken answer to a buzzed clue finishes before the server confirms they won the buzz. The phone holds that answer until the confirmation arrives, then sends it, but never forgets it. The next time that player gets a Daily Double, the phone sends the old answer at once instead of listening. The Daily Double is judged on words from an earlier clue, almost always wrong, and the player loses their wager without being asked.

In the failed E2E run, Phone A's screen showed "Say your answer" with "my answer" (its answer from an earlier clue) two seconds after the wager. It went from $600 to $595 with no chance to speak.

It's rare with real speech: the answer has to end before the buzz is confirmed, as with a very quick answer or a microphone that gives up early. The E2E test always answers that fast, so it hits it whenever the Daily Double goes to a phone that answered before. The bug predates 0.8.0.

**Change:** Once the phone has sent an answer, it forgets it. A Daily Double always starts listening fresh.

**Success Criteria:**
- After a buzzed answer that finished before the buzz was confirmed, that player's next Daily Double starts listening and sends no answer until they speak. Covered by a unit test of that exact sequence.
- The E2E critical path passes on develop.

**Out of scope:** the answer timing (GH-339) and the judge.
