import { renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { RoomState } from "../lib/room";
import { type Recognizer, setRecognizerFactory } from "../lib/speech";
import { useAnswerCapture } from "./useAnswerCapture";

afterEach(() => setRecognizerFactory(null));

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
