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
PREVIOUS=$(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null || true)
if [[ -n "$PREVIOUS" ]]; then
  NEWEST=$(printf '%s\n%s\n' "${PREVIOUS#v}" "$VERSION" | sort -V | tail -1)
  [[ "$NEWEST" == "$VERSION" && "${PREVIOUS#v}" != "$VERSION" ]] || fail "$VERSION isn't newer than $PREVIOUS"
fi
if $LOCAL_PUBLISH || $DRY_RUN; then
  if gh auth status >/dev/null 2>&1; then
    if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then fail "a release (maybe a draft) called $TAG already exists"; fi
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
npm test
npm run build
if command -v cargo-audit >/dev/null; then
  cargo audit --file src-tauri/Cargo.lock
fi

step "Building $VERSION ($BUILD_NUMBER) and zipping"
VERSION="$VERSION" BUILD_NUMBER="$BUILD_NUMBER" ./scripts/build-app.sh
codesign --verify --deep --strict build/on-c.app
[[ "$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" build/on-c.app/Contents/Info.plist)" == "$VERSION" ]] \
  || fail "the built app doesn't say $VERSION"
rm -f "$ZIP"
ditto -c -k --sequesterRsrc --keepParent build/on-c.app "$ZIP"
SHA=$(shasum -a 256 "$ZIP" | cut -d' ' -f1)
echo "$ZIP  $SHA"

if [[ -f "$CASK" ]] && ($LOCAL_PUBLISH || $DRY_RUN); then
  step "Preparing the Homebrew cask"
  mkdir -p "$WORK/Casks"
  UPDATED="$WORK/Casks/on-c.rb"
  sed -E -e "s/^  version \".*\"$/  version \"$VERSION\"/" -e "s/^  sha256 \".*\"$/  sha256 \"$SHA\"/" "$CASK" > "$UPDATED"
  grep -qx "  version \"$VERSION\"" "$UPDATED" && grep -qx "  sha256 \"$SHA\"" "$UPDATED" \
    || fail "couldn't set the version and sha256 in $CASK; has its format changed?"
  diff -u "$CASK" "$UPDATED" || true
  brew style "$UPDATED"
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

append_release_footer() {
  local target_file="$1"
  if ! grep -q 'SHA-256 of ' "$target_file"; then
    {
      printf '\n'
      printf '**Requirements:** Apple Silicon Mac, macOS 13 (Ventura) or later — or use the [live web app](https://mj0lken.github.io/on-c/) in any modern browser.\n\n'
      printf '**Install or update:** Click the pulsing **↑** update icon in the **on/c** title bar to update in place, run `brew install --cask mj0lken/tap/on-c` (or `brew upgrade --cask on-c`), or unzip, drag **on-c.app** to Applications and open it. The app isn'\''t signed with a paid Apple Developer ID yet, so the first launch of a fresh download is blocked: click **Done**, then go to **System Settings › Privacy & Security** and click **Open Anyway**.\n\n'
      printf 'SHA-256 of `%s`: `%s`\n' "$(basename "$ZIP")" "$SHA"
    } >> "$target_file"
  fi
}

if [[ -n "$CURATED_BODY_FILE" ]]; then
  cp "$CURATED_BODY_FILE" "$WORK/notes.md" && mv "$WORK/notes.md" "$NOTES_PATH"
  append_release_footer "$NOTES_PATH"
else
  changes() {
    git log --no-merges --format='%s' "${PREVIOUS:+$PREVIOUS..}HEAD" \
      -- src src-tauri index.html package.json \
      | sed -nE "s/^$1(\([^)]*\))?: (.*)$/- \2/p"
  }
  FEAT=$(changes feat)
  FIXED=$(changes fix)
  PERF=$(changes perf)
  SEC=$(changes security)
  MAINT=$(git log --no-merges --format='%s' "${PREVIOUS:+$PREVIOUS..}HEAD" \
    | sed -nE 's/^(chore|ci)(\([^)]*\))?: (.*)$/- \3/p')
  {
    WROTE_ANY=false
    if [[ -n "$FEAT" ]]; then
      printf '## UI & Features\n%s\n' "$FEAT"
      WROTE_ANY=true
    fi
    if [[ -n "$FIXED" ]]; then
      $WROTE_ANY && printf '\n'
      printf '## Bug Fixes\n%s\n' "$FIXED"
      WROTE_ANY=true
    fi
    if [[ -n "$PERF" ]]; then
      $WROTE_ANY && printf '\n'
      printf '## Performance Optimizations\n%s\n' "$PERF"
      WROTE_ANY=true
    fi
    if [[ -n "$SEC" ]]; then
      $WROTE_ANY && printf '\n'
      printf '## Security Patches\n%s\n' "$SEC"
      WROTE_ANY=true
    fi
    if ! $WROTE_ANY; then
      if [[ -n "$MAINT" ]]; then
        printf '## Maintenance\n%s\n' "$MAINT"
      else
        printf '## Maintenance\n- Maintenance and polish\n'
      fi
    fi
  } > "$NOTES_PATH"
  append_release_footer "$NOTES_PATH"
fi
cat "$NOTES_PATH"

if $LOCAL_PUBLISH || ($DRY_RUN && [[ -f "$SIGNING_KEY" ]]); then
  step "Signing in-app updater bundle and writing latest.json"
  rm -f "$TARBALL" "$TARBALL_SIG" "$MANIFEST"
  COPYFILE_DISABLE=1 tar -czf "$TARBALL" -C build on-c.app
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" \
    npx tauri signer sign \
    -f "$SIGNING_KEY" \
    --app-version "$VERSION" \
    "$TARBALL" >/dev/null
  [[ -s "$TARBALL_SIG" ]] || fail "failed to generate updater signature at $TARBALL_SIG"

  PUB_DATE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  UPDATER_URL="https://github.com/$REPO/releases/download/$TAG/on-c.app.tar.gz"
  MANIFEST_VERSION="$VERSION" \
  MANIFEST_PUB_DATE="$PUB_DATE" \
  MANIFEST_URL="$UPDATER_URL" \
  MANIFEST_NOTES_FILE="$NOTES_PATH" \
  MANIFEST_SIG_FILE="$TARBALL_SIG" \
  MANIFEST_OUT="$MANIFEST" \
  node -e '
    const fs = require("node:fs");
    const signature = fs.readFileSync(process.env.MANIFEST_SIG_FILE, "utf8").trim();
    const notes = fs.readFileSync(process.env.MANIFEST_NOTES_FILE, "utf8").trim();
    const entry = {
      signature,
      url: process.env.MANIFEST_URL,
    };
    const manifest = {
      version: process.env.MANIFEST_VERSION,
      notes,
      pub_date: process.env.MANIFEST_PUB_DATE,
      platforms: {
        "darwin-aarch64": entry,
        "darwin-aarch64-app": entry,
      },
    };
    fs.writeFileSync(process.env.MANIFEST_OUT, JSON.stringify(manifest, null, 2) + "\n");
  '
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
gh release create "$TAG" "$ZIP" "$TARBALL" "$MANIFEST" --repo "$REPO" --draft --target "$TARGET" \
  --title "on/c $VERSION" --notes-file "$NOTES_PATH"
DONE="$DONE drafted"

step "Checking the uploaded release assets"
for REQUIRED_ASSET in "$(basename "$ZIP")" "$(basename "$TARBALL")" "$(basename "$MANIFEST")"; do
  FOUND_URL=$(gh api "repos/$REPO/releases?per_page=20" \
    --jq ".[] | select(.tag_name == \"$TAG\") | .assets[] | select(.name == \"$REQUIRED_ASSET\") | .url")
  [[ -n "$FOUND_URL" ]] || fail "can't find uploaded asset $REQUIRED_ASSET on the draft release"
done
ASSET_URL=$(gh api "repos/$REPO/releases?per_page=20" \
  --jq ".[] | select(.tag_name == \"$TAG\") | .assets[] | select(.name == \"$(basename "$ZIP")\") | .url")
[[ -n "$ASSET_URL" ]] || fail "can't find the uploaded zip on the draft release"
gh api -H "Accept: application/octet-stream" "$ASSET_URL" > "$WORK/uploaded.zip"
[[ "$(shasum -a 256 "$WORK/uploaded.zip" | cut -d' ' -f1)" == "$SHA" ]] \
  || fail "the uploaded zip doesn't match the local one"
echo "matches $SHA"
gh release edit "$TAG" --repo "$REPO" --draft=false --latest
DONE="$DONE published"
git fetch -q origin --tags

step "Updating the Homebrew cask"
cp "$UPDATED" "$CASK"
git -C "$TAP_DIR" commit -q -m "on-c $VERSION" -- Casks/on-c.rb
git -C "$TAP_DIR" push -q
DONE="$DONE tap-pushed"

step "Done"
echo "Release:  https://github.com/$REPO/releases/tag/$TAG"
echo "Website:  https://mj0lken.github.io/on-c/"
echo "Homebrew: brew install --cask mj0lken/tap/on-c"
