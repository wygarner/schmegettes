---
task-type: enhancement
task-title: "Create an account or sign in while joining a game"
---
**Task Type:** Enhancement

**Product docs:** `docs/product-docs/features/accounts/feature-brief.md` ("Signing in while joining") and `interaction-design.md` ("While joining a room (phone)", "Edge cases"); `features/lobby/` (Joining). They hold the full rules and are marked "Not yet implemented"; the implementation PR removes those marks.

**Problem:** A player who scans the TV's QR code or types the code is never offered an account. Sign-in is only on Home and the menus, which a player joining by QR never passes through, so most people play as guests whose history is easily lost. A player whose browser dropped their sign-in also has no way, on the join screen, to get back the seat that belongs to their account.

**Outcomes:**
- Every guest joining on a phone sees the account offer before playing.
- Nobody is blocked: **Play as guest** is one tap, and account trouble never stops someone joining.
- A player who signs in gets their own seat back if they were already in the room.

**Player flow:** code → microphone → **account step (new)** → name → "You're in".
1. The account step, guests only: **Create account**, **Sign in**, **Play as guest**.
2. Create account and Sign in open the existing sheet on that tab. **Not now** or ✕ returns to the step.
3. Signed in: check membership again. Already in the room: their seat. Host of the room: "You're hosting this room." Otherwise: the name step, prefilled with the account's name.
4. An account with no name gets one prompt, the name step's; that name also becomes the account's. Failing to save it never blocks joining.
5. **Play as guest**: the name step, with **‹ Back**.
6. After an unexpected sign-out, the step leads with **Sign in** ("You've been signed out").

**Skipped for:** signed-in players; players already in the room; `?resume=1`; a guest still in another open room or game; whenever the player's account state can't be read. Never on the host device.

**Timing and fairness:** Signing in holds no seat. If the room fills or starts meanwhile, **Join** gives today's message and the player stays signed in. Nothing in the room waits for, or shows, someone on this step.

**Success Criteria:**
- A guest at `/join/{code}` sees the account step after the microphone; **Play as guest** then joins exactly as today.
- Creating an account, then joining, puts the account in the room, with one name prompt; the account has that name.
- Signing in to an account already in the room goes to its seat with no name prompt, including mid-game.
- Signing in to the host's account shows the host link.
- Signing in from a resume code takes the account's seat from the original game.
- Each skip case above goes straight on, with no account step.
- A failed or rate-limited sign-in shows the existing message, and **Play as guest** still works.
- On iPhone Safari, signing in doesn't bring back the microphone question.
- Sign-in from Home, My games, Stats, the host code sheet and Account is unchanged.

**Out of scope:** requiring an account; new sign-in methods or password reset; checking the room code before the microphone; remembering **Play as guest**; the host's **Join** in the lobby; signing in once in a room.
