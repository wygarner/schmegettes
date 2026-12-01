// The web app's Admin screens: the current host code and Rotate now, for admins only, and the
// app admins, for grantors only (docs/product-docs/features/private-access/feature-brief.md,
// "Admin screen in the app" and "Granting admin access in the app").
// The same api routes as the devtools admin page. They answer 404 to anyone they aren't for
// and have small per-user limits, so this never polls. Emails are only ever in bodies.
import type { ApiComponents } from "@schmegettes/shared";
import { api } from "./api";

export type HostCodeState = ApiComponents["schemas"]["AdminHostCode"];

/** Why a call failed. `gone`: not (or no longer) allowed to. */
export type AdminFailure = "gone" | "rate-limited" | "unreachable";

/** What a call gave back, or why not. */
export type AdminResult<T, Problem extends string = never> =
  | { ok: true; data: T }
  | { ok: false; reason: AdminFailure | Problem };

export type HostCodeResult = AdminResult<HostCodeState>;

function failure(status: number | undefined): { ok: false; reason: AdminFailure } {
  if (status === 404) return { ok: false, reason: "gone" };
  if (status === 429) return { ok: false, reason: "rate-limited" };
  return { ok: false, reason: "unreachable" };
}

export async function hostCode(): Promise<HostCodeResult> {
  try {
    const { data, response } = await api.GET("/v1/admin/host-code");
    return data ? { ok: true, data } : failure(response.status);
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/** Retires `expectedCode` now. A stale request gets the code that already replaced it. */
export async function rotateHostCode(expectedCode: string): Promise<HostCodeResult> {
  try {
    const { data, response } = await api.POST("/v1/admin/host-code/rotate", { body: { expectedCode } });
    return data ? { ok: true, data } : failure(response.status);
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

export type AppAdmin = ApiComponents["schemas"]["AppAdmin"];
export type AppAdminCandidate = ApiComponents["schemas"]["AppAdminCandidate"];
export type AppAdminProblem = "no-account" | "already-admin" | "account-changed";

const PROBLEMS: AppAdminProblem[] = ["no-account", "already-admin", "account-changed"];

function appAdminFailure(
  error: { type?: string } | undefined,
  status: number,
): { ok: false; reason: AdminFailure | AppAdminProblem } {
  const problem = PROBLEMS.find((p) => error?.type?.endsWith(`/problems/${p}`));
  return problem ? { ok: false, reason: problem } : failure(status);
}

export async function appAdmins(): Promise<AdminResult<AppAdmin[]>> {
  try {
    const { data, response } = await api.GET("/v1/admin/app-admins");
    return data ? { ok: true, data: data.appAdmins } : failure(response.status);
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/** The account with exactly this email, for the grantor to check. */
export async function lookupAccount(email: string): Promise<AdminResult<AppAdminCandidate, AppAdminProblem>> {
  try {
    const { data, error, response } = await api.POST("/v1/admin/app-admins/lookup", { body: { email } });
    return data ? { ok: true, data } : appAdminFailure(error, response.status);
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/** Grants to the account that was checked. Repeating it is safe. */
export async function grantAppAdmin(candidate: AppAdminCandidate): Promise<AdminResult<AppAdmin, AppAdminProblem>> {
  try {
    const { data, error, response } = await api.POST("/v1/admin/app-admins", {
      body: { userId: candidate.userId, email: candidate.email },
    });
    return data ? { ok: true, data } : appAdminFailure(error, response.status);
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/** Repeating it is safe. */
export async function removeAppAdmin(userId: string): Promise<AdminResult<null>> {
  try {
    const { response } = await api.DELETE("/v1/admin/app-admins/{userId}", { params: { path: { userId } } });
    return response.status === 204 ? { ok: true, data: null } : failure(response.status);
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/** Retires whatever code is current, without showing it. */
export async function rotateCurrentHostCode(): Promise<HostCodeResult> {
  const current = await hostCode();
  return current.ok ? rotateHostCode(current.data.code) : current;
}

/** What the screens say for a failure that isn't about the account. */
export const ADMIN_ERROR_TEXT = {
  "rate-limited": "Too many tries. Wait a minute and try again.",
  unreachable: "Check your connection, then try again.",
} as const;

/** K7RXM2PQ → K7RX-M2PQ, as hosts type it. */
export function formatCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** Which environment this app talks to, named for the admin (Production in red). */
export function environmentName(hostname: string): "Local" | "Staging" | "Production" {
  if (hostname === "localhost" || hostname.startsWith("127.") || hostname === "[::1]") return "Local";
  if (hostname.startsWith("staging.")) return "Staging";
  return "Production";
}

/** 1:30 PM, in this device's time zone. */
export function localTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/**
 * How long until the next code, measured on the server's clock, or null when it won't rotate
 * on its own any time soon (the local seed sets its rotation years ahead, and setTimeout
 * overflows past about 24.8 days).
 */
export function msUntilRotation(state: HostCodeState): number | null {
  const ms = Date.parse(state.rotatesAt) - Date.parse(state.serverTime);
  return ms > 24 * 60 * 60 * 1000 ? null : Math.max(0, ms);
}
