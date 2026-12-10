# on/c Workspace Guide

## Verification Commands
- Full pre-push / pre-release gate: `./scripts/verify.sh` (or `npm run verify`)
- Typecheck (`src/` + `tsconfig.node.json`): `npm run typecheck`
- Lint & format check (Biome): `npm run lint && npm run format:check` (auto-format: `npm run format`)
- Unit tests (Vitest): `npm test`
- WebKit E2E tests: `HTTP_PROXY= HTTPS_PROXY= http_proxy= https_proxy= NO_PROXY=127.0.0.1,localhost npm run test:e2e`
- Rust formatting, tests & lints: `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check && CARGO_TARGET_DIR=/tmp/onc-tauri-target cargo test --manifest-path src-tauri/Cargo.toml && CARGO_TARGET_DIR=/tmp/onc-tauri-target cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- Dependency audits (npm prod + Rust): `npm run audit:npm && npm run audit:rust`
- Production web build: `npm run build`

## Push & Release CI/CD Flow
- Always follow [`.agents/rules/cicd-push-and-release.md`](./.agents/rules/cicd-push-and-release.md) whenever the user asks to **"push"** or **"release"**:
  - **"push"**: run `./scripts/verify.sh` locally first, push cleanly, and confirm `CI` (and `Pages` on `main`) via `gh run list --repo mj0lken/on-c --limit 5`.
  - **"release"**: follow [`.agents/rules/release-notes.md`](./.agents/rules/release-notes.md) and [`.agents/skills/release/SKILL.md`](./.agents/skills/release/SKILL.md), ensure `HEAD == origin/main`, and run `./scripts/release.sh <X.Y.Z> --notes-file <path>` so GitHub Actions `release.yml` handles the signed release, Homebrew tap update, and Pages deploy.
- Write release notes for the **public eye** in plain English using standard categories (`New Features`, `UI Changes`, `Bug Fixes`, `Performance Optimizations`, `Security Patches`) and pass them via `./scripts/release.sh <X.Y.Z> --notes-file <path>`.
