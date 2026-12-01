// Runs child processes for the operator scripts (deploy.mjs, staging.mjs), redacting their output.
import { spawn, spawnSync } from "node:child_process";

function lineRedactingPipe(stream, write, redact) {
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) write(`${redact(line)}\n`);
  });
  stream.on("end", () => {
    if (buffer) write(redact(buffer));
  });
}

export const realRunner = {
  capture(command, args, { cwd, env }) {
    const result = spawnSync(command, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: result.status ?? 1, stdout: result.stdout ?? "" };
  },
  run(command, args, { cwd, env, redact, input }) {
    return new Promise((resolve) => {
      // input (secret values, for example) goes to the child's stdin and is never printed.
      const child = spawn(command, args, {
        cwd,
        env,
        stdio: [input === undefined ? "inherit" : "pipe", "pipe", "pipe"],
      });
      if (input !== undefined) child.stdin.end(input);
      lineRedactingPipe(child.stdout, (text) => process.stdout.write(text), redact);
      lineRedactingPipe(child.stderr, (text) => process.stderr.write(text), redact);
      child.on("error", () => resolve(127));
      child.on("close", (code) => resolve(code ?? 1));
    });
  },
};
