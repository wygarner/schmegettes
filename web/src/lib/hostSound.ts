// Keeps the host device's sound on during a game, and tells the server when it can't
// (host_sound), so the game waits instead of playing on in silence. Rules:
// docs/product-docs/features/sound-effects/feature-brief.md ("Sound is required on the host
// device") and tasks GH-330, GH-425.
//
// Sound stops when the page is hidden (another app, the lock screen) or the phone interrupts
// the AudioContext (a call, Siri, an alarm). On the way back every part of sound is turned on
// again at once (session, context, <audio> bridge); browsers often refuse that outside a tap,
// and then the host has to tap.
//
// Sound counts as on only when it's verified to play (outputHealth): the context running is
// not enough. On iOS it can say "running" with a frozen clock, or play into a paused bridge
// (GH-425). A frozen clock needs a new context, which the next tap makes.

import { track } from "./faro";
import type { OutputHealth } from "./piper/audio";

/** How long to wait for the context to resume on its own before asking for a tap. */
export const RESUME_WAIT_MS = 500;

export type SoundOffCause =
  | "hidden"
  | "resume_failed"
  | "interrupted"
  | "narrator_failed"
  | "stalled"
  | "bridge_paused";

export interface HostSoundDeps {
  context: () => AudioContext | null;
  /** Turns every part of sound back on (restoreOutput). */
  restore: () => void;
  /** Whether sound actually plays (outputHealth). */
  health: (ctx: AudioContext) => Promise<OutputHealth>;
  /** Replaces a stalled context, inside a tap (recreateAudioContext). */
  recreate: () => AudioContext | null;
  /** Subscribes to context replacements (onAudioContextChange). */
  onContextChange: (fn: (ctx: AudioContext | null) => void) => () => void;
  /** Whether sound goes through the <audio> bridge, for telemetry (bridgeInUse). */
  bridge: () => boolean;
  doc?: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
  win?: Pick<Window, "addEventListener" | "removeEventListener">;
  /** Sends host_sound to the server. */
  send: (on: boolean) => void;
  /** Shows or hides the "Tap to turn on sound" overlay. */
  onBlocked: (blocked: boolean) => void;
  waitMs?: number;
}

export interface HostSound {
  /** Starts watching; returns the function that stops. */
  start(): () => void;
  /** Reports the current state again, even if unchanged (after a reconnect). */
  resync(): Promise<void>;
  /** A narrator line failed for lack of sound. */
  fail(cause?: SoundOffCause): void;
  /** The host tapped the overlay. Call it inside the tap handler. */
  tap(): Promise<boolean>;
}

const running = (ctx: AudioContext) => (ctx.state as string) === "running";

export function createHostSound(deps: HostSoundDeps): HostSound {
  const doc = deps.doc ?? document;
  const win = deps.win ?? window;
  const waitMs = deps.waitMs ?? RESUME_WAIT_MS;
  // A function, so a check after an await reads the state again.
  const hidden = () => doc.visibilityState === "hidden";
  let reported: boolean | undefined;
  let blocked = false;
  /** Why sound was last found not playing; "stalled" makes the next tap recreate. */
  let lastFailure: OutputHealth | undefined;

  const setBlocked = (b: boolean) => {
    if (blocked === b) return;
    blocked = b;
    deps.onBlocked(b);
  };

  const bridge = () => (deps.bridge() ? "yes" : "no");

  const report = (on: boolean, detail: Record<string, string>, force = false) => {
    if (reported === on && !force) return;
    reported = on;
    deps.send(on);
    track(on ? "host_sound_on" : "host_sound_off", { ...detail, bridge: bridge() });
  };

  let lastCause: SoundOffCause | undefined;
  const off = (cause: SoundOffCause, force = false) => {
    if (reported === false && !force && cause !== lastCause) {
      // Already off (usually "hidden"): the server needs nothing new, but telemetry needs to
      // know why sound is still off on the way back.
      track("host_sound_off", { cause, bridge: bridge() });
    } else {
      report(false, { cause }, force);
    }
    lastCause = cause;
  };

  const waitForResume = async (ctx: AudioContext) => {
    if (running(ctx)) return;
    const resumed = ctx.resume().catch(() => undefined);
    await Promise.race([resumed, new Promise((r) => setTimeout(r, waitMs))]);
  };

  /** Brings sound back without a tap if the browser allows it, else asks for one. */
  const check = async (cause: SoundOffCause, force = false) => {
    if (hidden()) {
      off("hidden", force);
      return;
    }
    const ctx = deps.context();
    if (!ctx) {
      // No Web Audio at all: nothing to enforce, and pausing would never end.
      setBlocked(false);
      report(true, { via: "auto" }, force);
      return;
    }
    deps.restore();
    await waitForResume(ctx);
    const health = hidden() ? undefined : await deps.health(ctx);
    if (hidden() || health === undefined) {
      off("hidden", force);
      return;
    }
    if (health === "ok") {
      lastFailure = undefined;
      setBlocked(false);
      report(true, { via: "auto" }, force);
    } else {
      lastFailure = health;
      setBlocked(true);
      off(health === "suspended" ? cause : health, force);
    }
  };

  return {
    start() {
      const onVisibility = () => void check("resume_failed");
      const onState = () => {
        const ctx = deps.context();
        if (ctx && !running(ctx) && !hidden()) void check("interrupted");
      };
      doc.addEventListener("visibilitychange", onVisibility);
      win.addEventListener("pageshow", onVisibility);
      let watched = deps.context();
      watched?.addEventListener("statechange", onState);
      const unsubscribe = deps.onContextChange((next) => {
        watched?.removeEventListener("statechange", onState);
        watched = next;
        watched?.addEventListener("statechange", onState);
      });
      void check("resume_failed");
      return () => {
        doc.removeEventListener("visibilitychange", onVisibility);
        win.removeEventListener("pageshow", onVisibility);
        watched?.removeEventListener("statechange", onState);
        unsubscribe();
      };
    },
    resync: () => check("resume_failed", true),
    fail(cause = "narrator_failed") {
      setBlocked(true);
      off(cause);
    },
    async tap() {
      // Everything here up to the first await runs inside the tap: that's what the browser needs.
      let ctx = deps.context();
      let via = "tap";
      if (ctx && lastFailure === "stalled") {
        ctx = deps.recreate();
        via = "tap_recreated";
      } else if (ctx) {
        deps.restore();
      }
      if (!ctx) {
        setBlocked(false);
        report(true, { via });
        return true;
      }
      await waitForResume(ctx);
      const health = await deps.health(ctx);
      if (health !== "ok") {
        lastFailure = health;
        return false;
      }
      lastFailure = undefined;
      setBlocked(false);
      report(true, { via });
      return true;
    },
  };
}
