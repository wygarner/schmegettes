// Starts and stops staging's one Fly machine (docs/system-docs/operations/deployment.md, "Staging
// runs on one machine"). No request starts it, so a deploy, an E2E run or a person does.
//
//   mise run staging:start      start it and wait until api and game answer /healthz
//   mise run staging:stop
//
// Configuration comes from the process environment: FLY_APP_API (the staging app) and
// FLY_API_TOKEN_API (its deploy token). The token is passed on in the environment, never printed.
import { fileURLToPath } from "node:url";
import { realRunner } from "./run.mjs";

export const START_TIMEOUT_MS = 60 * 1000;
const POLL_MS = 2 * 1000;

const flyEnv = (env, token) => {
  const { FLY_API_TOKEN_API: _token, ...rest } = env;
  return { ...rest, FLY_API_TOKEN: token };
};

/** The app's machines, as [{ id, state }]. Throws when Fly can't list them. */
export async function machines(app, { capture, env }) {
  const result = await capture("flyctl", ["machine", "list", "--app", app, "--json"], { env });
  let list;
  try {
    list = result.code === 0 ? JSON.parse(result.stdout) : undefined;
  } catch {
    list = undefined;
  }
  if (!Array.isArray(list)) throw new Error(`could not list the machines of ${app}`);
  return list.map(({ id, state }) => ({ id, state }));
}

/** The staging machine, or undefined before the first deploy. Throws when there is more than one. */
export async function onlyMachine(app, fly) {
  const list = await machines(app, fly);
  if (list.length > 1)
    throw new Error(`${app} has ${list.length} machines; staging runs on exactly one (game rooms would split)`);
  return list[0];
}

/** Starts the machine unless it is already running. Returns an exit code. */
export async function ensureStarted(app, fly) {
  const machine = await onlyMachine(app, fly);
  if (!machine) throw new Error(`${app} has no machine; deploy staging first`);
  if (machine.state === "started" || machine.state === "starting") return 0;
  return fly.run("flyctl", ["machine", "start", machine.id, "--app", app], { env: fly.env });
}

export function healthUrls(app) {
  return [`https://${app}.fly.dev/healthz`, `https://${app}.fly.dev:8443/healthz`];
}

async function waitHealthy(urls, { fetchImpl, sleep, now }) {
  const deadline = now() + START_TIMEOUT_MS;
  for (;;) {
    const ok = await Promise.all(
      urls.map((url) =>
        fetchImpl(url, { signal: AbortSignal.timeout(5000) }).then(
          (r) => r.ok,
          () => false,
        ),
      ),
    );
    if (ok.every(Boolean)) return true;
    if (now() + POLL_MS > deadline) return false;
    await sleep(POLL_MS);
  }
}

export async function main(argv, deps) {
  const { env, out, err } = deps;
  const [operation, ...rest] = argv;
  const app = env.FLY_APP_API ?? "";
  const token = env.FLY_API_TOKEN_API;
  const problems = [];
  if (!["start", "stop"].includes(operation) || rest.length > 0) problems.push("usage: staging.mjs start|stop");
  if (!/^[a-z0-9-]+-staging$/.test(app))
    problems.push("FLY_APP_API must be the staging app (its name ends in -staging)");
  if (!token) problems.push("FLY_API_TOKEN_API is not set");
  if (problems.length > 0) {
    err(problems.map((p) => `staging: ${p}`).join("\n"));
    return 2;
  }
  const redact = (text) => String(text).split(token).join("***");
  const fly = {
    env: flyEnv(env, token),
    capture: (command, args, options) => deps.runner.capture(command, args, { cwd: deps.root, ...options }),
    run: (command, args, options) => deps.runner.run(command, args, { cwd: deps.root, redact, ...options }),
  };
  try {
    if (operation === "stop") {
      const machine = await onlyMachine(app, fly);
      if (!machine || machine.state === "stopped") {
        out(`${app} is not running.`);
        return 0;
      }
      return await fly.run("flyctl", ["machine", "stop", machine.id, "--app", app], { env: fly.env });
    }
    const code = await ensureStarted(app, fly);
    if (code !== 0) return code;
    if (!(await waitHealthy(healthUrls(app), deps))) {
      err(`staging: ${app} did not answer /healthz for api and game within ${START_TIMEOUT_MS / 1000} s`);
      return 1;
    }
    out(`${app} is running: api and game are healthy.`);
    return 0;
  } catch (error) {
    err(`staging: ${redact(error.message)}`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), {
    env: process.env,
    root: fileURLToPath(new URL("..", import.meta.url)),
    runner: realRunner,
    fetchImpl: fetch,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });
}
