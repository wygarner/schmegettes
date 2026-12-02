import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { RoomState } from "../lib/room";
import { type Recognizer, setRecognizerFactory } from "../lib/speech";
import { ANSWER_QUIET_MS } from "./timing";
import { useAnswerCapture } from "./useAnswerCapture";

afterEach(() => {
  setRecognizerFactory(null);
  vi.useRealTimers();
});

/** Recognizers in the order they were made; each starts at once. */
function recognizers() {
  const made: Recognizer[] = [];
  setRecognizerFactory(() => {
    const rec: Recognizer = { start: () => rec.onStart?.(), stop: () => {}, abort: () => {} };
    made.push(rec);
    return rec;
  });
  return made;
}

const room = (phase: string, clueId?: string, answeringUserId?: string) =>
  ({ phase, activeClue: clueId ? { clueId } : undefined, answeringUserId }) as unknown as RoomState;

test("a Daily Double after an answer held for the buzz listens, and doesn't resend it", () => {
  const made = recognizers();
  const sent: { type: string; clueId?: string; answer?: string; status?: string }[] = [];
  const { result, rerender } = renderHook(({ s }) => useAnswerCapture(s, "me", (m) => sent.push(m)), {
    initialProps: { s: room("buzzing_open", "c1") },
  });

  // The answer ends before the server says this player won the buzz: it's held, then sent.
  result.current.begin("c1");
  made[0]?.onFinal?.("my answer", []);
  rerender({ s: room("answering", "c1", "me") });
  expect(sent.filter((m) => m.type === "submit_answer")).toEqual([
    expect.objectContaining({ clueId: "c1", answer: "my answer" }),
  ]);

  rerender({ s: room("board") });
  sent.length = 0;

  // A Daily Double: no buzz. The phone listens for a new answer.
  rerender({ s: room("answering", "dd", "me") });
  expect(sent.filter((m) => m.type === "submit_answer")).toEqual([]);
  expect(made).toHaveLength(2);
  expect(sent).toEqual([{ type: "answer_status", clueId: "dd", status: "listening" }]);
});

/** This player won the buzz and is answering clue c1; returns its recognizer's stop spy. */
function answering() {
  vi.useFakeTimers();
  const made = recognizers();
  const { result, rerender } = renderHook(({ s }) => useAnswerCapture(s, "me", () => {}), {
    initialProps: { s: room("buzzing_open", "c1") },
  });
  result.current.begin("c1");
  rerender({ s: room("answering", "c1", "me") });
  const rec = made[0];
  if (!rec) throw new Error("no recognizer");
  const stop = vi.fn();
  rec.stop = stop;
  const say = (text: string) => act(() => rec.onInterim?.(text));
  return { stop, say };
}

test("the same words sent again aren't new: quiet ends the answer", () => {
  const { stop, say } = answering();
  say("paris");
  // The browser resends the same transcript every 300 ms (Safari, listening continuously).
  for (let i = 0; i < 4; i++) {
    vi.advanceTimersByTime(300);
    say("paris");
  }
  expect(stop).not.toHaveBeenCalled();
  vi.advanceTimersByTime(ANSWER_QUIET_MS - 1200); // ANSWER_QUIET_MS after "paris" first came
  expect(stop).toHaveBeenCalledTimes(1);
});

test("new words within the quiet keep it listening", () => {
  const { stop, say } = answering();
  say("paris");
  vi.advanceTimersByTime(ANSWER_QUIET_MS - 100);
  say("paris france");
  vi.advanceTimersByTime(ANSWER_QUIET_MS - 100);
  expect(stop).not.toHaveBeenCalled();
  vi.advanceTimersByTime(100);
  expect(stop).toHaveBeenCalledTimes(1);
});
