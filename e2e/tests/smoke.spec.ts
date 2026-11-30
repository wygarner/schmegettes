// The production smoke: QA Host and QA 1 sign in, make a room, and meet in its lobby. Run after a
// production deploy by .github/workflows/smoke-prod.yml, within the production rules in
// docs/system-docs/quality/agent-qa.md.
//
// It never presses Start, and it can't close the room (decided with Wyatt, 2026-11-30):
// - A started game writes history whatever happens next. Nothing closes a room with a game in it:
//   a host who leaves pauses it, and after 30 minutes the host-absence rule records it as
//   abandoned (game/internal/room/game.go, abandon), which shows in both accounts' My games.
// - The app has no "close room". A lobby closes 30 minutes after its host's device leaves
//   (game/internal/room/room.go, tick), or at once when its host creates another room. So the
//   smoke ends with both accounts out of the room, and QA Host's lobby closes by itself.
// Instead of a cleanup dry run, which needs an admin, the accounts themselves check that the run
// left no game in progress and no new game in their history.
//
// Opening the app and signing in makes a short-lived guest, as on any device; signing in merges it
// into the QA account and deletes it. QA 1 signs in before joining, so no guest is ever in a room.
import { type Browser, type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";

const HOST = { email: process.env.SMOKE_HOST_EMAIL ?? "", password: process.env.SMOKE_HOST_PASSWORD ?? "" };
const PLAYER = { email: process.env.SMOKE_PLAYER_EMAIL ?? "", password: process.env.SMOKE_PLAYER_PASSWORD ?? "" };
const configured = [HOST.email, HOST.password, PLAYER.email, PLAYER.password].every(Boolean);

const HOST_SIZE = { width: 844, height: 390 };
const PHONE_SIZE = { width: 390, height: 844 };

const contexts: BrowserContext[] = [];

async function open(browser: Browser, size: { width: number; height: number }, phone: boolean): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: size,
    hasTouch: true,
    isMobile: phone,
    permissions: ["microphone"],
  });
  contexts.push(ctx);
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "SCHMEGETTES" })).toBeVisible();
  return page;
}

/** Fills a field without `fill`, whose value Playwright writes into its step titles and errors. */
async function fillPrivately(field: Locator, value: string) {
  await field.evaluate((element, text) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(element, text);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
}

async function signIn(page: Page, account: { email: string; password: string }, who: string) {
  await page.getByRole("button", { name: "Sign in" }).click();
  const sheet = page.getByRole("dialog", { name: "Keep your games" });
  await fillPrivately(sheet.getByRole("textbox", { name: "Email" }), account.email);
  await fillPrivately(sheet.getByRole("textbox", { name: "Password" }), account.password);
  await sheet.getByRole("button", { name: "Sign in" }).click();
  const failed = sheet.getByText("That email and password don't match.");
  const outcome = await Promise.race([
    sheet.waitFor({ state: "hidden" }).then(() => "in" as const),
    failed.waitFor().then(() => "failed" as const),
  ]);
  if (outcome === "failed") throw new Error(`${who} can't sign in: check its SMOKE_* values.`);
  await expect(page.getByRole("link", { name: "Account" })).toBeVisible();
}

interface Standing {
  /** The room this account is in, if any. */
  room: { kind: string; code: string } | null;
  /** The finished and unfinished games in its My games. */
  games: number;
}

/** What the api tells Home about this account. */
async function standing(page: Page): Promise<Standing> {
  for (let attempt = 1; ; attempt++) {
    // Leave first, so an answer the current page is still waiting for isn't taken for this one.
    await page.goto("about:blank");
    const answer = (path: string) =>
      page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === path);
    const [room, games] = await Promise.all([answer("/v1/me/current-room"), answer("/v1/games"), page.goto("/")]);
    if ([room, games].some((r) => r.status() === 429) && attempt < 3) {
      await page.waitForTimeout(10_000); // the per-account read limit, after a run just before this one
      continue;
    }
    expect([200, 204]).toContain(room.status());
    expect(games.status()).toBe(200);
    const list: { stats?: { games: number } } = await games.json();
    if (list.stats === undefined) throw new Error("My games came without its stats");
    return { room: room.status() === 204 ? null : await room.json(), games: list.stats.games };
  }
}

// Even when a step fails, both devices leave, which starts the lobby's 30 minutes.
test.afterAll(async () => {
  await Promise.all(contexts.map((ctx) => ctx.close()));
});

test("the QA accounts sign in, make a room, and meet in the lobby", async ({ browser }) => {
  test.skip(!configured, "the SMOKE_* values are not set");

  // 1. Both accounts sign in, and neither is in a game.
  const host = await open(browser, HOST_SIZE, false);
  await signIn(host, HOST, "QA Host");
  const phone = await open(browser, PHONE_SIZE, true);
  await signIn(phone, PLAYER, "QA 1");
  const before = { host: await standing(host), phone: await standing(phone) };
  for (const account of [before.host, before.phone]) expect(account.room?.kind).not.toBe("game");

  // 2. QA Host creates a room (which replaces a lobby left by an earlier run).
  await host.getByRole("button", { name: "Host a game" }).click();
  const codeSheet = host.getByRole("dialog", { name: "Schmegettes is invite-only" });
  const nameSheet = host.getByRole("dialog", { name: "What's your name?" });
  await expect(codeSheet.or(nameSheet)).toBeVisible();
  if (await codeSheet.isVisible()) throw new Error("QA Host has no host access: see agent-qa.md, Accounts.");
  await nameSheet.getByRole("button", { name: "Create room" }).click();
  const region = host.getByRole("region", { name: "Room code" });
  await expect(region).toHaveText(/[A-Z0-9]/);
  const code = ((await region.textContent()) ?? "").replace(/\s/g, "");

  // 3. QA 1 joins by the code, as its account, and shows up on the host's screen.
  await phone.getByRole("textbox", { name: "Room code" }).fill(code);
  await phone.getByRole("button", { name: "Join", exact: true }).click();
  await expect(phone.getByRole("textbox", { name: "What's your name?" })).not.toBeEmpty();
  await phone.getByRole("button", { name: "Join", exact: true }).click();
  await expect(phone.getByRole("heading", { name: /^You're in, / })).toBeVisible();
  await expect(host.getByRole("button", { name: "Show players (1 of 6)" })).toBeVisible();

  // 4. QA 1 gives its seat up; the host goes Home.
  await phone.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(host.getByRole("button", { name: "Show players (0 of 6)" })).toBeVisible();
  await host.getByRole("button", { name: "Home", exact: true }).click();
  await expect(host.getByRole("heading", { name: "SCHMEGETTES" })).toBeVisible();

  // 5. All that's left is QA Host's lobby, which closes by itself. No game, and no history.
  const after = { host: await standing(host), phone: await standing(phone) };
  expect(after.host.room).toMatchObject({ kind: "lobby", code });
  expect(after.phone.room?.code).not.toBe(code);
  expect(after.host.games).toBe(before.host.games);
  expect(after.phone.games).toBe(before.phone.games);
});
