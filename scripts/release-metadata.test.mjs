// Run with: node --test scripts/release-metadata.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkMetadata, main, parseFrontmatter } from "./release-metadata.mjs";

const PATH = "releases/1.2.3/metadata.md";
const BLOCK = `whats-new:
  title: "Notices from us"            # 1–60 characters
  body: "See incidents, \\"maintenance\\" and more."
  link:                               # optional
`;
const file = ({ version = "1.2.3", released = "true", date = "2026-11-30", block = BLOCK } = {}) =>
  `---\nversion: ${version}\nreleased: ${released}\nrelease-date: ${date}\n${block}---\n\n# 1.2.3\n\nwhats-new: not frontmatter\n`;
const withBlock = (lines) => file({ block: `whats-new:\n${lines.map((l) => `  ${l}\n`).join("")}` });
const fails = (text, message, path = PATH) => assert.throws(() => checkMetadata(path, text), { message });

test("a valid file", () => {
  assert.deepEqual(checkMetadata(PATH, file()), {
    version: "1.2.3",
    released: true,
    releaseDate: "2026-11-30",
    whatsNew: { title: "Notices from us", body: 'See incidents, "maintenance" and more.', link: "" },
  });
  const draft = checkMetadata(PATH, file({ released: "false", date: "" }));
  assert.equal(draft.released, false);
  assert.equal(draft.releaseDate, "");
});

test("plain, single-quoted and linked values", () => {
  const { whatsNew } = checkMetadata(
    PATH,
    withBlock(["title: 'What''s new'", "body: It's faster  # why", "link: https://schmegettes.app/#new"]),
  );
  assert.deepEqual(whatsNew, { title: "What's new", body: "It's faster", link: "https://schmegettes.app/#new" });
});

test("the whats-new block is required", () => {
  fails(file({ block: "" }), /whats-new block is missing/);
  fails(file({ block: "whats-new: Hello\n" }), /on their own lines/);
  fails(withBlock(["title: Hi"]), /body must be 1 to 280/);
  fails(withBlock(["body: Hi"]), /title must be 1 to 60/);
  fails(withBlock(["title: Hi", "body: Hi", "kind: incident"]), /unknown key: kind/);
});

test("title and body limits, in characters", () => {
  const texts = (title, body) => withBlock([`title: ${JSON.stringify(title)}`, `body: ${JSON.stringify(body)}`]);
  assert.ok(checkMetadata(PATH, texts("x".repeat(60), "y".repeat(280))));
  assert.ok(checkMetadata(PATH, texts("🎉".repeat(60), "🎉".repeat(280))));
  fails(texts("x".repeat(61), "y"), /title must be 1 to 60 characters \(it is 61\)/);
  fails(texts("x", "y".repeat(281)), /body must be 1 to 280 characters \(it is 281\)/);
  fails(texts("  ", "y"), /title must be/);
});

test("a link is https", () => {
  fails(withBlock(["title: Hi", "body: Hi", 'link: "http://example.com"']), /must start with https/);
});

test("folder, version, released and release-date", () => {
  fails(file(), /must be releases\/X\.Y\.Z\/metadata\.md/, "releases/v1/metadata.md");
  fails(file({ version: "1.2.4" }), /version is 1\.2\.4 but the folder is 1\.2\.3/);
  fails(file({ released: "yes" }), /released must be true or false/);
  for (const date of ["30-11-2026", "2026-13-01", "2026-02-30", "soon"]) fails(file({ date }), /release-date/);
});

test("text it can't read is refused, never half-read", () => {
  fails("# no frontmatter\n", /no frontmatter/);
  fails(withBlock(["title: Hi", "body: |", "  two lines"]), /double quotes|can't read/);
  fails(withBlock(["title: Hi: there", "body: Hi"]), /double quotes/);
  fails(withBlock(['title: "Hi', "body: Hi"]), /double-quoted/);
  fails(withBlock(["title: Hi", "title: Ho", "body: Hi"]), /set twice/);
  assert.throws(() => parseFrontmatter("---\n  a: b\n---\n"), /unexpected indent/);
});

test("the command line", () => {
  const run = (argv, text = file()) => {
    const out = [];
    const err = [];
    const read = () => {
      if (text === null) throw Object.assign(new Error("gone"), { code: "ENOENT" });
      return text;
    };
    const code = main(argv, { read, write: (t) => out.push(t), say: (t) => err.push(t) });
    return { code, out: out.join(""), err: err.join("") };
  };
  assert.equal(run(["check", PATH]).code, 0);
  assert.equal(run(["whats-new", PATH]).out, '1.2.3\0Notices from us\0See incidents, "maintenance" and more.\0\0');
  assert.equal(run(["released", PATH]).out, "true\n");
  assert.equal(run(["released", PATH], file({ released: "false", block: "" })).out, "false\n");
  const bad = run(["whats-new", PATH], file({ block: "" }));
  assert.equal(bad.code, 1);
  assert.equal(bad.out, "", "nothing partial is printed");
  assert.match(bad.err, /whats-new block is missing/);
  assert.equal(run(["check", PATH], null).code, 1);
  assert.equal(run([]).code, 2);
  assert.equal(run(["check", PATH, "more"]).code, 2);
});
