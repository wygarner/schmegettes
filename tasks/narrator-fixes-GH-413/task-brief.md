---
task-type: improvement
task-title: "Narrator fixes: a pronunciation list and a semi-automatic fix pipeline"
---
# Narrator fixes: task spec

Product brief: [product-brief.md](./product-brief.md). It builds on GH-411 (narrator reports): the report list and the "mark handled" call come from GH-411's admin routes and `scripts/narrator-reports.mjs`. **Subtasks 1–4 don't depend on GH-411 and can merge first.** Subtask 5, the skill, needs GH-411 merged.

## Approach and decisions

- **List entries are respellings, not raw phonemes (v1).** A respelling ("poo-CHEE-nee") goes through the same espeak-ng path as every other word, so it needs no change to the Piper worker. That's how `SCHMEGETTES_SPOKEN` already works.
  - Phoneme injection would also work: map IPA through the voice's `phoneme_id_map` in `web/src/lib/piper/worker.ts`. But it would change the engine and its prosody across segment boundaries.
  - Revisit only if the phoneme check (below) fails for more than 1 in 5 proposed entries. That needs its own task.
- **The tooling runs in Bun from `web/`.** It loads the app's own `@diffusionstudio/piper-wasm` phonemizer (the same Emscripten build, called through `callMain`, as `worker.ts` does) and imports `web/src/lib/spokenText.ts` directly. The tools and the app therefore can't disagree about the text or the phonemes.
- **The catalog is read from a local export file, not the database.** Only the game server and the worker's import jobs touch the catalog (stack.md, Access patterns). The worker gets a new `export-clue-text` command that writes the local catalog's clue texts and responses to a git-ignored file, and the scan reads that file.
- **"Not in the dictionary" uses CMUdict.**
  - The phonemizer build doesn't expose espeak-ng's dictionary hits. So a word is a candidate when it's not in CMUdict (BSD-2-Clause), is alphabetic, and isn't an all-caps abbreviation of 4 letters or fewer.
  - CMUdict is downloaded by the tooling, pinned to a commit and checked by SHA-256, into `~/.cache/schmegettes/`. It's never committed and never shipped to players.
- **Audio for review is generated in CI** on every PR that changes the list, and uploaded as an artifact that includes an `index.html` with players. CI is reproducible, and the public repo's Actions minutes are free. The skill also plays the audio locally (`afplay`) during its run, so the admin hears each fix before the PR exists.
- **Claude runs only inside the Claude Code skill**, under the admin's subscription. No tool reads `ANTHROPIC_API_KEY`.
- **Handled and reopened states are decided by the skill, with no schema change.** Each list entry records the report groups it answers.
  - At the start of each run, the skill reads production's deployed commit (`GET /version` on the api). For every entry whose commit is an ancestor of it (`git merge-base --is-ancestor`), it calls GH-411's `handle` on that entry's groups.
  - An open group whose spoken text contains an entry's respelling, from an `appVersion` that already includes the entry, is shown as **"fix didn't work: {entry}"**.

## Subtasks

### 1. `web/`: the pronunciation list

- **`web/src/lib/pronunciations.json`** holds an array of entries:
  - `match` (string): a word or phrase, matched as whole words;
  - `say` (string): the respelling;
  - `caseSensitive` (boolean, default false);
  - `note` (string): why;
  - `example` (string): a phrase using it;
  - `expect` (string): the expected `spokenText(example)`;
  - `reports` (string[]): GH-411 group ids, optional;
  - `voices` (string[]): only when a fix was checked for specific voices, optional.
- The first entry is Schmegettes:
  - `match: "Schmegettes"`, `say: "Shmeg-gets"`;
  - the possessive forms keep working (`'s` and `'` suffixes carried over, as `brandName()` does today);
  - `SCHMEGETTES_SPOKEN` stays exported, read from the list, because tests import it.
- **`web/src/lib/spokenText.ts`:**
  - Applies the list last, after every existing rule, so entries match rewritten text.
  - Uses one regex built once at module load. Longer `match` values win; a case-insensitive entry and a case-sensitive one for the same word are resolved by case first.
  - Never changes text inside a word.
  - Validates the list at load in development: no duplicate `match` (per case), and nothing empty. In production a bad entry is skipped, never thrown.
- **`web/src/lib/pronunciations.test.ts`:**
  - For every entry, `spokenText(example) === expect`.
  - Removing an entry makes its test fail. The table is generated from the JSON, so an entry is never untested.
  - The existing Schmegettes tests in `spokenText.test.ts` pass unchanged.

### 2. `worker/`: `export-clue-text`

- `uv run python -m schmegettes_worker export-clue-text --out <path>` writes one JSON line per clue to a local file: `{id, clue_text, correct_response, season}`, from the local catalog.
- It uses the worker's existing owner connection, the same one `import-clues` and `rate-clues` use.
- It refuses unless `--out` is under `~/.cache/schmegettes/` or the repo's git-ignored `tmp/`, so the catalog never lands in a tracked path.
- Mise task: `clues:export-text`. It runs against the local stack only (no staging or production workflow).
- The clue rights decision is unchanged: the file is local and git-ignored ([clue catalog](../../docs/product-docs/features/clue-catalog/feature-brief.md)).

### 3. `web/scripts/narrator/`: the toolkit (Bun, TypeScript)

Shared module `phonemize.ts`:
- Loads `piper_phonemize.js`, `.wasm` and `.data` from `node_modules` with `locateFile`.
- `phonemize(texts[], voice)` batches lines into one `--input` JSON array per call and returns the phonemes and phoneme ids per line. The phonemes are read from the JSON lines `piper_phonemize` prints; confirm the field name in the build.
- `phonemizeWords(words[])` phonemizes each word alone.

Commands, all through one entry `bun web/scripts/narrator/cli.ts <command>` and one mise task `narrator`:

| Command | Does |
|---|---|
| `reproduce --spoken "<text>" [--offset ms --duration ms] [--voice norman]` | Prints each word with its phonemes and a CMUdict flag. With a tap position, it marks the likely words: phonemes are spread proportionally over the line, and it reports the word at the tap and its neighbours. |
| `check --say "<respelling>" --target "<IPA>"` | Phonemizes the respelling and compares it with the target after normalizing (stress marks, length marks and syllable dots removed). Passes on an exact match or an edit distance of at most 1 phoneme. Prints both. |
| `catalog-diff [--entry <match>]` | Runs every clue and response from the export file through `spokenText` with and without the working copy's list changes (via `git show HEAD:web/src/lib/pronunciations.json`) and prints, per changed entry, the number of lines changed and 5 examples. It flags an entry when it changes more than 3× as many lines as contain its `match` case-sensitively, or more than 500 lines. |
| `scan [--top 50]` | Over the export file, it ranks words that fail the CMUdict check by the number of clues containing them, with one example clue each. Ignores words already in the list. |
| `audio --entries <match,…> [--voices norman]` | For each entry, renders `example` before (list at `HEAD`) and after (working copy) to WAV with Piper. Uses `onnxruntime-web` in Bun. Voices download from the same pinned Hugging Face URLs and SHA-256 as `web/src/lib/piper/voices.ts` (imported, not copied) into `~/.cache/schmegettes/voices/`. Writes `index.html` with `<audio>` players. |

**Targets:**
- `scan` finishes on the full local catalog (about 400k clues) in under 10 minutes on an M-series laptop. Phonemize only the unique flagged words, in batches; the CMUdict check is a set lookup.
- `catalog-diff` finishes in under 2 minutes. It's text only, with no phonemes.

**Tests:** `web/scripts/narrator/*.test.ts` cover:
- normalization and edit distance in `check`;
- proportional word location;
- the flag rule in `catalog-diff`;
- CMUdict tokenization (apostrophes, hyphens, all-caps).

The WASM phonemizer gets one smoke test that phonemizes "hello", skipped when the build files are missing.

### 4. CI: `.github/workflows/narrator-audio.yml`

- **Trigger:** `pull_request` into `develop` with paths `web/src/lib/pronunciations.json`.
- **Steps:**
  1. Install with the repo's normal setup.
  2. Restore `~/.cache/schmegettes/voices` with `actions/cache`, keyed on the voices' SHA-256s.
  3. Run `bun web/scripts/narrator/cli.ts audio` for the entries added or changed against the PR base, in every voice listed in an entry's `voices`, else Norman.
  4. Run `check` for every changed entry that has a `target` in the PR description's table (optional; a warning only).
  5. Upload the folder as the artifact `narrator-audio`.
  6. Post or update one PR comment with the artifact link and the entry list, using `GITHUB_TOKEN` with `pull-requests: write`. This is a PR comment, not a task issue.
- The workflow is not a required check. It never runs `catalog-diff`, because the catalog isn't in CI.
- It passes `scripts/workflow-policy.mjs`: pinned actions and least-privilege permissions. Run its test.

### 5. The skill: `.claude/commands/fix-readings.md`

**Needs GH-411.** This is a Claude Code command the admin runs locally. Its steps:

1. **Close the loop.** Read production's api `/version` commit. For entries whose introducing commit is an ancestor of it, call `node scripts/narrator-reports.mjs --env production handle <groupId>` for their `reports`. Each command is shown to the admin before it runs.
2. **Collect.** `node scripts/narrator-reports.mjs --env production list --json`, plus `mise run narrator -- scan --top 50` when the admin asks for a catalog pass.
3. **For each group,** run `reproduce` and decide one of:
   - **entry**: write the `match`, `say`, `note`, `example`, `expect` and `reports`, and a target IPA;
   - **needs a rule**: give a pattern and examples;
   - **can't tell**;
   - **no change**: the reading is right;
   - **already fixed**: the current `spokenText` already differs from the report.

   Groups marked "fix didn't work" get a new proposal that names the old entry.
4. **For each entry:** run `check`, up to 3 respelling tries, then mark it "can't tell". Then run `catalog-diff`. Drop or narrow (`caseSensitive`) any flagged entry.
5. **Play** before and after audio locally for every entry (`audio` then `afplay`). The admin keeps or drops each one.
6. **Open the PR.**
   - Branch `narrator-list/{yyyy-mm-dd}` from `origin/develop`, in a worktree, never in the main checkout.
   - Commit the list changes only.
   - Title `[Narrator list] {n} pronunciations`.
   - The body has a table of `match → say`, target IPA, check result, catalog-diff counts and report groups, plus the "needs a rule", "can't tell", "no change" and "already fixed" lists, each with a reason.
   - Rewrite-rule proposals are written in the PR body only. The skill never edits `spokenText.ts` rules.
7. **Mark handled** right away the groups decided as **no change** or **already fixed**, after the admin confirms. Entries are handled later by step 1, once deployed.

**Guardrails written into the skill:**
- It changes only `pronunciations.json`.
- It never merges.
- It never creates or edits issues.
- It never reads `worker/.env` or prints tokens.
- Only words and short excerpts of a clue go into the conversation, as clue rating does.

### 6. Optional round-trip check (cut if it slows the task)

`audio --asr` transcribes each "after" WAV with `whisper-cli` (whisper.cpp) when it's on `PATH`, and prints the transcript next to the example. It's a warning only and never a blocker. Without `whisper-cli` it prints "skipped".

### 7. Docs

See "Docs to update".

**List-only PRs skip the task flow** (decided by Wyatt Garner, 2026-12-02).
- **Which PRs:** a PR that changes only `web/src/lib/pronunciations.json` needs no product brief, task spec or issue.
- **What it must have:**
  - a branch `narrator-list/{yyyy-mm-dd}` from `develop`, into `develop`;
  - a title starting `[Narrator list]`;
  - the per-entry tests, which are generated, so CI covers them;
  - the catalog-diff counts and the check results in the body;
  - the `narrator-audio` artifact.
- **Still required:** green CI, and a human who listened merges it.
- **Anything else in the same PR** (a rewrite rule, the tooling) goes through the normal flow.

## Key files

| Subtask | Files |
|---|---|
| 1 | `web/src/lib/pronunciations.json`, `web/src/lib/spokenText.ts`, `web/src/lib/pronunciations.test.ts`, `web/src/lib/spokenText.test.ts` (unchanged, must pass) |
| 2 | `worker/src/schmegettes_worker/__main__.py`, `worker/src/schmegettes_worker/clue_export.py`, `worker/tests/test_clue_export.py`, `mise.toml`, `.gitignore` (`tmp/`) |
| 3 | `web/scripts/narrator/{cli,phonemize,cmudict,reproduce,check,catalogDiff,scan,audio}.ts` + tests, `mise.toml` |
| 4 | `.github/workflows/narrator-audio.yml` |
| 5 | `.claude/commands/fix-readings.md` |
| 6 | `web/scripts/narrator/audio.ts` |

## Contracts preserved

- No change to `shared/`, the database, the api, the game server or the Piper worker.
- `spokenText`'s output changes only through list entries. Moving Schmegettes into the list changes nothing audible.
- GH-411's REST routes are used as specified there.

## Success criteria

- `SCHMEGETTES_SPOKEN` comes from the list, and every existing `spokenText` and narrator test passes unchanged.
- With the list holding only the Schmegettes entry, `catalog-diff` against today's `spokenText` reports **0 changed lines**.
- Adding an entry needs no code change, and its generated test fails if `expect` is wrong.
- `scan` ranks flagged words on the full local catalog in under 10 minutes. `catalog-diff` finishes in under 2.
- `check` passes for a correct respelling ("poo-CHEE-nee" against `puːtʃˈiːni`) and fails for a wrong one.
- On a PR that changes the list, the `narrator-audio` workflow uploads the before and after WAVs with `index.html`, and comments the link once (updated on later pushes).
- `/fix-readings` on 10 seeded local reports opens one PR in a worktree: entries pass `check` and `catalog-diff`; the other groups are listed with reasons; nothing outside `pronunciations.json` changes.
- No tool or workflow reads `ANTHROPIC_API_KEY`.

## Test plan

| Package | Tests | Command |
|---|---|---|
| web | `pronunciations.test.ts` (generated per entry; precedence; whole word; case); existing `spokenText.test.ts` and `narrator.test.ts` | `mise run test:web -- src/lib/pronunciations.test.ts src/lib/spokenText.test.ts src/lib/narrator.test.ts` |
| web scripts | `web/scripts/narrator/*.test.ts` (subtask 3) | `mise run test:web -- scripts/narrator/` (add the folder to the web test include if needed) |
| worker | `test_clue_export.py`: writes JSON lines; refuses a tracked path; the line shape | `mise run test:worker -- tests/test_clue_export.py` |
| workflows | `workflow-policy` test with the new workflow | `node --test scripts/workflow-policy.test.mjs` |
| skill | Manual run on the local stack with 10 seeded reports (GH-411's `report_narration` called as a seeded host); evidence in the PR | — |

## Database migration plan

None.

## Logging requirements

- No server logs change.
- The CLI prints to the terminal only. It never prints tokens; it prints clue excerpts only for the admin's local run.
- The CI workflow prints entry `match` and `say` values and artifact paths, never clue text: CI has no catalog.

## Docs to update

- [narrator reports feature brief](../../docs/product-docs/features/narrator-reports/feature-brief.md), "Using the reports (admin)": fixes go through `/fix-readings` and the list, and groups are marked handled once a fix is deployed.
- [gameplay feature brief](../../docs/product-docs/features/gameplay/feature-brief.md), "Reads it like a host": names and words are tuned through the pronunciation list.
- [stack.md](../../docs/system-docs/engineering/stack.md), Narration row: the list; the tooling in Bun; CMUdict as a dev-only download, not shipped.
- [operator-scripts.md](../../docs/system-docs/operations/operator-scripts.md): `mise run narrator`, `clues:export-text`, `/fix-readings`.
- [testing-strategy.md](../../docs/system-docs/engineering/testing-strategy.md): the `narrator-audio` workflow (not required).
- [development-workflow.md](../../docs/system-docs/engineering/development-workflow.md): a short "Narrator list changes" section with the exception above (approved 2026-12-02). Also note in [branch-strategy.md](../../docs/system-docs/engineering/branch-strategy.md) the `narrator-list/` branch prefix.

## Branch
`technical-improvement/GH-413-narrator-fixes`, from and into `develop`. Subtask 5 waits for GH-411 to merge.
