# Releases

One folder per shipped version, kept on `production` permanently: `metadata.md`, `tickets.md`, `user-release-notes.md`, `internal-release-notes.md`. The process is in [release-strategy.md](../docs/system-docs/operations/release-strategy.md).

`metadata.md` starts with this frontmatter. Each value is on one line; put it in double quotes if it holds a colon.

```yaml
---
version: X.Y.Z
released: false                     # true in the sign-off PR
release-date:                       # YYYY-MM-DD in the sign-off PR
whats-new:
  title: "Notices from us"          # 1–60 characters
  body: "See incidents, …"          # 1–280 characters, plain text
  link:                             # optional, https:// only
---
```

The `whats-new` block is the in-app summary of `user-release-notes.md`. When the sign-off merges, `publish-whats-new.yml` posts it, once per version. Check the file before opening the release PR: `node scripts/release-metadata.mjs check releases/X.Y.Z/metadata.md`.
