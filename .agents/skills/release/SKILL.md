---
name: release
description: >-
  Cut, verify, and publish an on/c release (macOS desktop app, Tauri in-app updater manifest,
  Homebrew tap, and GitHub Pages web deploy) with clear, categorized, public-friendly release notes.
  Use whenever the user asks to cut, tag, publish, or push a new release or draft release notes.
---

# Release Runbook for on/c

Use this runbook whenever cutting a new release of **on/c**. Versions are stamped from the Git release tag (`vX.Y.Z`) by `vite.config.ts` and `scripts/build-app.sh` — do not bump `package.json` manually.

## 1. Stop Dev Daemons & Verify Clean Tree

1. Stop any running `tauri:dev` or Vite dev server background tasks so Cargo does not contend on `/tmp/onc-tauri-target`.
2. Confirm you are on `main`, the working tree is completely clean, and `HEAD` matches `origin/main`:
   ```bash
   git fetch origin --tags
   git status -sb
   ```

## 2. Choose the Next Semantic Version (`X.Y.Z`)

Inspect the latest tag and commits since that tag:
```bash
PREV=$(git describe --tags --abbrev=0 --match 'v*')
echo "Previous tag: $PREV"
git log "$PREV..HEAD" --oneline
```

- Patch (`X.Y.Z+1`): bug fixes, UI polish, performance optimizations, security patches.
- Minor (`X.Y+1.0`): new user-facing features or workflows.

## 3. Run Quality Gates

Run all verification checks before cutting a tag:
```bash
npm run typecheck && npm test
CARGO_TARGET_DIR=/tmp/onc-tauri-target cargo test --manifest-path src-tauri/Cargo.toml
CARGO_TARGET_DIR=/tmp/onc-tauri-target cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
HTTP_PROXY= HTTPS_PROXY= http_proxy= https_proxy= NO_PROXY=127.0.0.1,localhost npm run test:e2e
```

## 4. Author Public-Friendly Categorized Release Notes

Translate the commits in `$PREV..HEAD` into clear, benefit-oriented release notes for everyday Mac and web users.

### Standard Categories (include only non-empty categories, in order)
- `## New Features`
- `## UI Changes`
- `## Bug Fixes`
- `## Performance Optimizations`
- `## Security Patches`

### Translation Guidelines

| Raw Commit (Avoid) | Public-Friendly Release Note (Prefer) |
| :--- | :--- |
| `fix(tauri): eliminate macOS side-wing toggle flicker via fixed-canvas WKWebView` | Fixed a brief window flicker on macOS when opening or closing the `/char` and `/units` side panels — the main calculator sheet now stays still as side panels expand and collapse. |
| `perf: code-split bundles, trim fonts to WOFF2, and eliminate resize/typing bottlenecks` | Faster startup on both desktop and web, and smoother typing and resizing in longer sheets. |
| `feat(security): harden CSP & exports, guard prototype lookups` | Enabled a strict Content Security Policy (CSP) and hardened Markdown and CSV exports so special characters cannot break formatting or trigger unintended spreadsheet formulas. |

- Write the curated notes body to a temporary/scratch file **outside** the repository working tree (e.g., `/tmp/onc-release-notes-<X.Y.Z>.md`) so `git status --porcelain` stays clean — or commit it at `docs/releases/v<X.Y.Z>.md` before tagging.
- Do **not** include the `**Requirements:**`, `**Install or update:**`, or `SHA-256` footer in the curated notes body; `scripts/release.sh` and `.github/workflows/release.yml` append that footer automatically with the exact checksum of the built `on-c-<X.Y.Z>-arm64.zip`.

## 5. Cut & Push the Release

1. Run the release script with `--notes-file`:
   ```bash
   ./scripts/release.sh <X.Y.Z> --notes-file /tmp/onc-release-notes-<X.Y.Z>.md
   ```
   This runs tests, `cargo audit`, builds and verifies `build/on-c.app`, embeds the curated release notes into the annotated `v<X.Y.Z>` tag (`--cleanup=verbatim`), and pushes `v<X.Y.Z>` to `origin` so GitHub Actions builds, signs `latest.json`, publishes the GitHub Release, updates `mj0lken/homebrew-tap`, and triggers `pages.yml`.
2. Verify the annotated tag preserved all Markdown headings verbatim:
   ```bash
   git for-each-ref "refs/tags/v<X.Y.Z>" --format='%(contents:body)'
   ```
3. Dispatch the web deploy workflow and verify both `Release` and `Pages` runs are active:
   ```bash
   gh workflow run pages.yml --repo mj0lken/on-c
   gh run list --repo mj0lken/on-c --limit 5
   ```
