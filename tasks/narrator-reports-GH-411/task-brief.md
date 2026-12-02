---
task-type: new-feature
task-title: "Narrator reports: the host reports a bad reading with one tap"
---
# Narrator reports: task spec

Product brief: [product-brief.md](./product-brief.md). Durable docs: [feature brief](../../docs/product-docs/features/narrator-reports/feature-brief.md) and [interaction design](../../docs/product-docs/features/narrator-reports/interaction-design.md).

## Approach

The host device already knows everything a report needs at the moment a line plays: the board clue, the screen text, the text Piper was given (`spokenText`), the voice, and when the line started. The work:

- **Recording a report:** the host device posts it to a new **api** route, which calls a `security definer` database function that checks the caller is that game's host. The **game server is not touched**, so a report can't change game state or timing.
- **Identifying the line:** a line is its **board clue id** (the protocol's `clueId`, which is `public.board_clues.id`) plus a **line kind**. The database derives the game and the catalog clue from the board clue, and a unique key `(board_clue_id, kind)` makes "one report per line per game" structural.
- **Admin review:** two concealed admin routes (list grouped, mark handled), plus `scripts/narrator-reports.mjs`, following `scripts/staff-access.mjs`.
- **Retention:** a daily `pg_cron` job deletes reports older than 1 year, as guest cleanup does.

### Line kinds

Line kinds come from the existing `Speech.key` prefixes in `web/src/game/HostGame.tsx` (`currentSpeech`):

| `Speech.key` prefix | Line | `kind` |
|---|---|---|
| `read:` | The clue, including a Daily Double's "For 1000, here's the clue." prefix | `clue` |
| `final:` | The Final clue | `clue` |
| `response:` | "Correct, … is the right answer." / "Sorry, we were looking for …" / "The correct response is …" | `correct_response` |
| `dd:` | "It's a Daily Double." | `daily_double` |
| `category:` | "The Final Schmegettes category is: …" | `final_category` |

The Final's category and clue share a board clue id but differ in kind. A re-read after a pause or resume has the same board clue and kind, so it's deduplicated.

## Subtasks

### 1. `shared/`: REST contract (additive)

`shared/openapi.yaml`:

- **`POST /v1/narrator-reports`**: any signed-in user. The database refuses anyone but the game's host.
  - Body `NarratorReportInput`:
    - `clueId` (uuid, the board clue)
    - `kind` (enum `clue | correct_response | daily_double | final_category`)
    - `screenText` (string, 1–1000)
    - `spokenText` (string, 1–1000)
    - `voice` (enum `norman | kristin | john`)
    - `offsetMs` (integer ≥ 0, from the line's first audio to the tap)
    - `durationMs` (integer ≥ 0, nullable; set once the line has ended)
    - `afterEnd` (boolean)
    - `appVersion` (string, 1–64; the web build's `__COMMIT__`)
  - Responses:
    - `204`: saved, including a duplicate, which is silently ignored.
    - `400 invalid-report`: the body fails validation.
    - `404 not-found`: an unknown clue, a clue from a game the caller didn't host, or a game too old (see 2). These look the same, so nothing leaks.
    - `429`.
- **`GET /v1/admin/narrator-reports?status=open|handled|all&limit=1..200`** (default `open`, 50). Returns an array of `NarratorReportGroup`:
  - `groupId`: hex sha256 of `spokenText`
  - `spokenText`
  - `screenTexts`: distinct, at most 3
  - `count`
  - `voices`: `[{voice, count}]`
  - `kinds`: distinct
  - `taps`: `[{offsetMs, durationMs, afterEnd}]`, at most 20, newest first
  - `catalogClueIds`: distinct, at most 10
  - `appVersions`: distinct, at most 5
  - `firstAt`, `lastAt`
  - `handledAt`: null if any report in the group is open

  Sorted by `count` desc, then `lastAt` desc.
- **`POST /v1/admin/narrator-reports/{groupId}/handled`**: marks every open report with that spoken text handled. Returns `{handled: n}`. An unknown group gets `404 not-found`.

Then run `mise run gen` and commit the generated TS and Go.

**Contracts preserved:**
- No WebSocket protocol change, no job change, no domain enum change. The voice and kind enums are REST-only.
- Admin routes follow the concealment rule: a non-admin gets the unknown-path 404.

### 2. `supabase/`: migration `supabase migration new narrator_reports`

New objects only, so it's compatible with the code already running.

- **Table `private.narrator_reports`:**
  - `id uuid pk default gen_random_uuid()`
  - `game_id uuid not null references public.games (id) on delete cascade`
  - `board_clue_id uuid not null references public.board_clues (id) on delete cascade`
  - `clue_id uuid not null references public.clues (id)` (the catalog clue, derived)
  - `kind text not null check (kind in ('clue','correct_response','daily_double','final_category'))`
  - `screen_text text not null check (char_length(screen_text) between 1 and 1000)`
  - `spoken_text text not null check (char_length(spoken_text) between 1 and 1000)`
  - `spoken_hash text generated always as (encode(sha256(convert_to(spoken_text, 'UTF8')), 'hex')) stored`
  - `voice text not null check (voice in ('norman','kristin','john'))`
  - `offset_ms integer not null check (offset_ms >= 0)`
  - `duration_ms integer check (duration_ms >= 0)`
  - `after_end boolean not null`
  - `app_version text not null check (char_length(app_version) between 1 and 64)`
  - `reporter_id uuid references public.profiles (user_id) on delete set null`
  - `created_at timestamptz not null default now()`
  - `handled_at timestamptz`, `handled_by uuid`
  - `unique (board_clue_id, kind)`
- **Indexes:** `(spoken_hash) where handled_at is null`, and `(created_at)`.
- **RLS and grants:** RLS enabled with **no policies**, and `revoke all … from public, anon, authenticated, app_service, game_engine`. Every access goes through the functions below (the `private.notices` / staff-access pattern).
- **`private.report_narration(p_board_clue uuid, p_kind text, p_screen text, p_spoken text, p_voice text, p_offset integer, p_duration integer, p_after_end boolean, p_version text) returns boolean`**
  - `security definer`, `set search_path = ''`.
  - Joins `board_clues` → `games`. Raises `no_data_found` unless all of these hold:
    - `games.host_user_id = auth.uid()`;
    - `private.user_is_host(auth.uid())`;
    - the game is `in_progress`, or ended (`finished_at`, set for finished and abandoned games) less than 15 minutes ago.
  - Inserts with `on conflict (board_clue_id, kind) do nothing`. Returns whether a row was inserted.
  - `revoke all from public`; `grant execute to authenticated`.
- **`private.admin_narrator_reports(p_status text, p_limit integer)`** and **`private.admin_handle_narrator_reports(p_group text) returns integer`**
  - Both `security definer`, and both call `perform private.require_admin()` first.
  - Grouping is by `spoken_hash`, in the shape of the contract above.
  - `p_status` is checked (`open|handled|all`), and `p_limit` is 1–200 (`22023` otherwise).
  - Handling sets `handled_at = now(), handled_by = auth.uid()` on open rows of the group. If there are none, it raises `no_data_found`.
  - `grant execute to authenticated`.
  - No audit row: reports aren't security events.
- **Retention:** `private.delete_old_narrator_reports()` deletes rows with `created_at < now() - interval '1 year'`. No app role can run it. Schedule it with `cron.schedule('delete-old-narrator-reports', '37 4 * * *', …)`, after guest cleanup at 04:17.

**pgTAP test `supabase/tests/narrator_reports.test.sql`:**
- The host of an in-progress game can report a line, and a second call returns false with one row stored.
- These callers get `no_data_found`:
  - a host reporting another host's game;
  - a contestant in the game;
  - a guest;
  - a host reporting a game finished more than 15 minutes ago.
- `authenticated` can't `select`, `insert` or `update` the table directly.
- `private.admin_narrator_reports` raises for non-admins, and groups and counts correctly for the admin (two games, the same spoken text → one group, count 2).
- `admin_handle_narrator_reports` marks a group handled, and that group leaves the `open` list.
- Deleting the reporter's account sets `reporter_id` to null and keeps the row.
- `private.delete_old_narrator_reports()` deletes a row backdated 366 days and keeps one at 364.
- The cron job exists.

### 3. `api/`: `api/internal/narratorreports`

The handler and store follow `api/internal/notices`, with data access through `db.AsUser`.

- **`Report`:**
  - Validates the body to the contract limits (rune counts, enums, non-negative numbers). Any failure gets `400 invalid-report`.
  - Calls `private.report_narration`. `no_data_found` (SQLSTATE `P0002`) gets the shared not-found response.
  - Answers `204` whether or not the row was new.
- **`List` and `Handle`:** call the admin functions. A raised `require_admin` maps to the concealed 404, as the other admin handlers do.
- **Rate limit:** add a `narratorReport` limiter, `ratelimit.New("narrator-report", 30, 10)`, and `"POST /v1/narrator-reports": "narrator-report"` in `routeGroups`. Wire it into `limits.group`. A full game has about 70 lines, so this allows reporting every line and stops floods.
- Wire the routes in `api/cmd/api/routes.go` and the handler in `main.go`.

### 4. `web/`

**`web/src/lib/narrator.ts`:**
- `narrate(text, onStart?)`. Call `onStart({ spokenText: line, voice: id, startedAt: performance.now() })` when the first piece actually starts playing (right after `play(first, 0)`), so a skipped or blocked line never calls it.
- In E2E mode (`e2eActive()`), call `onStart` synchronously before returning `"ended"`, so the E2E suite can report.

**`web/src/lib/narratorReports.ts`** (new):
- `reportNarration(input)`: posts with the typed `api` client.
- On a network error or a 5xx it retries with backoff (1 s, 2 s, 4 s, 8 s, 15 s) until 30 s have passed since the tap, then gives up.
- A 4xx is not retried.
- Failure is reported once with `track("narrator_report_failed", { kind, voice, reason })`, where `reason` is `network` or `http_<status>`. No text goes to Faro.
- A successful report sends `track("narrator_reported", { kind, voice })`.

**`web/src/game/HostGame.tsx`:**
- Add `kind` to `Speech`, set per the table above.
- Keep a `heard` state for the current `speechKey`: `{ key, kind, clueId, screenText, spokenText, voice, startedAt, endedAt?, reported }`.
  - `say()` passes `onStart` to set it, and sets `endedAt` when `narrate` resolves `"ended"`.
  - When `speechKey` changes, `heard` resets, so the icon disappears with the line's screen. The correct-response screen has its own key, so it never reports the clue.
- `report()` computes:
  - `offsetMs = min(now, endedAt ?? now) - startedAt` (a tap after the end records the full duration);
  - `durationMs = endedAt ? endedAt - startedAt : null`;
  - `afterEnd = Boolean(endedAt)`.

  It marks `reported` before sending (optimistic), then calls `reportNarration`.
- The **screen text** is the line before `spokenText`: `speech.text`. For the clue kind that includes the Daily Double prefix, which is what was spoken.
- Pass a `report` prop (`{ state: "playing" | "heard" | "reported", onReport }` or `undefined`) to `ClueView`, `DailyDoubleStage` and `FinalStage`.

**`web/src/game/ReportReading.tsx`** (new), used in each of those views' `StageHeader right` slot:
- **`playing`:** the existing `Meter` plus a flag icon.
- **`heard`:** the flag alone.
- **`reported`:** a teal check and "Reported" in `FAINT`, with a 0.15 s cross-fade (none with `prefers-reduced-motion`).
- The button is an `ActionIcon` (or a styled `button`) with a hit area of at least 44 × 44 px; it may overflow the header's line box with negative margins. It has `aria-label="Report this reading"` and the same title as tooltip.
- Taps while `reported`, or within the cross-fade, do nothing.
- `onPointerDown` stops propagation, so a tap can never reach the board or the host's buzzer.
- Undefined `report` renders exactly what renders today: the `Meter` while speaking in `ClueView`, and nothing elsewhere.

**Where the icon never appears:** during the pick reveal (no speech), on the board, the Double interstitial, the lobby voice sample (`NarratorVoicePicker` doesn't pass `onStart`), and for a skipped line (`onStart` never fires).

### 5. `scripts/`

**`scripts/narrator-reports.mjs`** follows `scripts/staff-access.mjs`: the same `--env`, sign-in prompt and config loading. Move the shared helpers (the sign-in prompt, Supabase sign-in, the api request) out of `staff-access.mjs` into `scripts/admin-client.mjs`, and import them in both scripts; don't copy them. `staff-access.test.mjs` must still pass.

- `list [--status open|handled|all] [--limit 50]` prints a table:
  - count;
  - kinds;
  - voices (`Norman×3 Kristin`);
  - the spoken text, cut to 70 characters;
  - the last date;
  - the screen text on its own indented line when it differs;
  - tap positions as `2.4/5.1 s` or `after end`;
  - the group id.
- `--json` prints the raw JSON.
- `handle <groupId>` marks a group handled.
- Add a mise task `narrator:reports` (`node scripts/narrator-reports.mjs`).

### 6. Docs

See "Docs to update".

## Key files

| Subtask | Files |
|---|---|
| 1 | `shared/openapi.yaml`, generated `shared/generated/ts/*`, `api/internal/contracts/*` |
| 2 | `supabase/migrations/{timestamp}_narrator_reports.sql`, `supabase/tests/narrator_reports.test.sql` |
| 3 | `api/internal/narratorreports/{handler,store}.go` + tests, `api/cmd/api/routes.go`, `api/cmd/api/main.go`, `api/cmd/api/limits_test.go` |
| 4 | `web/src/lib/narrator.ts`, `web/src/lib/narratorReports.ts`, `web/src/game/HostGame.tsx`, `web/src/game/ReportReading.tsx`, `web/src/game/DailyDoubleStage.tsx`, `web/src/game/FinalStage.tsx` |
| 5 | `scripts/narrator-reports.mjs`, `scripts/narrator-reports.test.mjs`, `scripts/admin-client.mjs`, `scripts/staff-access.mjs`, `mise.toml` |
| E2E | `e2e/tests/critical-path.spec.ts` |

## Success criteria

- Tapping the icon during each line kind saves one row holding every field. `spoken_text` equals `spokenText(screenText)` for that line.
- A second tap, a re-read after a pause, or a reload followed by another tap on the same line leaves one row.
- No icon during the reveal, on the board, for a skipped line, or in the lobby sample. The icon disappears when its line's screen goes away. On the correct-response screen it reports `correct_response`, never the clue.
- A report changes no game timing and sends nothing on the game socket. Existing gameplay tests pass unchanged.
- With the api unreachable:
  - the check still shows;
  - retries stop by 30 s;
  - one `narrator_report_failed` event is sent;
  - nothing appears on the TV.
- Only the game's host can report, and only while the game is in progress or within 15 minutes of its end. Nobody but the admin can read reports. Both are proven in pgTAP.
- `mise run narrator:reports -- --env local list` shows grouped, ranked reports, and `handle` removes a group from the open list.
- Rows older than 1 year are deleted daily.

## Test plan

| Package | Tests | Command |
|---|---|---|
| shared | Regenerate and commit; CI checks the generated code is current and runs the schema tests | `mise run gen` |
| supabase | `narrator_reports.test.sql` (cases in subtask 2) | `mise run db:test` |
| api | `narratorreports` handler tests: each 400 case, 204 for new and duplicate, P0002 → 404, admin list and handle, the concealed 404 for non-admins, responses validated against the 3.0 spec; `limits_test.go`: `POST /v1/narrator-reports` maps to `narrator-report` | `mise run test:api -- ./internal/narratorreports/... ./cmd/api/...` |
| web | `narrator.test.ts`: `onStart` fires once on first playback, never on skip or timeout, and synchronously in E2E mode. `narratorReports.test.ts` (fake timers): retry schedule, stops at 30 s, no retry on 4xx, one failure event. `ReportReading.test.tsx`: three states, aria-label, a second tap is a no-op, reduced motion. `HostGame.test.tsx`: no icon during the reveal or a skipped line; correct kind per screen; the response screen reports `correct_response`; a tap sends no socket message | `mise run test:web -- src/lib/narrator.test.ts src/lib/narratorReports.test.ts src/game/ReportReading.test.tsx src/game/HostGame.test.tsx` |
| scripts | `narrator-reports.test.mjs`: arg parsing, request building, table formatting; `staff-access.test.mjs` unchanged and passing | `node --test scripts/narrator-reports.test.mjs scripts/staff-access.test.mjs` |
| E2E | In `critical-path.spec.ts`, while buzzing is open, the host taps "Report this reading" and sees "Reported", and the clue's verdict proceeds normally. Runs in CI's E2E workflow | `mise run test:e2e` (CI) |

Agent QA on the local stack per [agent-qa.md](../../docs/system-docs/quality/agent-qa.md): an iPhone-landscape-sized host, with screenshots of the three icon states, and a check that the tap target doesn't overlap the host's buzzer when the host plays.

## Database migration plan

- File: `supabase migration new narrator_reports`. Contents: the table, indexes, RLS, revokes, the four functions and the cron schedule (subtask 2).
- Only new objects: no existing table, function or grant changes, so the running api, game and web are unaffected before deploy.
- `pg_cron` is already enabled (guest cleanup).
- Test: `supabase/tests/narrator_reports.test.sql`.

## Logging requirements

- **api, `info` `narrator reported`:** `board_clue_id`, `kind`, `voice`, `inserted` (bool), `user_id`, `request_id`. Never the screen or spoken text: clue text stays out of logs.
- **api, `info` `narrator reports handled`:** `group_id`, `count`, `user_id`, `request_id`.
- Validation failures and not-found answers are not logged above `debug`. Rate limiting uses the existing `rate limited` line.
- **web (Faro):**
  - `narrator_reported`: `{kind, voice}`.
  - `narrator_report_failed`: `{kind, voice, reason}`.
  - No text, ids or tokens.
- No tokens, emails or answers are logged anywhere. Add both api lines to `logging-conventions.md` §3 (gameplay events table).

## Docs to update

- `docs/product-docs/features/narrator-reports/feature-brief.md` and `interaction-design.md`: remove "Not yet implemented". The admin command is `mise run narrator:reports`.
- `docs/product-docs/features/gameplay/feature-brief.md`: remove "Not yet implemented" from the report line.
- `docs/product-docs/architecture/design-system.md`, Stage: describe the report icon as built.
- `docs/system-docs/architecture/api-contract.md`: the new routes and `invalid-report`.
- `docs/system-docs/security/security-model.md`: the `narrator-report` rate-limit group, and the admin routes in the Admin row.
- `docs/system-docs/operations/data-retention.md`: a row for `private.narrator_reports` (1 year, `pg_cron` `delete-old-narrator-reports`, reporter set null on account deletion), and a short section under guest cleanup.
- `docs/system-docs/operations/operator-scripts.md`: `scripts/narrator-reports.mjs`.
- `docs/system-docs/operations/logging-conventions.md`: the two api lines.
- `docs/system-docs/architecture/data-and-isolation.md`: the new private table, if that doc lists tables.

## Branch
`new-feature/GH-411-narrator-reports`, from and into `develop`
