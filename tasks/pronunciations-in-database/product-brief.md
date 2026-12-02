---
task-type: improvement
task-title: "Pronunciation list in the database: fixes reach games without a release"
---
**Task Type:** Improvement. It changes how narrator fixes are delivered, not what players see. **It comes after GH-413** (narrator fixes), which creates the pronunciation list as a file in the web app (`web/src/lib/pronunciations.json`), and after GH-411 (narrator reports). Write the task spec once GH-413 is merged, because this moves what GH-413 builds.

**Problem:** With the list in the web app's code, an approved fix reaches players only with the next production release. A name that the room laughed at tonight is still wrong in tomorrow's game unless someone cuts a release for one word. The list is data about words, not code, so it shouldn't wait on the release cycle.

**Outcomes:**
- An approved entry is heard **from the next game that starts**, in staging or production, with no deploy or release.
- Every entry is still **checked and heard before it goes live**. Moving the list doesn't remove the review.
- A bad entry can be **turned off at once**, and it's gone from the next game.
- Reports still tell whether a fix was live when the line was reported.

**How it works:**

*Where the list lives*
- Each environment's database holds its own list. The file in the web app is removed, except for the **Schmegettes entry, which stays in code**: it's the game's name, and it must work even when the list can't load.
- Each entry keeps GH-413's fields:
  - match, respelling (`say`), case-sensitive flag, note, example, expected spoken text;
  - the report groups it answers, and the voices it was checked with.
- It also gets a **state**, **draft**, **live** or **off**, plus who changed it and when.
- The **list version** is a number that goes up on every change to a live entry.
- A history of every change is kept: who, when, and the entry before and after.

*Publishing a fix*
1. `/fix-readings` writes its entries as **drafts in staging**, not as a PR.
2. In staging, the admin plays a game, or uses the tool's audio, and hears each draft. The tool can turn drafts on in staging for that check.
3. The admin **promotes** the approved entries to production with one command. They go live there, and the rest stay drafts or are deleted.
4. Only the admin can add, change, promote or turn off entries (admin tools on their own computer, like the other admin tools).
- The automatic checks from GH-413 run **before an entry can be saved**: the phoneme check, the catalog diff, and example → expected text. An entry that fails isn't saved. The host device checks each entry again when it loads the list and skips a broken one without stopping the game.

*The host device*
- It loads the live list **in the lobby**, with the narrator voice, and keeps it for the whole game. A change made mid-game is heard from the next game. One game never mixes two versions.
- **Start doesn't wait for the list.** If it can't load, the device uses its last saved copy. With no saved copy, it plays with the Schmegettes entry only, and the game is the same in every other way. Nothing is shown to the players.
- The list is sent only to host devices. Phones never load it.

*Reports*
- A report records the **list version** the game used (GH-411's report gets one more field).
- `/fix-readings` marks a report group handled when an entry answering it is **live in production**, and no longer waits for a release. A group reported again under a list version that already had the fix is shown as "fix didn't work", as in GH-413.

**Edge cases:**
- **An entry is turned off mid-game:** that game keeps it until it ends. The next game doesn't have it.
- **Two changes at once** (the admin in two terminals): each change names the version it was based on. The second fails and asks to reload, and no change is lost.
- **Staging and production lists drift:** the promote command shows the difference first. Production only ever receives entries promoted from staging.
- **The list is large** (hundreds of entries): loading stays under 50 KB and doesn't delay the lobby.
- **The api is down at game start:** the saved copy is used (see above), and the game starts normally.
- **Rollback:** turning an entry off is instant. An earlier version of an entry can be restored from its history.

**Success Criteria:**
- An entry promoted to production is heard in the next game started there, with no deploy.
- An entry turned off is gone from the next game, and a game in progress isn't affected.
- With the api unreachable in the lobby, the game starts on time with the last saved list, or with only the Schmegettes entry.
- Only the admin can change the list. Hosts can read only live entries; phones and other players can read nothing. Both are proven by database tests.
- Every change is in the history with who and when.
- Reports carry the list version, and handled and "fix didn't work" use it.
- The checks GH-413 runs on a PR run before saving instead, and a failing entry can't be saved.
- Nothing new costs money: a small table, read once per game.

**Out of scope:**
- A list per voice
- An editing screen in the web app (the admin's tools stay on their own computer)
- Entries going live without the admin hearing them
- Changing the narrator's other rewrite rules (numbers, symbols, Roman numerals) through the database; those stay in code
- Players or hosts suggesting entries
