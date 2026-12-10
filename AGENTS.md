# on/c Workspace Guide

## Verification Commands
- Typecheck & unit tests: `npm run typecheck && npm test`
- WebKit E2E tests: `HTTP_PROXY= HTTPS_PROXY= http_proxy= https_proxy= NO_PROXY=127.0.0.1,localhost npm run test:e2e`
- Rust tests & lints: `CARGO_TARGET_DIR=/tmp/onc-tauri-target cargo test --manifest-path src-tauri/Cargo.toml && CARGO_TARGET_DIR=/tmp/onc-tauri-target cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- Production web build: `npm run build`

## Releases & Public Release Notes
- Always follow [`.agents/rules/release-notes.md`](./.agents/rules/release-notes.md) and [`.agents/skills/release/SKILL.md`](./.agents/skills/release/SKILL.md) when cutting, drafting, or pushing a release.
- Write release notes for the **public eye** in plain English using standard categories (`New Features`, `UI Changes`, `Bug Fixes`, `Performance Optimizations`, `Security Patches`) and pass them via `./scripts/release.sh <X.Y.Z> --notes-file <path>`.
