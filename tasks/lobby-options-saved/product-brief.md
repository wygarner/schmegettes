---
task-type: bug-fix
task-title: "The game plays the options the host chose, even when Start is pressed right away"
---
**Task Type:** Bug Fix. Found by the E2E suite on staging, 2026-11-30 ([run 46451496669](https://github.com/wygarner/schmegettes/actions/runs/46451496669)).

**Product docs:** `docs/product-docs/features/lobby/feature-brief.md` ("Game options", "The lobby") and `interaction-design.md` ("Game options", "Start"). The implementation PR adds the rules below.

**Problem:** A host changes a game option and presses Start. The game can begin before the change is saved. The server then refuses the change (409), nothing tells the host, and the game plays the old options. On staging the host turned Double Schmegettes off, pressed Start, and the save took 1.6 s: the game had a Double board. The options lock at Start, so it can't be put right.

Three more ways the options shown and the options played can differ (`useGameOptions`, `web/src/pages/HostLobby.tsx`; found by reading the code, not seen happening):
- A save that fails puts back the options from when the lobby loaded, not the last ones saved, and says nothing.
- Two quick changes are two requests at once. The older answer can overwrite the newer choice on screen, and the older request can reach the server last.
- The options remembered from the last game are sent when the lobby opens. They can lose the same race, or fail silently.

**Outcome:** The game plays the options the host sees when they press Start, or the host is told it won't before the game begins.

**Player flow:**
1. **Nothing waiting to save:** Start works exactly as today.
2. **Start while a save is under way:** the press counts. Start shows its spinner, and the game starts by itself once the save is confirmed. No second press. ⚙ can't be opened meanwhile.
3. **The save fails, or isn't confirmed within 5 s of the press:** the game doesn't start, and the spinner stops. The lobby says **"Couldn't save the game options. Start plays the ones shown in ⚙."**, and ⚙ shows what the room has (read again, not assumed). The host can change them again, or press Start.
4. **The room's options can't be read either:** the lobby says **"Couldn't save the game options. Starting may use earlier ones."** Start still works: options never block a game twice.
5. **A save fails with Start not pressed:** the same message at once, and ⚙ shows what the room has.
6. **Several quick changes:** the last choice wins, on screen and in the game. An older answer never replaces a newer choice.
7. The message goes away when a later save works or the game starts. It sits under the code, like the narrator notice, and fits at 667 × 320. It's on the TV, so it's one line.

**Edge cases:**

| Situation | Behavior |
|---|---|
| The host device disconnects, or the host taps Home, while Start is held | The game isn't started. The lobby is as it was; a save that worked stays |
| The last contestant leaves while Start is held | Start's usual rule applies when it's sent: not started |
| Someone joins while Start is held | They're in. Joining closes when the game starts, not at the press |
| Start pressed twice | One start |
| Remembered options are still being sent when the lobby opens | Same as any save: Start waits for them |
| Remembered options fail to save | Case 5. They stay remembered on the device |
| Rematch | Same rules; the room's options carry over as today |
| Resume lobby | No options, so nothing to wait for |

**Options considered:**

| Option | For | Against |
|---|---|---|
| **Hold Start until saved (recommended)** | One press; no contract change; usually not noticeable | A slow save delays Start, at most 5 s |
| Disable Start while saving | Simplest | A button that goes dim as the host reaches for it; needs a second press |
| Send the options with Start | No race at all | Changes the WebSocket contract, and options would have two ways in |

**Success Criteria:**
- With a delayed save, turning Double off and pressing Start at once plays one board.
- With a refused, failed, or unanswered save, the game doesn't start on that press, the message shows, and ⚙ shows what the room has. A second press starts the game.
- Two quick changes with their answers, or their arrival, reversed: the last choice is on screen and in the game.
- With nothing waiting, Start sends at once.
- The E2E suite is unchanged here: it presses Start straight after changing an option, which is the case being fixed. Don't add a wait to it.

**Out of scope:** changing options after Start; why that save took 1.6 s; new options; showing options in the lobby.
