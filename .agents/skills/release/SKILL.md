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

Run the shared verification suite before cutting a tag:
```bash
./scripts/verify.sh
```
This runs TypeScript typechecks (`src/` + `tsconfig.node.json`), Biome lint & format checks, Vitest unit tests, Playwright WebKit E2E tests, `cargo fmt --check`, `cargo test`, `cargo clippy --all-targets -- -D warnings`, `npm run audit:npm`, and `cargo audit`.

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
   This runs `./scripts/verify.sh`, builds and verifies `build/on-c.app` + codesign, embeds the curated release notes into the annotated `v<X.Y.Z>` tag (`--cleanup=verbatim`), and pushes `v<X.Y.Z>` to `origin` so GitHub Actions (`release.yml`) builds, signs `latest.json`, verifies assets, publishes the GitHub Release, updates `mj0lken/homebrew-tap`, and automatically triggers `pages.yml`.
2. Verify the annotated tag preserved all Markdown headings verbatim:
   ```bash
   git for-each-ref "refs/tags/v<X.Y.Z>" --format='%(contents:body)'
   ```
3. Verify the `Release` workflow run is active on GitHub Actions (`release.yml` dispatches `pages.yml` automatically after publishing):
   ```bash
   gh run list --repo mj0lken/on-c --limit 5
   ```
