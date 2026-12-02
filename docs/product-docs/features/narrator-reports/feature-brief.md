# Narrator Reports

**Not yet implemented.** Everything on this page.

## Why

The narrator reads every clue aloud in a Schmegettes voice ([gameplay](../gameplay/feature-brief.md#the-narrators-voice)). Before the voice speaks a line, the host device rewrites a copy of its text so that numbers, years, Roman numerals and symbols sound the way a host would say them. The voice itself is a fixed, open-source Piper model; we can't retrain it. **What we can improve is the rewrite**: the rules and respellings (like "Schmegettes" → "Shmeg-gets") that decide what the voice is given.

Today we find bad readings only when someone in QA happens to hear one and remembers it. Most are lost: a name read letter by letter, a foreign word mangled, "St." read as "street" in the wrong place. The room hears it, laughs, and the game moves on.

This feature lets the host report a bad reading with one tap, at the moment it happens. The report records exactly what the voice was given, so the admin can find the patterns that come up most and fix them in the rewrite.

## Jobs to be done

| Who | Job |
|---|---|
| Host | "When the narrator says something wrong, I tap once and it's reported. No form and no pause: the game keeps going." |
| Everyone in the room | "Reporting never interrupts the clue, the buzzing, or the answer." |
| Admin | "I see which readings are reported most, with the exact text the voice was given, so I know what to fix first." |

## Rules

### Who can report

- **Only the host device.** It is the only device that speaks, and the only one that knows exactly which text and voice produced the line. Hosts are invited accounts, so reports come from known people.
- Phones (contestants and spectators) can't report. Anyone in the room can say "report that", and the host taps.
- A host who also plays reports the same way. The report icon is in the stage header, well away from the buzzer, so a tap on one can never land on the other.

### What can be reported

- **Every line the narrator speaks in a game:** the clue, the correct-response line ("Correct, Mauna Loa is the right answer."), the Daily Double lines ("It's a Daily Double.", "For 1000, here's the clue.") and the Final category line.
- **Only lines that were heard.** A line that was skipped (not ready in time, or an error) has no report icon. Skips are already logged ([gameplay](../gameplay/feature-brief.md#the-narrators-voice)).
- The voice sample in the lobby can't be reported.

### The report icon

- **The speaker icon** already shown in the stage header while the narrator talks ([design system](../../architecture/design-system.md), Stage) **becomes the report button.** Tapping it once reports the line. There's no confirmation and no form.
- **When it can be tapped:** from the moment the line starts until the next line starts or the stage leaves that line's screen. A clue line can be reported for as long as the clue is on screen: during the reading, while buzzing is open, during answers and verdicts. A correct-response line can be reported until the board returns, which is about 1 s after the line ends.
- **After a tap** the icon changes at once to a check and the word **Reported**, and stays that way for that line. A second tap does nothing. There is no undo: a stray report costs nothing, because the admin reviews every report.
- The icon reports one line: **the line on screen**. While the correct response is up, it reports the correct-response line, not the clue before it.

### It never affects the game

- A report doesn't pause, delay or change anything: not the reading, the buzz window, the answer time or the scores. The game server never sees it.
- The tap is never counted as a buzz or a pick.
- **A failed report is silent.** The check shows at once. If saving fails (no connection, server error), the host device tries again in the background for up to 30 s, then gives up and logs the failure. The TV never shows an error for a report.

### What a report holds

| Field | Example | Why |
|---|---|---|
| Line kind | clue, correct response, Daily Double, Final category | Groups reports |
| Text on screen | "This 'Tosca' composer…" | What the line should sound like |
| Text the voice was given | "This 'Tosca' composer…" after the rewrite | What actually needs fixing |
| Voice | Norman, Kristin, John | Some readings are wrong in only one voice |
| When in the line | 2.4 s into a 5.1 s line, or "after the line ended" | Narrows down which words were wrong |
| Clue | The catalog clue, when the line belongs to one | Counts repeat reports of the same clue |
| Game and reporter | The game, and the host's account | One report per line per game; for abuse checks |
| App version | `web` release | Tells reports before and after a fix apart |
| Time | 2026-12-02 20:14 | |

- **No audio** is recorded or sent. **No player data:** narrated lines never contain a player's name, answer or score.
- **One report per line per game.** The same clue reported in two different games is two reports; that count is how the admin sees what matters most.

### Using the reports (admin)

- **Only the admin reads reports**, from their own computer (a `mise` task or devtools), like the other admin tools ([clue catalog](../clue-catalog/feature-brief.md#rating-admin)). Hosts never see a list of reports.
- The list groups reports by **text the voice was given**, most reported first, with the voices and the times in the line. Example:

  | Reports | Voice(s) | Text the voice was given | Shown |
  |---|---|---|---|
  | 4 | Norman ×3, Kristin | "…the composer Puccini…" | same |
  | 2 | Norman | "…Mount St. Helens…" | same |

- The admin listens, finds the cause, and fixes it in the rewrite (a new rule or respelling) through a normal bug-fix task. Each report can then be **marked handled**, and handled reports drop out of the list.
- **Kept for 1 year**, then deleted. Deleting the host's account keeps their reports but removes who sent them.

## Out of scope

- Reporting from phones
- Reporting a clue's content (a wrong answer, a typo, an outdated fact). This feature is about how the line *sounded*; content reports stay out of scope ([clue catalog](../clue-catalog/feature-brief.md#out-of-scope))
- Recording audio, or the host typing or saying what was wrong
- Retraining or fine-tuning the Piper voices, or adding voices
- Fixing readings automatically from reports: every fix is a reviewed change to the rewrite
- An admin screen in the web app
- Telling the host when a reading they reported has been fixed
