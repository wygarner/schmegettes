---
task-type: bug-fix
task-title: "A spoken pick stops listening after 3 seconds of quiet, and the narrator says \"Come again?\" on a miss"
---
**Task Type:** Bug Fix. Since GH-339 (more lenient answering), the speech recognizer keeps listening through pauses until something calls `stop()`. Answers got a quiet timer that does this (`ANSWER_QUIET_MS`); spoken picks (`web/src/game/VoicePick.tsx`) never did. So after "Science for 400" the buzzer stays green on "Listening for your pick" and nothing is picked until the player presses it again or the browser gives up, which can take minutes or never happen.

**Problem:** The player in control says their pick and nothing happens. The room waits on a glowing buzzer with no feedback. The only way out is to press the buzzer again (which cancels the pick) or tap the board.

**Outcomes:**
- A spoken pick ends on its own **3 seconds after the player's last new words**, and the pick goes through at once if it matches.
- A press followed by **3 seconds of silence** ends listening too, as a miss ("Didn't hear anything.").
- When a spoken pick picks nothing, **the narrator says "Come again?"** on the TV, so the whole room knows to try again. The phone still shows why, as today.

**Player flow:**
1. The player in control presses the buzzer (or the host presses the space bar). The buzzer turns green: `listening`, "Listening for your pick".
2. They say "Volcanoes for 400". Words appear as they're heard.
3. **3 s after the last new words**, listening ends. A word that's heard again or corrected without adding anything doesn't restart the 3 s (same rule as answers since GH-399).
   - **Match:** the clue is picked, with no confirmation, exactly as today. No narrator line beyond the usual pick reveal and clue.
   - **No match** (no category, ambiguous, no amount when the spoken clue value is Ask, or already played): the phone shows the reason as today ("Didn't catch the category.", "Didn't catch the amount.", "That one's already been played."), the buzzer goes back to `pick`, and **the narrator says "Come again?"**.
4. **Nothing said:** 3 s after the press with no words heard, listening ends. The phone shows "Didn't hear anything.", the buzzer goes back to `pick`, and **the narrator says "Come again?"**.
5. The player can press again right away to try again. Nothing else changes: no timer for the board starts or resets, and control stays with them.

**Edge cases:**
- **Pressing again while listening** still cancels, as today: nothing is picked and **the narrator says nothing**. Cancelling is deliberate, not a miss.
- **Tapping a clue while listening:** the tap goes through its confirmation as today. Listening stops; no "Come again?".
- **Control moves or the board goes away** while listening (for example, the host ends the round): listening stops with no pick and no "Come again?".
- **Game paused** (host disconnects or loses sound): no "Come again?" while paused. A miss that happens while paused is not said later.
- **Repeated misses:** say "Come again?" for each miss, but no more than once every 3 seconds, so rapid presses don't stack up lines. The server already rate-limits miss reports per player; the line can follow the same limit.
- **The narrator is mid-line** (for example, still finishing the previous correct response when the board returns): "Come again?" waits for the line to finish. It's dropped if the board is gone by then.
- **The host is the one picking:** same behavior. The TV says "Come again?" for the host's own misses too.
- **Narrator voice not ready yet** (just after a reload): the line is skipped silently, like any other narrator line before the voice loads. The phone still shows the reason.

**Success Criteria:**
- Saying a valid pick and then staying quiet picks the clue within about 3 s of the last word, on iPhone Safari and desktop Chrome.
- Pressing and staying silent ends listening within about 3 s, shows "Didn't hear anything.", and the TV says "Come again?".
- A spoken pick that doesn't match ends within about 3 s of the last word, shows its reason, and the TV says "Come again?".
- Cancelling with a second press, tapping a clue, or losing control never makes the TV say "Come again?".
- The buzzer never stays `listening` for more than 3 s past the last new words heard.
- Answers (buzz-in answering) behave exactly as before.

**Out of scope:**
- Changing how picks are matched (category names, amounts, the spoken clue value setting).
- Changing the answer quiet timer (`ANSWER_QUIET_MS`) or answer timing.
- Any other narrator lines for picks (for example, repeating the pick back).
- Reporting misses differently; the existing `voice_pick_missed` report and log stay as they are.

**Notes for Engineering:**
- The miss is detected on the player's phone, but the narrator speaks on the host device. The TV needs to learn about the miss through the game server. That's very likely a contract change in `shared/` (for example, a field in room state the host device turns into the line). Engineering picks the shape.
- "Come again?" is a new narrator line. It should go through the same narrator path as other lines, including pronunciation handling and narrator reports.
- Durable docs to update in the implementation PR: `docs/product-docs/features/gameplay/interaction-design.md` (the `listening` buzzer row, the spoken-pick flow, and the edge-case table) and `docs/product-docs/features/gameplay/feature-brief.md` (spoken picks).
