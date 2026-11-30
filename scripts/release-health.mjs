#!/usr/bin/env node
// Is an environment healthy since its last deploy? Asks Grafana with a read-only token, prints
// one row per check, and nothing else: no token, query body or log line.
// Called by .github/workflows/release-health.yml; docs/system-docs/operations/release-strategy.md.
//
//   node scripts/release-health.mjs <staging|production> [--since <ISO time>]
//
// --since defaults to the environment's latest deploy annotation. Configuration comes only from
// the process environment: GRAFANA_URL and GRAFANA_READ_TOKEN (a Viewer service account).
// Thresholds and queries: ops/grafana/health.json, which the alert rules read too.
// Test: node --test scripts/release-health.test.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ENVIRONMENTS = ["staging", "production"];
export const MIN_WINDOW_MS = 15 * 60 * 1000;
export const POLL_MS = 60 * 1000;
/** The uptime checks every environment has (HEALTH_TARGETS, observability.md). */
const COMPONENTS = ["api", "game", "web"];
const REQUEST_TIMEOUT_MS = 30 * 1000;

const USAGE = "usage: release-health.mjs <staging|production> [--since <ISO time>]";

export class UsageError extends Error {}
/** Grafana couldn't be asked, or its answer can't be trusted: health unknown, never a pass. */
export class UnknownError extends Error {}

export function parseArgs(argv) {
  const [environment, ...rest] = argv;
  if (!ENVIRONMENTS.includes(environment)) throw new UsageError(USAGE);
  if (rest.length === 0) return { environment };
  // An empty --since is the workflow's input left blank.
  if (rest.length !== 2 || rest[0] !== "--since") throw new UsageError(USAGE);
  return { environment, since: rest[1] ? parseSince(rest[1]) : undefined };
}

export function parseSince(text) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(text)) {
    throw new UsageError("--since needs an ISO time with a zone, e.g. 2026-11-30T18:00:00Z");
  }
  const at = Date.parse(text);
  if (Number.isNaN(at)) throw new UsageError("--since isn't a real time");
  return at;
}

export function loadHealth() {
  return JSON.parse(readFileSync(fileURLToPath(new URL("../ops/grafana/health.json", import.meta.url)), "utf8"));
}

export const expand = (query, environment, window) =>
  query.replaceAll("$env", environment).replaceAll("$window", window);

/** A read-only Grafana client. Error messages carry the path's name, never the token or a query. */
export function grafana(env, fetchImpl) {
  const base = env.GRAFANA_URL?.replace(/\/+$/, "");
  if (!base || !env.GRAFANA_READ_TOKEN) throw new UnknownError("GRAFANA_URL and GRAFANA_READ_TOKEN must both be set");
  if (!base.startsWith("https://")) throw new UnknownError("GRAFANA_URL must be an https URL");
  return async (what, path) => {
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        headers: { Authorization: `Bearer ${env.GRAFANA_READ_TOKEN}`, Accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new UnknownError(`Grafana couldn't be reached (${what})`);
    }
    if (response.status === 401 || response.status === 403) {
      throw new UnknownError(`Grafana rejected GRAFANA_READ_TOKEN (${what}: HTTP ${response.status})`);
    }
    if (!response.ok) throw new UnknownError(`Grafana answered HTTP ${response.status} (${what})`);
    try {
      return await response.json();
    } catch {
      throw new UnknownError(`Grafana's answer wasn't JSON (${what})`);
    }
  };
}

/**
 * The stack's own data source of a type. Grafana Cloud adds others (usage, alert history), so with
 * several it takes the one named "…-prom"/"…-logs", else the default, and never guesses.
 */
export function pickDatasource(datasources, type) {
  const all = datasources.filter((d) => d.type === type);
  if (all.length === 1) return all[0].uid;
  const suffix = { prometheus: "-prom", loki: "-logs" }[type];
  const named = all.filter((d) => d.name?.endsWith(suffix));
  if (named.length === 1) return named[0].uid;
  const standard = all.filter((d) => d.isDefault);
  if (standard.length === 1) return standard[0].uid;
  throw new UnknownError(`can't tell which of Grafana's ${all.length} ${type} data sources to ask`);
}

/** The result vector of an instant query: [{ labels, value }]. */
function vector(body, what) {
  const result = body?.data?.result;
  if (body?.status !== "success" || body.data.resultType !== "vector" || !Array.isArray(result)) {
    throw new UnknownError(`Grafana's answer wasn't a result (${what})`);
  }
  return result.map((r) => ({ labels: r.metric ?? {}, value: Number(r.value?.[1]) }));
}

function scalar(body, what) {
  const rows = vector(body, what);
  if (rows.length !== 1 || !Number.isFinite(rows[0].value)) {
    throw new UnknownError(`Grafana's answer wasn't one number (${what})`);
  }
  return rows[0].value;
}

async function latestDeploy(get, environment) {
  const found = await get("deploy annotation", `/api/annotations?tags=deploy&tags=${environment}&limit=100`);
  const times = (Array.isArray(found) ? found : [])
    .filter((a) => a.tags?.includes("deploy") && a.tags.includes(environment))
    .map((a) => a.time)
    .filter(Number.isFinite);
  if (times.length === 0) throw new UnknownError(`no deploy annotation for ${environment}: pass --since`);
  return Math.max(...times);
}

/** Every check's row: { check, value, threshold, pass }. `now` and `since` are epoch milliseconds. */
export async function runChecks(get, health, environment, since, now) {
  const datasources = await get("data sources", "/api/datasources");
  if (!Array.isArray(datasources)) throw new UnknownError("Grafana's answer wasn't a list (data sources)");
  const prom = pickDatasource(datasources, "prometheus");
  const loki = pickDatasource(datasources, "loki");
  const time = Math.floor(now / 1000);
  const window = `${Math.ceil((now - since) / 1000)}s`;
  const ask = (what, uid, path, query) =>
    get(what, `/api/datasources/proxy/uid/${uid}${path}?${new URLSearchParams({ query, time: String(time) })}`);
  const promQuery = (what, query) => ask(what, prom, "/api/v1/query", query);
  const lokiQuery = (what, query) => ask(what, loki, "/loki/api/v1/query", query);
  const shared = (name) => expand(health.queries[name], environment, window);
  const { server_error_threshold: serverMax, client_error_threshold: clientMax } = health.thresholds;
  const rows = [];

  const rules = await get("alert rules", "/api/prometheus/grafana/api/v1/rules");
  const groups = (rules?.data?.groups ?? []).filter((g) => g.name === `schmegettes-${environment}`);
  const own = groups.flatMap((g) => g.rules ?? []).filter((r) => r.labels?.kind !== "test");
  // No rules would pass without checking anything.
  if (own.length === 0) throw new UnknownError(`no alert rules found for ${environment}`);
  const active = own.filter((r) => r.state === "firing" || r.state === "pending").length;
  rows.push({ check: "Alerts firing or pending", value: active, threshold: "0", pass: active === 0 });

  // Like the uptime rule, a check is down only when every probe fails it.
  const uptime = vector(
    await promQuery(
      "uptime",
      `min_over_time((max by (job) (probe_success{job=~"schmegettes-${environment}-.*"}))[10m:1m])`,
    ),
    "uptime",
  );
  const jobs = new Map(uptime.map((r) => [r.labels.job, r.value]));
  for (const component of COMPONENTS) {
    const job = `schmegettes-${environment}-${component}`;
    if (!jobs.has(job)) jobs.set(job, undefined);
  }
  for (const [job, value] of [...jobs].sort(([a], [b]) => a.localeCompare(b))) {
    rows.push({ check: `Uptime ${job}`, value: value ?? "no data", threshold: "1", pass: value === 1 });
  }

  const serverErrors =
    scalar(await promQuery("5xx responses", shared("server_http_5xx")), "5xx responses") +
    scalar(await lokiQuery("error logs", shared("server_error_logs")), "error logs");
  rows.push({
    check: "Server errors",
    value: serverErrors,
    threshold: `< ${serverMax}`,
    pass: serverErrors < serverMax,
  });

  const broken = scalar(await promQuery("live game", shared("live_game")), "live game");
  rows.push({ check: "Room crashes and stuck phases", value: broken, threshold: "0", pass: broken === 0 });

  const clientErrors = scalar(await lokiQuery("client errors", shared("client_exceptions")), "client errors");
  rows.push({
    check: "Client errors",
    value: clientErrors,
    threshold: `< ${clientMax}`,
    pass: clientErrors < clientMax,
  });
  return rows;
}

const show = (value) => (typeof value === "number" ? String(Math.round(value * 100) / 100) : value);

/** Exit status: 0 every check passed, 1 a check failed, 2 health unknown. */
export async function main(argv, deps) {
  const { env, fetchImpl, now, sleep, say } = deps;
  try {
    const { environment, since: given } = parseArgs(argv);
    const health = deps.health ?? loadHealth();
    const get = grafana(env, fetchImpl);
    const since = given ?? (await latestDeploy(get, environment));
    if (since > now()) throw new UsageError("--since is in the future");

    // A check must not pass on an empty window. Asking Grafana first reports a bad token at once.
    await get("data sources", "/api/datasources");
    while (now() - since < MIN_WINDOW_MS) await sleep(Math.min(POLL_MS, MIN_WINDOW_MS - (now() - since)));

    const at = now();
    const rows = await runChecks(get, health, environment, since, at);
    const failed = rows.filter((r) => !r.pass).length;
    say(`### ${environment}: ${failed === 0 ? "healthy" : `${failed} check(s) failed`}`);
    say("");
    say(`${new Date(since).toISOString()} to ${new Date(at).toISOString()}`);
    say("");
    say("| Check | Value | Threshold | Result |");
    say("|---|---|---|---|");
    for (const r of rows) say(`| ${r.check} | ${show(r.value)} | ${r.threshold} | ${r.pass ? "pass" : "FAIL"} |`);
    return failed === 0 ? 0 : 1;
  } catch (error) {
    if (!(error instanceof UnknownError) && !(error instanceof UsageError)) throw error;
    say(`Health unknown: ${error.message}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), {
    env: process.env,
    fetchImpl: fetch,
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    say: console.log,
  }).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      // An unexpected answer's shape: still unknown, and its content is never printed.
      console.log(`Health unknown: unexpected ${error.name}`);
      process.exitCode = 2;
    },
  );
}
