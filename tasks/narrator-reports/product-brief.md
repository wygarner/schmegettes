---
task-type: new-feature
task-title: "Narrator reports: the host reports a bad reading with one tap"
---
**Task Type:** New Feature. A new host capability with its own stored data and an admin review step. Durable docs: [narrator reports](../../docs/product-docs/features/narrator-reports/feature-brief.md) and its [interaction design](../../docs/product-docs/features/narrator-reports/interaction-design.md).

**Problem:** The narrator mispronounces things: names read letter by letter, foreign words mangled, abbreviations expanded wrongly. The Piper voices are fixed models we can't retrain. What we control is the rewrite in `web/src/lib/spokenText.ts`, which changes a copy of each line before the voice speaks it. Today the only input for improving it is whatever QA happens to hear and remember. The room hears a bad reading, laughs, and the evidence is gone.

**Outcomes:**
- When the narrator gets something wrong, the host reports it with **one tap**: no form, no confirmation, no pause in the game.
- Each report records **exactly what the voice was given** (after the rewrite), with the screen text, the voice and when in the line the tap came. Admins can then reproduce and fix it.
- The admin sees which readings are reported most, fixes them through normal bug-fix tasks, and marks them handled.

**Player flow:**
- **Who:** the host device only. Phones can't report.
- **The icon:** the speaker icon already in the stage header while the narrator talks becomes the report button ("Report this reading", 44 × 44 px tap target). One tap reports **the line on screen**. The icon switches at once to "✓ Reported" for that line; further taps do nothing, and there's no undo.
- **Which lines:** every line spoken in a game (clue, correct response, Daily Double intro and announcement, Final category). Skipped lines show no icon, and neither does the lobby voice sample.
- **Window:** from the line's start until the next line starts or the stage leaves that screen. A clue can be reported for as long as it's on screen (reading, buzzing, answering, verdicts). A correct-response line can be reported until the board returns.
- **Timing and fairness:** a report never pauses or changes the reading, the buzz window, answer time or scores, and the game server never sees it. It goes to the api, so it saves even while the game socket is reconnecting. The icon is in the stage header, away from the host's buzzer, and a tap on it is never a buzz or a pick.
- **Failure:** the check shows at once. Saving is retried in the background for up to 30 s, then dropped and logged. The TV never shows a report error.
- **Duplicates:** at most one report per line per game. The same clue reported in different games counts each time.
- **Abuse:** reports are limited per host account by the api's rate limits. Past the limit they're dropped silently.

**What a report stores:** line kind; screen text; text the voice was given; voice ID; seconds into the line and the line's length, or "after the line ended"; the catalog clue when the line belongs to one; the game; the reporting host's account; the web app version; and the time. No audio and no player data (narrated lines contain no names, answers or scores).

**Admin:**
- Only the admin reads reports, from their own computer (a `mise` task, devtools or both; engineering decides), like the clue rating tools.
- The list is grouped by the text the voice was given, ranked by count, then by the newest report. It shows the voices, the screen text when it differs, and where in the line the taps fell.
- The admin can mark a group handled, which removes it from the list.
- Reports are kept for **1 year**, then deleted. Deleting a host's account keeps their reports and clears the reporter.

**Edge cases:**
- **A tap as one line ends and the next starts:** the report goes to the line on screen when the tap began.
- **The host device reloads mid-clue:** a report already sent is kept. The line can be reported again only if it was spoken again after the reload, and it still counts once per line per game.
- **The host also plays and is answering:** reporting works. The microphone, transcript and buzzer are unaffected.
- **Reduced motion:** no cross-fade; the check appears at once.
- **A guest host:** can't happen, because hosts are accounts ([private access](../../docs/product-docs/features/private-access/feature-brief.md)).

**Success Criteria:**
- On a local game, tapping the icon during each kind of line saves one report with every field above. The text the voice was given matches what `spokenText` produced for that line.
- A second tap, or a tap on the same line after a reload, doesn't create a second report for that game.
- A skipped line shows no icon. The icon isn't shown during the reveal, on the board, or in the lobby sample.
- Reporting during buzzing and answering changes no game timing: the existing gameplay tests pass unchanged, and an E2E test reports during `buzzing_open` and gets the normal verdict.
- With the api unreachable, the check still shows, nothing appears on the TV, and the failure is logged.
- The new table has RLS and explicit grants. A host can insert only their own reports and can't read any. Only the admin can read and mark them, and a test in `supabase/tests/` proves both.
- The admin list groups and ranks as described. Marking a group handled hides it.
- Reports older than 1 year are deleted by a scheduled cleanup, as guest accounts are. [data-retention.md](../../docs/system-docs/operations/data-retention.md) lists the new data.

**Out of scope:** reporting from phones; reporting a clue's content (a wrong answer or a typo); recording audio or free-text notes; retraining or fine-tuning the Piper voices, or new voices; applying fixes automatically from reports; an admin screen in the web app; telling hosts when their report was fixed. No paid services: storage stays in the existing Supabase free tier, and reports are a few hundred bytes each.
