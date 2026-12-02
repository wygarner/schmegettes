import { expect, test } from "vitest";
import { BUZZ_WINDOW_MS, clueBuzzWindowMs, ddBuzzWindowMs } from "./timing";

test("a Daily Double's buzz window is twice the game's", () => {
  expect(ddBuzzWindowMs({})).toBe(2 * BUZZ_WINDOW_MS);
  expect(ddBuzzWindowMs({ buzzWindowMs: 5000 })).toBe(10000);
  expect(clueBuzzWindowMs({ buzzWindowMs: 9000, activeClue: { dailyDouble: true } })).toBe(18000);
  expect(clueBuzzWindowMs({ buzzWindowMs: 9000, activeClue: {} })).toBe(9000);
  expect(clueBuzzWindowMs({})).toBe(BUZZ_WINDOW_MS);
});
