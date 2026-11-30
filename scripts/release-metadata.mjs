#!/usr/bin/env node
// Checks a release's metadata.md, and prints the What's new text it carries.
// Used by .github/workflows/publish-whats-new.yml and before opening a release PR:
//
//   node scripts/release-metadata.mjs check releases/X.Y.Z/metadata.md
//   node scripts/release-metadata.mjs released releases/X.Y.Z/metadata.md     true or false
//   node scripts/release-metadata.mjs whats-new releases/X.Y.Z/metadata.md    version, title, body
//       and link, each ended by a NUL byte (an absent link is empty)
//
// No packages: it reads the frontmatter subset releases use (one-line scalars, and the whats-new
// mapping). Format: releases/README.md. Test: node --test scripts/release-metadata.test.mjs
import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { pathToFileURL } from "node:url";

const USAGE = "usage: release-metadata.mjs check|released|whats-new releases/X.Y.Z/metadata.md";
const TITLE_MAX = 60;
const BODY_MAX = 280;

export class MetadataError extends Error {}

/** One YAML scalar on one line: quoted or plain, with an optional trailing comment. */
function scalar(raw, key) {
  const text = raw.trim();
  if (text.startsWith('"')) {
    const match = text.match(/^("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/);
    try {
      if (match) return JSON.parse(match[1]);
    } catch {
      // Falls through to the error below.
    }
    throw new MetadataError(`${key}: not a valid double-quoted value on one line`);
  }
  if (text.startsWith("'")) {
    const match = text.match(/^'((?:[^']|'')*)'\s*(?:#.*)?$/);
    if (!match) throw new MetadataError(`${key}: not a valid single-quoted value on one line`);
    return match[1].replaceAll("''", "'");
  }
  const plain = text.replace(/(^|\s+)#.*$/, "");
  if (/^[|>&*!%@`[{]/.test(plain) || /:(\s|$)/.test(plain)) {
    throw new MetadataError(`${key}: put the value in double quotes, on one line`);
  }
  return plain;
}

/** The frontmatter as { key: string }, with whats-new as a nested object. */
export function parseFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  const end = lines.indexOf("---", 1);
  if (lines[0] !== "---" || end === -1) throw new MetadataError("no frontmatter");
  const out = {};
  let block = null;
  for (const line of lines.slice(1, end)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const match = line.match(/^(\s*)([a-z-]+):(?:\s+(.*)|\s*)$/);
    if (!match) throw new MetadataError(`can't read this frontmatter line: ${line.trim()}`);
    const [, indent, key, raw = ""] = match;
    const into = indent === "" ? out : block;
    if (!into) throw new MetadataError(`${key}: unexpected indent`);
    if (Object.hasOwn(into, key)) throw new MetadataError(`${key}: set twice`);
    const value = scalar(raw, key);
    if (indent === "") {
      block = null;
      if (key === "whats-new") {
        if (value !== "") throw new MetadataError("whats-new: title, body and link go on their own lines under it");
        block = {};
        out[key] = block;
        continue;
      }
    }
    into[key] = value;
  }
  return out;
}

const length = (text) => [...text].length;

/** The release in `path`, or a MetadataError with every problem. */
export function checkMetadata(path, text) {
  const problems = [];
  const version = basename(dirname(path));
  if (basename(path) !== "metadata.md" || !/^\d+\.\d+\.\d+$/.test(version)) {
    problems.push("the file must be releases/X.Y.Z/metadata.md");
  }
  const data = parseFrontmatter(text);
  if (data.version !== undefined && data.version !== version) {
    problems.push(`version is ${data.version} but the folder is ${version}`);
  }
  if (!["true", "false"].includes(data.released)) problems.push("released must be true or false");
  const date = data["release-date"] ?? "";
  const real =
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(Date.parse(date)) &&
    new Date(date).toISOString().startsWith(date);
  if (date !== "" && !real) problems.push("release-date must be blank or YYYY-MM-DD");

  const block = data["whats-new"];
  const { title = "", body = "", link = "" } = block ?? {};
  if (!block) problems.push("the whats-new block is missing");
  else {
    for (const key of Object.keys(block)) {
      if (!["title", "body", "link"].includes(key)) problems.push(`whats-new has an unknown key: ${key}`);
    }
    if (length(title.trim()) < 1 || length(title) > TITLE_MAX) {
      problems.push(`whats-new title must be 1 to ${TITLE_MAX} characters (it is ${length(title)})`);
    }
    if (body.trim() === "" || length(body) > BODY_MAX) {
      problems.push(`whats-new body must be 1 to ${BODY_MAX} characters (it is ${length(body)})`);
    }
    if (link !== "" && !/^https:\/\/\S+$/.test(link)) problems.push("whats-new link must start with https://");
    if ([title, body, link].some((t) => t.includes("\0"))) problems.push("whats-new must be plain text");
  }
  if (problems.length > 0) throw new MetadataError(problems.join("; "));
  return { version, released: data.released === "true", releaseDate: date, whatsNew: { title, body, link } };
}

export function main(argv, { read, write, say }) {
  const [command, path, ...extra] = argv;
  if (!["check", "released", "whats-new"].includes(command) || !path || extra.length > 0) {
    say(USAGE);
    return 2;
  }
  try {
    const text = read(path);
    if (command === "released") {
      // Only this key: a file not yet released needn't be valid.
      write(`${parseFrontmatter(text).released === "true"}\n`);
      return 0;
    }
    const release = checkMetadata(path, text);
    if (command === "check") write(`${path}: valid\n`);
    else {
      const { title, body, link } = release.whatsNew;
      write([release.version, title, body, link].map((v) => `${v}\0`).join(""));
    }
    return 0;
  } catch (error) {
    if (!(error instanceof MetadataError) && error.code !== "ENOENT") throw error;
    say(`${path}: ${error instanceof MetadataError ? error.message : "no such file"}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2), {
    read: (path) => readFileSync(path, "utf8"),
    write: (text) => process.stdout.write(text),
    say: console.error,
  });
}
