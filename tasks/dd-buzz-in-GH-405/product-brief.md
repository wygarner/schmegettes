---
task-type: enhancement
task-title: "Daily Doubles: buzz in like any clue, with twice the time"
---
**Task Type:** Enhancement

**Problem:** After a Daily Double clue is read, the picker's phone starts listening on its own, right away. Every other clue works differently: the buzzer lights, you press it, and then you speak. So the Daily Double gives the player no moment to think, and the one clue where they bet their score is the one that rushes them.

**Outcomes:**
- After the reading, a Daily Double plays like any other clue: the buzzer lights, the player buzzes in, then answers.
- The picker gets **twice the normal buzz window: 18 s instead of 9 s** to think before buzzing.
- Answer time after the buzz is unchanged: up to 6 s to begin, 6 s to finish.

**Player flow:**

```text
board ─pick DD─▶ daily_double_wager ─▶ clue_reading ─speech ends─▶ buzzing_open (picker only, 18 s) ─buzz─▶ answering ─▶ judged ± wager ─▶ correct response ─▶ board
                                                                          └─ 18 s, no buzz: −wager ─▶ correct response
```

1. Pick, reveal, wager, and "For 1,000, here's the clue." are unchanged.
2. **`clue_reading`:** the picker's buzzer is `dim` and the phone says "Listen… Buzz when it lights up." An early press gets the usual 250 ms lockout. Everyone else's buzzer stays `idle` and their phone says "Alice is answering a Daily Double."
3. **`buzzing_open`:** when the reading ends (or on the fallback timer), **only the picker's** buzzer lights. The phone says "Buzz in!" with an 18 s countdown. The TV shows the lit `yellow.4` stage border and an 18 s countdown bar. The header still shows the wager ("VOLCANOES · DD $1,000").
4. **Buzz:** the picker presses the buzzer (a playing host can also use the space bar). The buzz-in sound plays on the TV and the phone starts listening, exactly as for a won buzz.
5. **`answering`:** the same two stages as any clue (6 s to begin, 6 s to finish, ending after 1.5 s of quiet). Judged generously. Correct: +wager. Incorrect or nothing said: −wager. There is no reopen.
6. **No buzz in 18 s:** no answer, so −wager. The time's-up tone and "Sorry, we were looking for …" play, then the board. The picker keeps control.

**Edge cases:**

| Situation | Behavior |
|---|---|
| Someone other than the picker presses their buzzer | Press animation only. Nothing is sent and there's no lockout. If the server gets a buzz from them anyway, it ignores it |
| Picker disconnects before buzzing | The 18 s keep running. If they're back in time, they buzz as normal. Otherwise −wager |
| Picker disconnects while answering | −wager (unchanged) |
| Host device disconnects during `buzzing_open` | Paused. On return the clue is read again from the start, then the full 18 s window opens (same as a normal clue) |
| Picker's phone reconnects mid-window | Gets `buzzing_open` with the time left and a lit buzzer |
| Picker is the host | Their buzzer in the player column lights; pressing it or the space bar buzzes in |
| Game resumed after a server restart during a DD clue | The clue is read again and the window opens fresh (same as the existing DD recovery to `clue_reading`) |

**Success Criteria:**
- After a Daily Double reading, the phase goes to `buzzing_open` and the phone does not start listening by itself.
- Only the picker can buzz. A buzz from anyone else is ignored by the server.
- The window is 18 s (2 × the 9 s buzz window). Its deadline/countdown shows on the phone and the TV.
- Pressing the buzzer starts `answering` with the normal 6 s + 6 s stages. The buzz-in sound plays.
- No buzz in 18 s: −wager, recorded as a scored answer (nothing heard). Then the time's-up tone and the correct response.
- Normal clues are unchanged: 9 s window, reopen after a wrong answer.
- The docs in `docs/product-docs/features/wagers/` and the related lines in gameplay and sound effects (already merged) match the behavior.

**Out of scope:**
- Changing the answer time (6 s + 6 s) for Daily Doubles or other clues
- Letting anyone besides the picker buzz on a Daily Double
- Wager limits, wager timeout, or Final Schmegettes
- Bringing back a lobby timer option
