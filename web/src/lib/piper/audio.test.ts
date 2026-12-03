import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  audioContext,
  isIOS,
  narratorOutput,
  onAudioContextChange,
  outputHealth,
  recreateAudioContext,
  restoreOutput,
  restorePlaybackSession,
  STALL_MIN_ADVANCE_S,
  setAudioContextForTest,
  unlockAudio,
} from "./audio";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Safari/604.1";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15";
const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";

function setNavigator(ua: string, touch: number, session?: { type: string }) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
  Object.defineProperty(navigator, "maxTouchPoints", { value: touch, configurable: true });
  Object.defineProperty(navigator, "audioSession", { value: session, configurable: true });
}

function fakeContext() {
  const streamNode = { stream: {} };
  return {
    state: "suspended" as AudioContextState,
    currentTime: 0,
    close: vi.fn(async () => undefined),
    destination: { kind: "speakers" },
    resume: vi.fn(async () => undefined),
    createMediaStreamDestination: vi.fn(() => streamNode),
    streamNode,
  };
}

let constructed: string[] = [];
let session: { type: string };
const play = vi.fn(async () => undefined);

beforeEach(() => {
  constructed = [];
  session = { type: "auto" };
  // The session must be set before the context exists, or iOS keeps the ambient category.
  vi.stubGlobal(
    "AudioContext",
    class {
      constructor() {
        constructed.push(session.type);
        // biome-ignore lint/correctness/noConstructorReturn: a fake context for the test
        return fakeContext();
      }
    },
  );
  vi.stubGlobal(
    "Audio",
    class {
      srcObject: unknown = null;
      paused = true;
      play = vi.fn(() => {
        this.paused = false;
        return play();
      });
      pause = vi.fn(() => {
        this.paused = true;
      });
    },
  );
  play.mockClear();
  setAudioContextForTest(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(navigator, "audioSession", { value: undefined, configurable: true });
  setAudioContextForTest(null);
});

describe("isIOS", () => {
  it("knows iPhones and iPads that report themselves as Macs", () => {
    expect(isIOS({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe(true);
    expect(isIOS({ userAgent: IPAD, maxTouchPoints: 5 })).toBe(true);
    expect(isIOS({ userAgent: IPAD, maxTouchPoints: 0 })).toBe(false); // a real Mac
    expect(isIOS({ userAgent: CHROME, maxTouchPoints: 0 })).toBe(false);
  });
});

describe("the playback audio session", () => {
  it("is set before the audio context is made", () => {
    setNavigator(IPHONE, 5, session);
    audioContext();
    expect(constructed).toEqual(["playback"]);
  });

  it("is set again on a tap and after the microphone", () => {
    setNavigator(IPHONE, 5, session);
    audioContext();
    session.type = "play-and-record"; // what listening does
    unlockAudio();
    expect(session.type).toBe("playback");
    session.type = "play-and-record";
    restorePlaybackSession();
    expect(session.type).toBe("playback");
  });

  it("does nothing where the browser has no audio session", () => {
    setNavigator(CHROME, 0, undefined);
    expect(() => unlockAudio()).not.toThrow();
  });
});

describe("narratorOutput", () => {
  it("is the speakers with an audio session, or off iOS", () => {
    setNavigator(IPHONE, 5, session);
    const c = audioContext() as unknown as ReturnType<typeof fakeContext>;
    expect(narratorOutput(c as unknown as AudioContext)).toBe(c.destination);

    setAudioContextForTest(null);
    setNavigator(CHROME, 0, undefined);
    const d = audioContext() as unknown as ReturnType<typeof fakeContext>;
    expect(narratorOutput(d as unknown as AudioContext)).toBe(d.destination);
    expect(d.createMediaStreamDestination).not.toHaveBeenCalled();
  });

  it("goes through one <audio> element on iOS without an audio session, played on a tap", () => {
    setNavigator(IPHONE, 5, undefined);
    const c = audioContext() as unknown as ReturnType<typeof fakeContext>;
    const out = narratorOutput(c as unknown as AudioContext);
    expect(out).toBe(c.streamNode);
    expect(narratorOutput(c as unknown as AudioContext)).toBe(out);
    expect(c.createMediaStreamDestination).toHaveBeenCalledTimes(1);
    unlockAudio();
    expect(play).toHaveBeenCalledTimes(1);
  });
});

describe("outputHealth (GH-425)", () => {
  type Fake = ReturnType<typeof fakeContext>;
  const asCtx = (c: Fake) => c as unknown as AudioContext;
  /** A wait that moves the context's clock by `advance` seconds. */
  const clock = (c: Fake, advance: number) => async () => {
    c.currentTime += advance;
  };

  it("is ok when running and the clock moves", async () => {
    setNavigator(CHROME, 0, undefined);
    const c = audioContext() as unknown as Fake;
    c.state = "running";
    await expect(outputHealth(asCtx(c), clock(c, 0.15))).resolves.toBe("ok");
  });

  it("is suspended when the context isn't running", async () => {
    setNavigator(CHROME, 0, undefined);
    const c = audioContext() as unknown as Fake;
    c.state = "interrupted" as AudioContextState;
    await expect(outputHealth(asCtx(c), clock(c, 0.15))).resolves.toBe("suspended");
  });

  it("is stalled when it says running but the clock doesn't move", async () => {
    setNavigator(CHROME, 0, undefined);
    const c = audioContext() as unknown as Fake;
    c.state = "running";
    await expect(outputHealth(asCtx(c), clock(c, 0))).resolves.toBe("stalled");
    await expect(outputHealth(asCtx(c), clock(c, STALL_MIN_ADVANCE_S / 2))).resolves.toBe("stalled");
  });

  it("is bridge_paused when sound goes through a paused <audio> bridge", async () => {
    setNavigator(IPHONE, 5, undefined);
    const c = audioContext() as unknown as Fake;
    c.state = "running";
    narratorOutput(asCtx(c)); // made, never played
    await expect(outputHealth(asCtx(c), clock(c, 0.15))).resolves.toBe("bridge_paused");
    restoreOutput();
    await expect(outputHealth(asCtx(c), clock(c, 0.15))).resolves.toBe("ok");
  });
});

describe("restoreOutput (GH-425)", () => {
  it("sets playback, resumes the context, and plays the bridge", () => {
    setNavigator(IPHONE, 5, undefined);
    const c = audioContext() as unknown as ReturnType<typeof fakeContext>;
    restoreOutput();
    expect(c.resume).toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(1);

    setAudioContextForTest(null);
    setNavigator(IPHONE, 5, session);
    audioContext();
    session.type = "auto";
    restoreOutput();
    expect(session.type).toBe("playback");
  });

  it("swallows a refused play()", async () => {
    setNavigator(IPHONE, 5, undefined);
    audioContext();
    play.mockImplementationOnce(() => Promise.reject(new DOMException("no", "NotAllowedError")));
    expect(() => restoreOutput()).not.toThrow();
    await Promise.resolve();
  });
});

describe("recreateAudioContext (GH-425)", () => {
  it("closes the old context, makes and resumes a new one, and tells subscribers", () => {
    setNavigator(IPHONE, 5, undefined);
    const old = audioContext() as unknown as ReturnType<typeof fakeContext>;
    narratorOutput(old as unknown as AudioContext);
    const seen: unknown[] = [];
    const unsubscribe = onAudioContextChange((c) => seen.push(c));

    const fresh = recreateAudioContext() as unknown as ReturnType<typeof fakeContext>;
    expect(old.close).toHaveBeenCalled();
    expect(fresh).not.toBe(old);
    expect(audioContext()).toBe(fresh);
    expect(fresh.resume).toHaveBeenCalled();
    expect(seen).toEqual([fresh]);
    // A new bridge on the new context, played inside the same tap.
    expect(fresh.createMediaStreamDestination).toHaveBeenCalledTimes(1);
    expect(narratorOutput(fresh as unknown as AudioContext)).toBe(fresh.streamNode);

    unsubscribe();
    recreateAudioContext();
    expect(seen).toHaveLength(1);
  });

  it("works when there was no context yet, and when close throws", () => {
    setNavigator(CHROME, 0, undefined);
    expect(recreateAudioContext()).not.toBeNull();
    const c = audioContext() as unknown as ReturnType<typeof fakeContext>;
    c.close.mockImplementation(() => {
      throw new Error("closed");
    });
    expect(() => recreateAudioContext()).not.toThrow();
  });
});
