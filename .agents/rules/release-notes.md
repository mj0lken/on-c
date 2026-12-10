---
trigger: always_on
description: Enforce clear, jargon-free, categorized public release notes whenever cutting, drafting, or updating an on/c release.
---

# Public-Friendly Release Notes Policy

Whenever cutting, tagging, drafting, or updating a release of **on/c**:

1. **Follow the Release Skill**: Read and follow [`.agents/skills/release/SKILL.md`](../skills/release/SKILL.md).
2. **Write for the Public Eye**:
   - Write in plain, approachable English for everyday Mac and web users — explain *what improved for the user*, not internal implementation mechanics.
   - Avoid internal file paths, React hook/component names, Rust crate internals, or low-level jargon (e.g., write *"eliminated window flicker when opening `/char` and `/units`"* instead of *"fixed-canvas WKWebView setFrame synchronization"*).
3. **Use Standard Categories** (include only categories that have changes, in this order):
   - `## New Features`
   - `## UI Changes`
   - `## Bug Fixes`
   - `## Performance Optimizations`
   - `## Security Patches`
4. **Always Pass Curated Notes to the Release Script**:
   - Never rely on raw `git log` commit-subject scraping for an agent-driven release.
   - Draft the categorized markdown body (without hardcoding the binary `SHA-256` footer, which `scripts/release.sh` and `.github/workflows/release.yml` append automatically) and pass it via `./scripts/release.sh <X.Y.Z> --notes-file <path>`.
