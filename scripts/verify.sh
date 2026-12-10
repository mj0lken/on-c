#!/usr/bin/env bash
# Shared local & CI verification gate for on/c.
set -euo pipefail

cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-/tmp/onc-tauri-target}"

step() { printf '\n==> %s\n' "$*"; }

step "Typecheck (src + node/e2e)"
npm run typecheck

step "Lint & format check (Biome)"
npm run lint
npm run format:check

step "Unit tests (Vitest)"
npm test

step "WebKit UI smoke tests (Playwright)"
HTTP_PROXY= HTTPS_PROXY= http_proxy= https_proxy= NO_PROXY=127.0.0.1,localhost npm run test:e2e

step "Rust formatting, tests & Clippy lints"
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings

step "Dependency audits (npm production + cargo)"
npm run audit:npm
if command -v cargo-audit >/dev/null; then
  cargo audit --file src-tauri/Cargo.lock
elif [[ "${VERIFY_ALLOW_MISSING_CARGO_AUDIT:-0}" == "1" ]]; then
  echo "verify: warning: cargo-audit isn't installed (brew install cargo-audit)" >&2
else
  echo "verify: cargo-audit isn't installed (brew install cargo-audit)" >&2
  exit 1
fi
