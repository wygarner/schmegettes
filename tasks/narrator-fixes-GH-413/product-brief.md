---
task-type: improvement
task-title: "Narrator fixes: a pronunciation list and a semi-automatic fix pipeline"
---
**Task Type:** Improvement. Internal tooling and a data file. Players hear the result (fewer bad readings), but nothing new appears on screen. It builds on [narrator reports](../../docs/product-docs/features/narrator-reports/feature-brief.md) (`tasks/narrator-reports/`), which must merge first; the catalog scan (part 4) needs no reports and can be built first.

**Problem:** [Narrator reports](../../docs/product-docs/features/narrator-reports/feature-brief.md) will tell us which readings sound wrong, but each fix is still done by hand: someone listens, works out which word was wrong and why, writes a rule in `web/src/lib/spokenText.ts` (like `SCHMEGETTES_SPOKEN`), and runs a full task for it. At that pace most reports will never be fixed. Most bad readings are also never reported, because the room just laughs and moves on.

The voices can't be retrained. What we control is the text and phonemes the voice is given. Almost every fix is one of two kinds:
- **A word the voice doesn't know** (a name, a foreign word). espeak-ng, which turns text into sounds, guesses from the spelling or spells it out. Fix: tell it how to say that word.
- **A pattern the rewrite doesn't handle** (a number format, an abbreviation, a symbol). Fix: a new rule in the rewrite.

The first kind is most of the work, and it can be a **data change with automatic checks**, not new code.

**Outcomes:**
- Fixing a mispronounced word means adding one entry to a **pronunciation list**, with no code change.
- A local command turns open reports into **one ready-to-review PR**: it reproduces each report, finds the likely word, proposes an entry, checks it, and attaches before and after audio.
- A **catalog scan** finds the words the narrator will probably say wrong before anyone reports them, most frequent first.
- A person approves every fix by ear. Nothing ships on an automatic check alone.
- Fixes cost nothing to run: no new paid service and no API spend ([free tier only]).

**How it works:**

*1. The pronunciation list*
- A data file in `web/`, where each entry has:
  - a word or phrase, matched as a whole word;
  - its pronunciation, as a respelling ("poo-CHEE-nee") or as exact espeak-ng phonemes;
  - a short note on why.
- The rewrite applies the list to every narrated line, after its existing rules. The screen text never changes.
- **Case:** an entry matches regardless of capitals unless it says otherwise. "Nice" (the city) can be written to match only capitalized "Nice" in mid-sentence; when in doubt, the entry is left out.
- `SCHMEGETTES_SPOKEN` moves into the list as its first entry.
- Engineering chooses between respellings and phoneme input (espeak-ng accepts `[[…]]` phoneme input) or allows both. Phonemes are exact; respellings are easier to read in review.

*2. Reproduce a report (no listening)*
- A script runs the reported text through the **same espeak-ng build the app uses** and shows its phonemes word by word.
- The tap's position in the line (from the report) points to the likely word. A tap "after the line ended" points to the whole line.
- Words espeak-ng **sounded out from spelling**, because they're not in its dictionary, are flagged. Those are the usual cause. Whether the WASM build can expose that flag is an open question for engineering; if it can't, compare against a dictionary word list instead.

*3. Propose and check a fix*
- Claude reads the report group, the flagged words and the phonemes. It proposes:
  - the intended pronunciation;
  - a list entry, or "needs a rewrite rule", with the reason;
  - "can't tell" when the word is ambiguous. That report is left for a person, with nothing guessed.
- **Automatic checks** on every proposed entry:
  - **Phoneme check:** run the entry through espeak-ng and confirm it produces the intended phonemes. Retry up to 3 times, then hand it to a person.
  - **Catalog check:** run every clue and correct response in the catalog through the rewrite with and without the change, and list every line whose spoken text changes. An entry that changes more lines than expected, such as a common English word, is flagged.
  - **Optional round-trip check:** generate the audio with Piper, transcribe it with Whisper run locally, and compare the transcript to the screen text. It catches spelled-out words and wrong numbers. It's unreliable for names, so it's a warning, never a blocker.
- Rewrite-rule fixes (the second kind) are proposed in the PR description with example lines, and left to a normal bug-fix task. The pipeline doesn't write rewrite code.

*4. Catalog scan (proactive)*
- The same reproduce step runs over the whole catalog. The output is a ranked list of words espeak-ng sounded out, with how many clues contain each one and an example clue.
- The top N (default 50) go through step 3 like reports do, in the same kind of PR.
- The catalog is local data under its rights decision ([clue catalog](../../docs/product-docs/features/clue-catalog/feature-brief.md)). Only words and short excerpts go to Claude, the same as clue rating sends category text.

*5. The fix PR*
- One local command, run by the admin as a Claude Code skill (`.claude/commands/`), runs steps 2 to 4 and opens a single PR to `develop`. The PR contains:
  - the new list entries;
  - a **test for each entry** (text → expected spoken text and phonemes), so later changes can't undo it;
  - the catalog diff summary;
  - **before and after audio** for each fix in the default voice (Norman), playable from the PR. Engineering decides where it's hosted: a CI artifact or files on the branch;
  - the report groups each entry answers.
- The admin listens, removes entries that sound wrong, and merges once CI is green. CI runs the list's tests like any other web test.

*6. Closing the loop*
- When a release containing an entry ships, the report groups it answers are **marked handled** automatically, using the app version on the reports.
- If the same text is reported again from a version that has the fix, the group **reopens** and is marked "fix didn't work".

**Where it runs:**
- In **Claude Code on the admin's computer**, under the admin's existing subscription. It doesn't use `ANTHROPIC_API_KEY`, so there's no API spend. An unattended GitHub Actions version (scheduled, API-billed) is out of scope until Wyatt approves the cost.
- espeak-ng, Piper, the catalog diff and Whisper all run locally or in CI at no cost.
- Reading production reports goes through the admin's existing access (the admin api routes from narrator-reports). It never uses owner-role database access.

**Process (decision needed):**
- List-only PRs skip the product brief → task spec → implementation flow, like a catalog data change. The conditions: only the list and its tests change, and the catalog diff and audio are attached.
- Anything that changes code (a rewrite rule, the pipeline itself) goes through the normal flow.
- If Wyatt agrees, [development-workflow.md](../../docs/system-docs/engineering/development-workflow.md) gets a short "Narrator list changes" section.

**Edge cases:**
- **The same word needs two pronunciations** ("Reading" the town vs "reading"): only when capitalization or a nearby word tells them apart reliably. Otherwise there's no entry, and it's noted in the PR.
- **A report blames a correct reading** (the host disagreed with a correct pronunciation, or tapped by mistake): the pipeline proposes "no change" with the reason, and the admin marks the report handled.
- **An entry that fixes one voice but sounds worse in another:** before and after audio is generated for all three voices when an entry was reported with a non-default voice.
- **A word in the screen text that the rewrite already changed** (a number, an abbreviation): entries match the rewritten text, so the list never fights the rewrite rules.
- **A report from an old app version** whose text the rewrite would now produce differently: the pipeline reproduces with the current rewrite. If the current version already reads it correctly, it proposes "already fixed".
- **The catalog changes** (a new season is loaded): the next scan picks up new words. Existing entries keep working.

**Success Criteria:**
- `SCHMEGETTES_SPOKEN` is served from the list with no change to what is heard; the existing Schmegettes tests pass unchanged.
- Adding a list entry needs no code change. Its test fails if the entry is removed.
- The rewrite with an empty list produces exactly what it produces today for every catalog line (the catalog diff is empty).
- On 10 sample bad readings, the command opens one PR. For each word it can fix, the PR has a list entry, a test, a passing phoneme check, a catalog diff and before and after audio. For each word it can't fix, it shows "needs a rule", "can't tell" or "no change", with the reason.
- The catalog scan prints the ranked list of sounded-out words in under 10 minutes on the admin's laptop.
- A run uses no paid API key.
- Handled and reopened states change correctly when a release with an entry ships and when a newer version is reported again.

**Docs to update (in the implementation PR):**
- [narrator reports](../../docs/product-docs/features/narrator-reports/feature-brief.md), "Using the reports (admin)": fixes go through the pipeline and list, and handled is set automatically.
- [gameplay](../../docs/product-docs/features/gameplay/feature-brief.md), "Reads it like a host": mention the pronunciation list.
- The Narration row in [stack.md](../../docs/system-docs/engineering/stack.md).
- [operator-scripts.md](../../docs/system-docs/operations/operator-scripts.md): the new command.

**Out of scope:**
- Retraining or fine-tuning the Piper voices, or new voices
- Fixes that ship without a person listening
- An unattended scheduled run, or any API-billed run
- Writing rewrite-rule code automatically
- Rewriting clue text in the catalog
- A pronunciation list per voice (one list serves all three unless a test shows otherwise)
- An admin screen in the web app

[free tier only]: ../../docs/system-docs/engineering/stack.md
