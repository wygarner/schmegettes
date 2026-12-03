/// <reference path="./audio-session.d.ts" />
// One AudioContext for the narrator. iOS starts it suspended until a tap resumes it, so the
// host screen's taps (HostLayout) call unlockAudio.
//
// The silent switch: iOS plays Web Audio as "ambient" sound, which the ring/silent switch
// mutes. The narrator must be heard anyway (gameplay feature brief, "Plays through the
// silent switch"), so the page asks for the "playback" audio session, as a video would.
// Safari before 16.4 has no navigator.audioSession; there the narrator's output goes through
// an <audio> element instead, because media elements play through the switch.

let ctx: AudioContext | null = null;
let bridge: { node: MediaStreamAudioDestinationNode; element: HTMLAudioElement } | null = null;

const SILENCE_THRESHOLD = 0.002;

/** Removes Piper's edge padding. The final piece keeps its natural ending. */
export function trimSilence(samples: Float32Array): Float32Array {
  let start = 0;
  while (start < samples.length && Math.abs(samples[start] ?? 0) < SILENCE_THRESHOLD) start++;
  let end = samples.length;
  while (end > start && Math.abs(samples[end - 1] ?? 0) < SILENCE_THRESHOLD) end--;
  if (start === samples.length) return samples.subarray(0, Math.min(1, samples.length));
  return samples.subarray(start, end);
}

/** Asks iOS for media playback, so the silent switch doesn't mute the narrator. */
export function ensurePlaybackSession(): void {
  try {
    const session = typeof navigator === "undefined" ? undefined : navigator.audioSession;
    if (session && session.type !== "playback") session.type = "playback";
  } catch {
    // Not allowed right now: the next tap tries again.
  }
}

/**
 * Call after the microphone stops. Recognition switches the session to play-and-record;
 * this puts it back to playback. Never call it while a recognizer is listening.
 */
export function restorePlaybackSession(): void {
  ensurePlaybackSession();
}

export function audioContext(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof AudioContext === "undefined") return null;
  ensurePlaybackSession();
  try {
    ctx = new AudioContext();
  } catch {
    return null;
  }
  return ctx;
}

/** iPhone, iPod, or an iPad (which reports itself as a Mac with a touch screen). */
export function isIOS(nav: Pick<Navigator, "userAgent" | "maxTouchPoints"> = navigator): boolean {
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

function needsBridge(): boolean {
  return typeof navigator !== "undefined" && !navigator.audioSession && isIOS();
}

/** Where narrated audio goes: the speakers, or the <audio> bridge on older iOS. */
export function narratorOutput(c: AudioContext): AudioNode {
  if (!needsBridge() || typeof c.createMediaStreamDestination !== "function") return c.destination;
  if (!bridge) {
    try {
      const node = c.createMediaStreamDestination();
      const element = new Audio();
      element.srcObject = node.stream;
      bridge = { node, element };
    } catch {
      return c.destination;
    }
  }
  return bridge.node;
}

/**
 * Turns every part of sound back on: the playback session, the context, and the <audio>
 * bridge. Browsers may refuse the last two outside a tap; outputHealth says whether it worked.
 */
export function restoreOutput(): void {
  ensurePlaybackSession();
  const c = audioContext();
  if (c && c.state !== "running") void c.resume().catch(() => undefined);
  if (c && needsBridge()) {
    narratorOutput(c);
    void bridge?.element.play().catch(() => undefined);
  }
}

/** Call from a tap. */
export function unlockAudio(): void {
  restoreOutput();
}

/**
 * Whether sound actually plays, not just whether the context says so:
 * - "suspended": the context isn't running.
 * - "stalled": it says running, but its clock doesn't move (iOS, after the background or
 *   an interruption). Only a new context, made in a tap, plays again.
 * - "bridge_paused": the <audio> bridge everything plays through is paused.
 */
export type OutputHealth = "ok" | "suspended" | "stalled" | "bridge_paused";

/** How long the clock is watched, and how far it must move in that time. */
export const STALL_SAMPLE_MS = 150;
export const STALL_MIN_ADVANCE_S = 0.05;

export async function outputHealth(
  c: AudioContext,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<OutputHealth> {
  const running = () => (c.state as string) === "running";
  if (!running()) return "suspended";
  const before = c.currentTime;
  await wait(STALL_SAMPLE_MS);
  if (!running()) return "suspended";
  if (c.currentTime - before < STALL_MIN_ADVANCE_S) return "stalled";
  if (c === ctx && bridge?.element.paused) return "bridge_paused";
  return "ok";
}

const contextListeners = new Set<(c: AudioContext | null) => void>();

/** Called with the new context after recreateAudioContext. Returns the unsubscribe. */
export function onAudioContextChange(fn: (c: AudioContext | null) => void): () => void {
  contextListeners.add(fn);
  return () => contextListeners.delete(fn);
}

/**
 * Replaces a stalled context with a new one. Synchronous, because it must run inside a tap:
 * iOS only lets a context start from a gesture. Callers stop what's playing first.
 */
export function recreateAudioContext(): AudioContext | null {
  const old = ctx;
  if (bridge) {
    try {
      bridge.element.pause();
      bridge.element.srcObject = null;
    } catch {
      // gone already
    }
  }
  ctx = null;
  bridge = null;
  try {
    void old?.close().catch(() => undefined);
  } catch {
    // closed already
  }
  restoreOutput();
  for (const fn of contextListeners) fn(ctx);
  return ctx;
}

/** Whether this device plays sound through the <audio> bridge (telemetry). */
export function bridgeInUse(): boolean {
  return needsBridge();
}

/** Tests only. */
export function setAudioContextForTest(c: AudioContext | null): void {
  ctx = c;
  bridge = null;
}
