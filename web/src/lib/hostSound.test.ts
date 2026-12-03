import { beforeEach, describe, expect, test, vi } from "vitest";
import { track } from "./faro";
import { createHostSound, type HostSound } from "./hostSound";
import type { OutputHealth } from "./piper/audio";

vi.mock("./faro", () => ({ track: vi.fn() }));
const tracked = vi.mocked(track);
beforeEach(() => tracked.mockClear());

type Listener = () => void;

function fakeTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener: (type: string, fn: Listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(fn);
    },
    removeEventListener: (type: string, fn: Listener) => listeners.get(type)?.delete(fn),
    fire: (type: string) => {
      for (const fn of listeners.get(type) ?? []) fn();
    },
  };
}

/** An AudioContext whose resume() succeeds or not, as the test says. */
function fakeContext(state: string, resumes: boolean) {
  const target = fakeTarget();
  const ctx = {
    state,
    resume: vi.fn(async () => {
      if (resumes) ctx.state = "running";
    }),
    ...target,
  };
  return ctx;
}

function harness(ctxState: string, resumes: boolean) {
  const doc = { visibilityState: "visible" as DocumentVisibilityState, ...fakeTarget() };
  const win = fakeTarget();
  let ctx = fakeContext(ctxState, resumes);
  const sent: boolean[] = [];
  const blocked: boolean[] = [];
  const calls: string[] = [];
  const changeListeners = new Set<(c: AudioContext | null) => void>();
  // What outputHealth finds when the context is running; "suspended" when it isn't.
  const h = {
    doc,
    win,
    get ctx() {
      return ctx;
    },
    sent,
    blocked,
    calls,
    whenRunning: "ok" as OutputHealth,
    recreated: [] as ReturnType<typeof fakeContext>[],
    nextResumes: true,
    duringHealth: undefined as undefined | (() => void),
    sound: undefined as unknown as HostSound,
  };
  h.sound = createHostSound({
    context: () => ctx as unknown as AudioContext,
    restore: () => {
      calls.push("restore");
      void ctx.resume();
    },
    health: async (c) => {
      calls.push("health");
      h.duringHealth?.();
      return (c.state as string) === "running" ? h.whenRunning : "suspended";
    },
    recreate: () => {
      calls.push("recreate");
      ctx = fakeContext("suspended", h.nextResumes);
      void ctx.resume();
      h.recreated.push(ctx);
      for (const fn of changeListeners) fn(ctx as unknown as AudioContext);
      return ctx as unknown as AudioContext;
    },
    onContextChange: (fn) => {
      changeListeners.add(fn);
      return () => changeListeners.delete(fn);
    },
    bridge: () => false,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
    send: (on) => sent.push(on),
    onBlocked: (b) => blocked.push(b),
    waitMs: 5,
  });
  return h;
}

const settle = () => new Promise((r) => setTimeout(r, 20));

describe("host sound", () => {
  test("running sound reports on and shows nothing", async () => {
    const h = harness("running", true);
    h.sound.start();
    await settle();
    expect(h.sent).toEqual([true]);
    expect(h.blocked).toEqual([]);
  });

  test("hiding the page reports off at once; coming back with sound reports on", async () => {
    const h = harness("running", true);
    h.sound.start();
    await settle();
    h.doc.visibilityState = "hidden";
    h.ctx.state = "suspended";
    h.doc.fire("visibilitychange");
    await settle();
    expect(h.sent).toEqual([true, false]);
    h.doc.visibilityState = "visible";
    h.doc.fire("visibilitychange");
    await settle();
    expect(h.ctx.resume).toHaveBeenCalled();
    expect(h.sent).toEqual([true, false, true]);
    expect(h.blocked).toEqual([]);
  });

  test("coming back when the browser won't resume asks for a tap, and the tap brings sound back", async () => {
    const h = harness("running", false);
    h.sound.start();
    await settle();
    h.ctx.state = "suspended";
    h.doc.visibilityState = "hidden";
    h.doc.fire("visibilitychange");
    h.doc.visibilityState = "visible";
    h.win.fire("pageshow");
    await settle();
    expect(h.blocked).toEqual([true]);
    expect(h.sent).toEqual([true, false]);

    h.ctx.resume.mockImplementation(async () => {
      h.ctx.state = "running";
    });
    await expect(h.sound.tap()).resolves.toBe(true);
    expect(h.blocked).toEqual([true, false]);
    expect(h.sent).toEqual([true, false, true]);
  });

  test("a tap that doesn't resume keeps the overlay", async () => {
    const h = harness("suspended", false);
    h.sound.start();
    await settle();
    await expect(h.sound.tap()).resolves.toBe(false);
    expect(h.blocked).toEqual([true]);
    expect(h.sent).toEqual([false]);
  });

  test("an interruption while visible is checked like a return", async () => {
    const h = harness("running", false);
    h.sound.start();
    await settle();
    h.ctx.state = "interrupted";
    h.ctx.fire("statechange");
    await settle();
    expect(h.sent).toEqual([true, false]);
    expect(h.blocked).toEqual([true]);
  });

  test("a failed narrator line asks for a tap", async () => {
    const h = harness("running", true);
    h.sound.start();
    await settle();
    h.sound.fail();
    expect(h.blocked).toEqual([true]);
    expect(h.sent).toEqual([true, false]);
  });

  test("resync reports again even when nothing changed", async () => {
    const h = harness("running", true);
    h.sound.start();
    await settle();
    await h.sound.resync();
    expect(h.sent).toEqual([true, true]);
  });

  test("stop removes the listeners", async () => {
    const h = harness("running", true);
    const stop = h.sound.start();
    await settle();
    stop();
    h.doc.visibilityState = "hidden";
    h.doc.fire("visibilitychange");
    await settle();
    expect(h.sent).toEqual([true]);
  });

  describe("sound that says it's on but doesn't play (GH-425)", () => {
    /** Hides the page, then brings it back; the context resumes on its own. */
    const leaveAndComeBack = async (h: ReturnType<typeof harness>) => {
      h.doc.visibilityState = "hidden";
      h.ctx.state = "suspended";
      h.doc.fire("visibilitychange");
      await settle();
      h.doc.visibilityState = "visible";
      h.doc.fire("visibilitychange");
      await settle();
    };

    test.each(["bridge_paused", "stalled"] as const)(
      "a context that resumes on its own with %s asks for a tap and never reports on",
      async (failure) => {
        const h = harness("running", true);
        h.sound.start();
        await settle();
        h.whenRunning = failure;
        await leaveAndComeBack(h);
        expect(h.ctx.state).toBe("running");
        expect(h.sent).toEqual([true, false]);
        expect(h.blocked).toEqual([true]);
        // Already off since the page hid: the server hears nothing new, telemetry hears why.
        expect(tracked).toHaveBeenLastCalledWith("host_sound_off", { cause: failure, bridge: "no" });
        await h.sound.resync();
        expect(h.sent).toEqual([true, false, false]);
      },
    );

    test("a failure found while sound was on is reported with its cause", async () => {
      const h = harness("running", true);
      h.whenRunning = "bridge_paused";
      h.sound.start();
      await settle();
      expect(h.sent).toEqual([false]);
      expect(tracked).toHaveBeenCalledWith("host_sound_off", { cause: "bridge_paused", bridge: "no" });
    });

    test("returning restores every part of sound before checking", async () => {
      const h = harness("running", true);
      h.sound.start();
      await settle();
      h.calls.length = 0;
      await leaveAndComeBack(h);
      expect(h.calls).toEqual(["restore", "health"]);
      expect(h.sent).toEqual([true, false, true]);
      expect(tracked).toHaveBeenLastCalledWith("host_sound_on", { via: "auto", bridge: "no" });
    });

    test("after a frozen clock, the tap makes a new context inside the tap", async () => {
      const h = harness("running", true);
      h.sound.start();
      await settle();
      h.whenRunning = "stalled";
      await leaveAndComeBack(h);
      h.whenRunning = "ok";
      h.calls.length = 0;
      const tapped = h.sound.tap();
      expect(h.calls).toEqual(["recreate"]); // before the first await
      expect(h.recreated[0]?.resume).toHaveBeenCalled();
      await expect(tapped).resolves.toBe(true);
      expect(h.blocked).toEqual([true, false]);
      expect(h.sent).toEqual([true, false, true]);
      expect(tracked).toHaveBeenLastCalledWith("host_sound_on", { via: "tap_recreated", bridge: "no" });
    });

    test("after a paused bridge, the tap restores inside the tap and doesn't recreate", async () => {
      const h = harness("running", true);
      h.sound.start();
      await settle();
      h.whenRunning = "bridge_paused";
      await leaveAndComeBack(h);
      h.whenRunning = "ok";
      h.calls.length = 0;
      const tapped = h.sound.tap();
      expect(h.calls).toEqual(["restore"]);
      await expect(tapped).resolves.toBe(true);
      expect(h.recreated).toEqual([]);
      expect(tracked).toHaveBeenLastCalledWith("host_sound_on", { via: "tap", bridge: "no" });
    });

    test("a tap that finds a frozen clock keeps the overlay; the next tap recreates and works", async () => {
      const h = harness("running", true);
      h.sound.start();
      await settle();
      h.whenRunning = "bridge_paused";
      await leaveAndComeBack(h);
      h.whenRunning = "stalled";
      await expect(h.sound.tap()).resolves.toBe(false);
      expect(h.blocked).toEqual([true]);
      expect(h.sent).toEqual([true, false]);
      h.whenRunning = "ok";
      h.calls.length = 0;
      await expect(h.sound.tap()).resolves.toBe(true);
      expect(h.calls[0]).toBe("recreate");
      expect(h.blocked).toEqual([true, false]);
      expect(h.sent).toEqual([true, false, true]);
    });

    test("three trips away in a row each end with sound on", async () => {
      const h = harness("running", true);
      h.sound.start();
      await settle();
      for (let i = 0; i < 3; i++) await leaveAndComeBack(h);
      expect(h.sent).toEqual([true, false, true, false, true, false, true]);
      expect(h.blocked).toEqual([]);
    });

    test("after a new context, its interruptions are watched and the old one's aren't", async () => {
      const h = harness("running", true);
      h.sound.start();
      await settle();
      h.whenRunning = "stalled";
      await leaveAndComeBack(h);
      const old = h.ctx;
      h.whenRunning = "ok";
      await h.sound.tap();
      const fresh = h.ctx;
      expect(fresh).not.toBe(old);
      h.calls.length = 0;
      old.fire("statechange");
      await settle();
      expect(h.calls).toEqual([]);
      fresh.resume.mockImplementation(async () => undefined);
      fresh.state = "interrupted";
      fresh.fire("statechange");
      await settle();
      expect(h.calls).toContain("health");
      expect(h.sent.at(-1)).toBe(false);
    });

    test("hiding the page during the check reports hidden, not a failure", async () => {
      const h = harness("running", true);
      h.sound.start();
      await settle();
      h.whenRunning = "stalled";
      h.duringHealth = () => {
        h.doc.visibilityState = "hidden";
      };
      await h.sound.resync();
      expect(h.sent.at(-1)).toBe(false);
      expect(h.blocked).toEqual([]);
      expect(tracked).toHaveBeenLastCalledWith("host_sound_off", { cause: "hidden", bridge: "no" });
    });
  });
});
