---
task-type: bug-fix
task-title: "The host device gets its sound back after leaving the app, or the game waits for a tap"
---
**Task Type:** Bug Fix. Reported in production (0.12.1): the host leaves the app mid-game (another app, the lock screen), comes back, and the TV is silent. The game plays on without a narrator. The rule in `docs/product-docs/features/sound-effects/feature-brief.md` ("Sound is required on the host device") already says this must never happen: sound comes back at once, or the game pauses until the host taps **Tap to turn on sound**. The code (GH-330, `web/src/lib/hostSound.ts`) treats sound as back once the Web Audio context is running again. It doesn't check, or restart, the other things the narrator plays through: on iPhones without the audio session API, an `<audio>` element that iOS pauses in the background, and the audio session type (playback vs. play-and-record since spoken picks, GH-419). So the overlay never shows (or clears after a tap), the server resumes the game, and the narrator plays into nothing.

**Problem:** The host comes back to a game that is running in silence. Clues aren't read, so contestants can't play fairly, and nothing tells the host what's wrong or what to do. The only way out today is reloading the page.

**Outcomes:**
- After coming back to the app, the host device either **plays sound again with no tap**, or **shows "Tap to turn on sound" and pauses the game**, exactly as the feature brief says. A running game with a silent TV never happens.
- "Sound is back" means **the narrator and sound effects are actually audible**, not just that one part of the audio stack says it's running.
- One tap on the overlay is enough to bring back everything: narrator and sound effects.

**Player flow:**
1. A game is in progress on the host device (the TV). The host switches to another app or locks the phone. The page is hidden: the device reports `host_sound` off and the game pauses, as today.
2. The host comes back. The device tries to turn every part of sound back on at once, without a tap.
   - **Everything comes back:** no overlay. The device reports sound on, the game resumes, and the interrupted clue is read again from the start (as today).
   - **Anything can't be confirmed playing** (the browser refuses without a tap, or a part is still stopped): show **Tap to turn on sound**. The game stays paused.
3. The host taps the overlay. Inside that tap, every part of sound is turned back on.
   - **It works:** the overlay goes away, the game resumes, and the clue is read again from the start.
   - **It still doesn't work:** the overlay stays and the game stays paused. The host can tap again.

**Edge cases:**
- **The phone interrupts audio without leaving the app** (a call, Siri, an alarm): same flow as coming back from another app.
- **The host was speaking a pick when they left** (the microphone was listening): listening isn't resumed. On the way back, sound is restored for playback, not left in microphone mode. The host presses again to pick.
- **Left during a narrator line:** the line isn't finished later; the clue is read again from the start once sound is back (as today).
- **Short trips** (a notification pulled down, a second in the app switcher where the page never hides): nothing changes. No pause, no overlay.
- **Repeated trips away:** each return goes through the same flow. Sound must come back on the 2nd, 3rd, and later returns, not just the first.
- **Host disconnects while away** (the socket drops): on reconnect the device reports its real sound state again (as today), using the same check as above.
- **Desktop browsers and Android:** same rule. They usually come back without a tap; the fix must not add an overlay where sound actually works.
- **Phones (contestants):** unchanged. A phone that lost sound gets it back at its next buzzer press and never pauses the game.

**Success Criteria:**
- On iPhone Safari, on a current iOS and on one old enough to lack the audio session API (`navigator.audioSession`), mid-game: switch to another app for 10 s and come back. Then do the same with the lock screen. Each time, either the narrator is heard on the next line with no tap, or the overlay shows, the game is paused, and after one tap the narrator and sound effects are heard.
- The same after the host has used a spoken pick (microphone) earlier in the game.
- The same on the 3rd consecutive trip away in one game.
- It never happens that the overlay is gone, the game is running, and the narrator is silent.
- Desktop Chrome and Safari: switching tabs and coming back never shows the overlay when sound actually works.
- Telemetry (`host_sound_on` / `host_sound_off`) says which way sound came back (auto or tap) and, when it's off, which part failed, so a repeat of this bug shows up in Grafana.

**Out of scope:**
- Phones' (contestants') sound.
- Keeping sound playing while the app is in the background.
- Changing what the game does while paused for sound (timers, who can act, the reconnect window).
- The overlay's wording or design.
- The phone's own dictation chime.

**Notes for Engineering:**
- A suspected cause from reading the code, not yet confirmed on a device: neither the return path (`check()` in `hostSound.ts`) nor the overlay tap (`tap()`, via `HostGame.tsx` `unblockSound`) calls `unlockAudio()` (`web/src/lib/piper/audio.ts`). Only `unlockAudio()` restarts the `<audio>` bridge and puts the audio session back to playback. The running-state check only looks at the `AudioContext`. Please confirm on an iPhone before fixing, and say what you found in the task spec.
- If the bridge element can't be confirmed playing (for example, it's still `paused`), count sound as off.
- No contract change expected: `host_sound` already carries on/off.
- Durable doc to update in the implementation PR, if the wording needs it: `docs/product-docs/features/sound-effects/feature-brief.md` ("Sound is required on the host device"): "sound is back" means the narrator is audible, and one tap restores everything.
