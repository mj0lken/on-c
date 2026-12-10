---
trigger: always_on
description: Enforce the verified CI/CD workflow whenever the user asks to "push" or "release" on/c.
---

# Push & Release CI/CD Policy

Whenever the user asks to **"push"** or **"release"** in this repository, always route through the full verified CI/CD flow below.

## When the User Says "push" (e.g., "push", "commit and push", "push to main")

1. **Run the Full Local Verification Gate First**:
   - Run `./scripts/verify.sh` (`npm run verify`) before pushing. This checks TypeScript (`src/` + `tsconfig.node.json`), Biome lint & format, Vitest unit tests, Playwright WebKit E2E tests, `cargo fmt --check`, `cargo test`, `cargo clippy --all-targets -- -D warnings`, `npm run audit:npm`, and `cargo audit`.
   - Fix any failures before pushing. Never bypass checks or push unformatted/broken code.
2. **Commit & Push Cleanly**:
   - Ensure changes are cleanly committed on the intended branch and run `git push`.
3. **Confirm GitHub Actions CI/CD Started Cleanly**:
   - Check the triggered `CI` (and `Pages`, when pushing to `main`) runs via:
     ```bash
     gh run list --repo mj0lken/on-c --limit 5
     ```

## When the User Says "release" (e.g., "release", "cut a release", "ship a new version")

1. **Follow the Release Runbook & Notes Policy**:
   - Read and follow [`.agents/skills/release/SKILL.md`](../skills/release/SKILL.md) and [`.agents/rules/release-notes.md`](./release-notes.md).
2. **Ensure `origin/main` Is Up to Date**:
   - Confirm all commits to include in the release are committed and pushed to `origin/main` first (`HEAD == origin/main` and clean `git status --porcelain`).
3. **Cut via the GitHub Actions CI/CD Tag-Push Flow**:
   - Draft public-friendly categorized release notes outside the repository working tree (e.g., `/tmp/onc-release-notes-<X.Y.Z>.md`) and run:
     ```bash
     ./scripts/release.sh <X.Y.Z> --notes-file /tmp/onc-release-notes-<X.Y.Z>.md
     ```
   - Never pass `--local` unless the user explicitly asks for a local publish.
   - This runs `./scripts/verify.sh`, builds and verifies `build/on-c.app` + codesign, creates the verbatim annotated `v<X.Y.Z>` tag, and pushes the tag so `.github/workflows/release.yml` builds, signs `latest.json`, verifies uploaded assets, publishes the GitHub Release, bumps `mj0lken/homebrew-tap`, and triggers `pages.yml`.
4. **Verify Workflow Runs**:
   - Confirm the `Release` workflow run is active via:
     ```bash
     gh run list --repo mj0lken/on-c --limit 5
     ```
