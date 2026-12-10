#!/usr/bin/env bash
# Cuts a release of on/c.
#
#   scripts/release.sh 1.2.3                     # runs tests + local build check, then pushes tag v1.2.3 for GitHub Actions to publish
#   scripts/release.sh 1.2.3 --dry-run           # everything local (tests, build, zip, notes, cask check), nothing tagged or published
#   scripts/release.sh 1.2.3 --local             # publishes directly from this machine and updates local ../homebrew-tap
#   scripts/release.sh 1.2.3 --local --notes-file x.md
#
# For --local (or cask checks in --dry-run), expects ../homebrew-tap checked out next to this repo, or TAP_DIR set.
set -euo pipefail

VERSION="${1:-}"
[[ $# -gt 0 ]] && shift
DRY_RUN=false
LOCAL_PUBLISH=false
NOTES_FILE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true ;;
    --local) LOCAL_PUBLISH=true ;;
    --notes-file)
      NOTES_FILE="$(cd "$(dirname "${2:?--notes-file needs a file}")" && pwd)/$(basename "$2")"
      [[ -f "$NOTES_FILE" ]] || { echo "release: no notes file at $2" >&2; exit 2; }
      shift ;;
    *) echo "release: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

cd "$(dirname "$0")/.."
# shellcheck source=scripts/release-lib.sh
source ./scripts/release-lib.sh

REPO="mj0lken/on-c"
TAP_DIR="${TAP_DIR:-$(cd .. && pwd)/homebrew-tap}"
CASK="$TAP_DIR/Casks/on-c.rb"
SIGNING_KEY="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/onc.key}"

fail() { echo "release: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }
require() { if $DRY_RUN; then echo "(dry run) warning: $1"; else fail "$1"; fi }

[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "usage: scripts/release.sh X.Y.Z [--dry-run] [--local] [--notes-file FILE]"
TAG="v$VERSION"
ZIP="build/on-c-$VERSION-arm64.zip"
TARBALL="build/on-c.app.tar.gz"
TARBALL_SIG="build/on-c.app.tar.gz.sig"
MANIFEST="build/latest.json"
NOTES_PATH="build/release-notes-$VERSION.md"
PREPARED_CASK="build/on-c-$VERSION.cask.rb"
WORK=$(mktemp -d)

DONE=""
cleanup() {
  local status=$?
  if [[ $status -ne 0 && -n "$DONE" ]]; then
    echo >&2
    echo "release: stopped after: ${DONE# }" >&2
    case "$DONE" in
      *tap-pushed*) ;;
      *published*) echo "  The release is public but the cask isn't updated. Finish with:" >&2
                   echo "    cp $PREPARED_CASK $CASK && git -C $TAP_DIR commit -am 'on-c $VERSION' && git -C $TAP_DIR push" >&2 ;;
      *drafted*)   echo "  A draft release exists (not public, no tag yet). Delete it and run again:" >&2
                   echo "    gh release delete $TAG --repo $REPO --yes" >&2 ;;
    esac
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

step "Checking the repository and tools"
[[ "$(git branch --show-current)" == "main" ]] || require "not on main"
[[ -z "$(git status --porcelain)" ]] || require "uncommitted changes; the release builds what's committed"
git fetch -q origin --tags
[[ "$(git rev-parse HEAD)" == "$(git rev-parse origin/main)" ]] || require "HEAD isn't origin/main; pull first"
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then fail "$TAG already exists"; fi
PREVIOUS=$(onc_resolve_previous_tag "$TAG")
if [[ -n "$PREVIOUS" ]]; then
  NEWEST=$(printf '%s\n%s\n' "${PREVIOUS#v}" "$VERSION" | sort -V | tail -1)
  [[ "$NEWEST" == "$VERSION" && "${PREVIOUS#v}" != "$VERSION" ]] || fail "$VERSION isn't newer than $PREVIOUS"
fi
if $LOCAL_PUBLISH || $DRY_RUN; then
  if gh auth status >/dev/null 2>&1; then
    if EXISTING_REL=$(gh release view "$TAG" --repo "$REPO" --json isDraft 2>/dev/null); then
      IS_DRAFT=$(EXISTING_REL="$EXISTING_REL" node -e 'process.stdout.write(JSON.parse(process.env.EXISTING_REL).isDraft ? "true" : "false")')
      if [[ "$IS_DRAFT" == "true" ]]; then
        fail "draft release $TAG already exists; delete it with: gh release delete $TAG --repo $REPO --yes"
      else
        fail "release $TAG is already published"
      fi
    fi
  elif $LOCAL_PUBLISH; then
    fail "gh isn't signed in (gh auth login)"
  else
    echo "(dry run) warning: gh isn't signed in (gh auth login)"
  fi
fi
if $LOCAL_PUBLISH; then
  [[ -f "$CASK" ]] || fail "no cask at $CASK; set TAP_DIR to the homebrew-tap checkout"
  [[ -f "$SIGNING_KEY" ]] || fail "no updater signing key at $SIGNING_KEY; generate one with: npm run tauri -- signer generate -w ~/.tauri/onc.key"
  [[ -z "$(git -C "$TAP_DIR" status --porcelain)" ]] || fail "the tap has uncommitted changes"
  git -C "$TAP_DIR" pull -q --ff-only
fi
command -v cargo-audit >/dev/null || require "cargo-audit isn't installed (brew install cargo-audit)"
TARGET=$(git rev-parse HEAD)
BUILD_NUMBER=$(git rev-list --count HEAD)

step "Testing"
VERIFY_ALLOW_MISSING_CARGO_AUDIT=$($DRY_RUN && echo 1 || echo 0) ./scripts/verify.sh
npm run build

step "Building $VERSION ($BUILD_NUMBER) and zipping"
onc_package_macos_app "$VERSION" "$BUILD_NUMBER" "$ZIP"
SHA="$ONC_PACKAGE_SHA"
echo "$ZIP  $SHA"

if [[ -f "$CASK" ]] && ($LOCAL_PUBLISH || $DRY_RUN); then
  step "Preparing the Homebrew cask"
  mkdir -p "$WORK/Casks"
  UPDATED="$WORK/Casks/on-c.rb"
  onc_render_homebrew_cask "$CASK" "$UPDATED" "$VERSION" "$SHA"
  diff -u "$CASK" "$UPDATED" || true
  cp "$UPDATED" "$PREPARED_CASK"
elif $DRY_RUN; then
  echo "(dry run) skipping local cask check (no cask at $CASK)"
fi

step "Writing release notes"
CURATED_BODY_FILE=""
if [[ -n "$NOTES_FILE" ]]; then
  CURATED_BODY_FILE="$NOTES_FILE"
elif [[ -f "docs/releases/$TAG.md" ]]; then
  CURATED_BODY_FILE="docs/releases/$TAG.md"
fi

onc_write_release_notes "$VERSION" "$TAG" "$ZIP" "$SHA" "$NOTES_PATH" "$CURATED_BODY_FILE" false
cat "$NOTES_PATH"

if $LOCAL_PUBLISH || ($DRY_RUN && [[ -f "$SIGNING_KEY" ]]); then
  step "Signing in-app updater bundle and writing latest.json"
  SIGNING_KEY_FILE="$SIGNING_KEY" \
    onc_sign_updater_and_manifest "$VERSION" "$TAG" "$REPO" "$NOTES_PATH" "$TARBALL" "$TARBALL_SIG" "$MANIFEST"
  echo "$TARBALL ($(wc -c < "$TARBALL" | tr -d ' ') bytes) + $MANIFEST"
fi

if $DRY_RUN; then
  step "Done (dry run)"
  echo "Nothing was tagged, published or pushed."
  exit 0
fi

if ! $LOCAL_PUBLISH; then
  step "Tagging $TAG at ${TARGET:0:7} and triggering GitHub Actions release"
  if [[ -n "$CURATED_BODY_FILE" ]]; then
    {
      printf 'on/c %s\n\n' "$VERSION"
      cat "$CURATED_BODY_FILE"
    } | git tag -a --cleanup=verbatim "$TAG" "$TARGET" -F -
  else
    git tag -a "$TAG" "$TARGET" -m "on/c $VERSION"
  fi
  git push origin "$TAG"
  step "Done"
  echo "Pushed $TAG — GitHub Actions will build, sign, publish the release, and update homebrew-tap:"
  echo "  https://github.com/$REPO/actions/workflows/release.yml"
  exit 0
fi

step "Publishing $TAG from ${TARGET:0:7} (local mode)"
onc_create_draft_release "$REPO" "$TAG" "$TARGET" "$VERSION" "$NOTES_PATH" "$ZIP" "$TARBALL" "$MANIFEST" false
DONE="$DONE drafted"

step "Checking the uploaded release assets"
onc_verify_and_publish_release "$REPO" "$TAG" "$SHA" "$ZIP" "$TARBALL" "$MANIFEST" "$WORK"
echo "matches $SHA"
DONE="$DONE published"
git fetch -q origin --tags

step "Updating the Homebrew cask"
onc_commit_and_push_tap "$TAP_DIR" "$VERSION" "$SHA" false
DONE="$DONE tap-pushed"

step "Done"
echo "Release:  https://github.com/$REPO/releases/tag/$TAG"
echo "Website:  https://mj0lken.github.io/on-c/"
echo "Homebrew: brew install --cask mj0lken/tap/on-c"
