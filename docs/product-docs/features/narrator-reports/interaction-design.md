# Narrator Reports: Interaction Design

**Not yet implemented.** Everything on this page. Rules: [feature brief](./feature-brief.md).

## The report icon in the stage header

The stage header on the host device (mirrored to the TV) already shows a speaker icon while the narrator talks. It becomes a button.

```text
Narrator talking, not reported            Tapped (stays for this line)
┌───────────────────────────────────┐     ┌───────────────────────────────────┐
│ VOLCANOES · $400              🔈⚑ │     │ VOLCANOES · $400        ✓ Reported │
│                                   │     │                                   │
│   THIS HAWAIIAN VOLCANO IS THE    │     │   THIS HAWAIIAN VOLCANO IS THE    │
│   LARGEST ON EARTH BY VOLUME      │     │   LARGEST ON EARTH BY VOLUME      │
└───────────────────────────────────┘     └───────────────────────────────────┘

Line ended, still reportable
┌───────────────────────────────────┐
│ VOLCANOES · $400               ⚑  │
```

- **Look:** the speaker icon with a small flag, in `QUIET`, at the right end of the header line. While the line is playing the speaker animates, as it does today. After the line ends, only the flag stays, still `QUIET`.
- **Tap target:** at least 44 × 44 px, even though the icon is drawn at the header's text size. Tooltip and accessible name: "Report this reading".
- **Reported:** a teal check and "Reported" in `FAINT`, 0.15 s cross-fade. No toast, no sound, no haptics: the room's TV shouldn't draw attention to it.
- **Pressed:** the same press feedback as other icon buttons. A tap during the 0.15 s cross-fade does nothing.
- **Gone:** when the next line starts (the icon resets for it) or when the stage leaves the line's screen (back to the board, Double Schmegettes, the Final reveal).

## When each line can be reported

```text
pick ──▶ reveal 2.25 s ──▶ clue line starts ─────────────────────────────▶ clue ends
         (no icon)         ⚑ clue line: reading, buzzing, answers, verdicts

clue ends ──▶ sound ──▶ correct-response line starts ──▶ ends ──▶ +1 s ──▶ board
                        ⚑ correct-response line ───────────────────────┘  (no icon)

DD reveal ──▶ "It's a Daily Double." ──▶ wager ──▶ "For 1000, here's the clue." ──▶ clue line
              ⚑ intro line ────────────┘          ⚑ announcement ───────────────┘  ⚑ clue line

Final ──▶ "The Final Schmegettes category is: …" ──▶ clue ──▶ …
          ⚑ category line ─────────────────────────┘
```

One line at a time: the icon always reports the line currently on screen.

## Example

1. Alice picks WORLD OPERA for $800. The clue appears: "THIS 'TOSCA' COMPOSER ALSO WROTE 'TURANDOT'". Norman reads "Puccini" as "Puck-in-eye".
2. The room laughs. Buzzing opens; Bob buzzes and answers.
3. While Bob is answering, the host taps ⚑. The header shows "✓ Reported". Bob's answer and the judging carry on unchanged.
4. The report is saved: line kind clue, the screen text, the text Norman was given, voice Norman, "after the line ended", the clue, the game, the host, the app version.
5. Weeks later the admin's report list shows "Puccini" lines reported 4 times, mostly with Norman. A bug-fix task adds a respelling; the admin marks those reports handled.

## Edge cases

| Case | What happens |
|---|---|
| The line was skipped (voice not ready, error) | No icon for that line |
| Host taps twice, or after "Reported" | Nothing more is sent; still one report |
| Host taps during the last frame of a line, as the next starts | The report goes to the line that was on screen when the tap began |
| No connection, or the server fails | The check still shows. Retried in the background for up to 30 s, then dropped and logged. No error on the TV |
| The host device reloads mid-clue | The reloaded line can be reported if it was spoken after the reload. A report sent before the reload is kept |
| The host also plays and is answering | The report icon works; the microphone, transcript and buzzer are unaffected |
| The host is disconnected from the game server | Reports go to the api, not the game server, so they still save if the internet works |
| Reduced motion | No cross-fade; the check appears at once |
| Same clue, two games, two hosts | Two reports |
| The host reports many lines in a row (every line in a game) | All saved, within the api's per-account rate limit. Past it, extra reports are dropped silently |

## Admin: the report list

Run on the admin's computer (the command name is engineering's choice). Groups by the text the voice was given, most reported and newest first:

```text
$ mise run narrator:reports
 4  clue        Norman×3 Kristin   "…this 'Tosca' composer…"      last 2026-12-02
 2  clue        Norman             "…Mount St. Helens erupted…"    last 2026-11-30
 1  correct     John               "Correct, Gdansk is the right answer."
```

Each group shows the screen text when it differs from the text the voice was given, and where in the line the taps fell. The admin marks a group handled once a fix ships.
