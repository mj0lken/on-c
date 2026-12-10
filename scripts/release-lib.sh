#!/usr/bin/env bash
# Shared macOS release stage helpers sourced by `scripts/release.sh` and
# `.github/workflows/release.yml`.

onc_resolve_previous_tag() {
  local tag="${1:-}"
  git tag --merged HEAD --list 'v[0-9]*.[0-9]*.[0-9]*' --sort=-v:refname \
    | { if [[ -n "$tag" ]]; then grep -Fxv "$tag"; else cat; fi; } \
    | head -n 1 || true
}

# Builds `build/on-c.app`, verifies codesign & Info.plist version, zips to `$zip_out`,
# and exports `ONC_PACKAGE_SHA` with the zip's SHA-256 digest.
onc_package_macos_app() {
  local version="$1"
  local build_number="$2"
  local zip_out="$3"

  VERSION="$version" BUILD_NUMBER="$build_number" ./scripts/build-app.sh
  codesign --verify --deep --strict build/on-c.app

  local plist_ver
  plist_ver=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" build/on-c.app/Contents/Info.plist)
  if [[ "$plist_ver" != "$version" ]]; then
    echo "release: expected CFBundleShortVersionString=$version, got $plist_ver" >&2
    return 1
  fi

  rm -f "$zip_out"
  ditto -c -k --sequesterRsrc --keepParent build/on-c.app "$zip_out"
  ONC_PACKAGE_SHA=$(shasum -a 256 "$zip_out" | cut -d' ' -f1)
}

onc_append_release_footer() {
  local target_file="$1"
  local zip_path="$2"
  local sha="$3"

  if ! grep -q 'SHA-256 of ' "$target_file"; then
    {
      printf '\n'
      printf '**Requirements:** Apple Silicon Mac, macOS 13 (Ventura) or later — or use the [live web app](https://mj0lken.github.io/on-c/) in any modern browser.\n\n'
      printf '**Install or update:** Click the pulsing **↑** update icon in the **on/c** title bar to update in place, run `brew install --cask mj0lken/tap/on-c` (or `brew upgrade --cask on-c`), or unzip, drag **on-c.app** to Applications and open it. The app isn'\''t signed with a paid Apple Developer ID yet, so the first launch of a fresh download is blocked: click **Done**, then go to **System Settings › Privacy & Security** and click **Open Anyway**.\n\n'
      printf 'SHA-256 of `%s`: `%s`\n' "$(basename "$zip_path")" "$sha"
    } >> "$target_file"
  fi
}

# Writes curated or auto-generated release notes to `$notes_out` and appends the standard footer.
# Args: version tag zip_path sha notes_out [curated_body_file] [read_tag_body]
onc_write_release_notes() {
  local version="$1"
  local tag="$2"
  local zip_path="$3"
  local sha="$4"
  local notes_out="$5"
  local curated_body_file="${6:-}"
  local read_tag_body="${7:-false}"

  local previous
  previous=$(onc_resolve_previous_tag "$tag")

  local curated_body=""
  if [[ -n "$curated_body_file" && -f "$curated_body_file" ]]; then
    curated_body=$(cat "$curated_body_file")
  elif [[ -f "docs/releases/$tag.md" ]]; then
    curated_body=$(cat "docs/releases/$tag.md")
  elif [[ "$read_tag_body" == "true" ]]; then
    curated_body=$(git for-each-ref "refs/tags/$tag" --format='%(contents:body)' | sed -e '/./,$!d')
  fi

  if [[ -n "$curated_body" ]]; then
    printf '%s\n' "$curated_body" > "$notes_out"
  else
    _onc_log_changes() {
      git log --no-merges --format='%s' "${previous:+$previous..}HEAD" \
        -- src src-tauri index.html package.json \
        | sed -nE "s/^$1(\([^)]*\))?: (.*)$/- \2/p"
    }
    local feat fixed perf sec maint wrote_any=false
    feat=$(_onc_log_changes feat)
    fixed=$(_onc_log_changes fix)
    perf=$(_onc_log_changes perf)
    sec=$(_onc_log_changes security)
    maint=$(git log --no-merges --format='%s' "${previous:+$previous..}HEAD" \
      | sed -nE 's/^(chore|ci)(\([^)]*\))?: (.*)$/- \3/p')

    {
      if [[ -n "$feat" ]]; then
        printf '## UI & Features\n%s\n' "$feat"
        wrote_any=true
      fi
      if [[ -n "$fixed" ]]; then
        $wrote_any && printf '\n'
        printf '## Bug Fixes\n%s\n' "$fixed"
        wrote_any=true
      fi
      if [[ -n "$perf" ]]; then
        $wrote_any && printf '\n'
        printf '## Performance Optimizations\n%s\n' "$perf"
        wrote_any=true
      fi
      if [[ -n "$sec" ]]; then
        $wrote_any && printf '\n'
        printf '## Security Patches\n%s\n' "$sec"
        wrote_any=true
      fi
      if ! $wrote_any; then
        if [[ -n "$maint" ]]; then
          printf '## Maintenance\n%s\n' "$maint"
        else
          printf '## Maintenance\n- Maintenance and polish\n'
        fi
      fi
    } > "$notes_out"
  fi

  onc_append_release_footer "$notes_out" "$zip_path" "$sha"
}

# Packages `on-c.app.tar.gz`, signs it with Tauri signer, and writes `latest.json`.
# Expects either `SIGNING_KEY_FILE` (local key path) or `SIGNING_KEY_CONTENT` (inline key secret) in env.
onc_sign_updater_and_manifest() {
  local version="$1"
  local tag="$2"
  local repo="$3"
  local notes_path="$4"
  local tarball="$5"
  local tarball_sig="$6"
  local manifest="$7"

  rm -f "$tarball" "$tarball_sig" "$manifest"
  COPYFILE_DISABLE=1 tar -czf "$tarball" -C build on-c.app

  if [[ -n "${SIGNING_KEY_FILE:-}" ]]; then
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" \
      npx tauri signer sign \
      -f "$SIGNING_KEY_FILE" \
      --app-version "$version" \
      "$tarball" >/dev/null
  elif [[ -n "${SIGNING_KEY_CONTENT:-}" ]]; then
    TAURI_SIGNING_PRIVATE_KEY="$(printf '%s' "$SIGNING_KEY_CONTENT" | tr -d '\r\n')" \
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" \
      npx tauri signer sign \
      --app-version "$version" \
      "$tarball" >/dev/null
  else
    echo "release: missing SIGNING_KEY_FILE or SIGNING_KEY_CONTENT" >&2
    return 1
  fi

  if [[ ! -s "$tarball_sig" ]]; then
    echo "release: failed to generate updater signature at $tarball_sig" >&2
    return 1
  fi

  local pub_date updater_url
  pub_date="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  updater_url="https://github.com/$repo/releases/download/$tag/on-c.app.tar.gz"

  MANIFEST_VERSION="$version" \
  MANIFEST_PUB_DATE="$pub_date" \
  MANIFEST_URL="$updater_url" \
  MANIFEST_NOTES_FILE="$notes_path" \
  MANIFEST_SIG_FILE="$tarball_sig" \
  MANIFEST_OUT="$manifest" \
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
}

# Creates a draft GitHub Release with all 3 assets (optionally replacing an existing draft).
onc_create_draft_release() {
  local repo="$1"
  local tag="$2"
  local target_commit="$3"
  local version="$4"
  local notes_path="$5"
  local zip="$6"
  local tarball="$7"
  local manifest="$8"
  local replace_existing_draft="${9:-false}"

  if [[ "$replace_existing_draft" == "true" ]]; then
    local existing_rel is_draft
    if existing_rel=$(gh release view "$tag" --repo "$repo" --json isDraft 2>/dev/null); then
      is_draft=$(EXISTING_REL="$existing_rel" node -e 'process.stdout.write(JSON.parse(process.env.EXISTING_REL).isDraft ? "true" : "false")')
      if [[ "$is_draft" != "true" ]]; then
        echo "release: published release $tag already exists; refusing to delete." >&2
        return 1
      fi
      gh release delete "$tag" --repo "$repo" --yes
    fi
  fi

  gh release create "$tag" "$zip" "$tarball" "$manifest" \
    --repo "$repo" \
    --draft \
    --target "$target_commit" \
    --title "on/c $version" \
    --notes-file "$notes_path"
}

# Verifies uploaded assets and zip SHA-256 on the draft release, then promotes it to latest.
onc_verify_and_publish_release() {
  local repo="$1"
  local tag="$2"
  local sha="$3"
  local zip="$4"
  local tarball="$5"
  local manifest="$6"
  local temp_dir="$7"

  local rel_json asset_url uploaded_sha
  rel_json=$(gh release view "$tag" --repo "$repo" --json assets)
  asset_url=$(REL_JSON="$rel_json" \
    ZIP_NAME="$(basename "$zip")" \
    TARBALL_NAME="$(basename "$tarball")" \
    MANIFEST_NAME="$(basename "$manifest")" \
    node -e '
      const rel = JSON.parse(process.env.REL_JSON);
      const byName = new Map((rel.assets || []).filter((a) => a.state === "uploaded").map((a) => [a.name, a]));
      for (const required of [process.env.ZIP_NAME, process.env.TARBALL_NAME, process.env.MANIFEST_NAME]) {
        if (!byName.has(required)) {
          console.error(`release: missing uploaded asset ${required}`);
          process.exit(1);
        }
      }
      process.stdout.write(byName.get(process.env.ZIP_NAME).apiUrl);
    ')

  if [[ -z "$asset_url" ]]; then
    echo "release: cannot find uploaded zip on draft release" >&2
    return 1
  fi

  gh api -H "Accept: application/octet-stream" "$asset_url" > "$temp_dir/uploaded.zip"
  uploaded_sha=$(shasum -a 256 "$temp_dir/uploaded.zip" | cut -d' ' -f1)
  rm -f "$temp_dir/uploaded.zip"
  if [[ "$uploaded_sha" != "$sha" ]]; then
    echo "release: uploaded zip SHA mismatch ($uploaded_sha != $sha)" >&2
    return 1
  fi

  gh release edit "$tag" --repo "$repo" --draft=false --latest
}

# Renders an updated Homebrew cask file and validates it with `brew style`.
onc_render_homebrew_cask() {
  local cask_src="$1"
  local cask_out="$2"
  local version="$3"
  local sha="$4"

  sed -E \
    -e "s/^  version \".*\"$/  version \"$version\"/" \
    -e "s/^  sha256 \".*\"$/  sha256 \"$sha\"/" \
    "$cask_src" > "$cask_out"

  if ! grep -qx "  version \"$version\"" "$cask_out" || ! grep -qx "  sha256 \"$sha\"" "$cask_out"; then
    echo "release: couldn't set version and sha256 in $cask_src; has its format changed?" >&2
    return 1
  fi

  brew style "$cask_out"
}

# Updates Casks/on-c.rb inside `$tap_dir`, commits, and pushes if changed.
onc_commit_and_push_tap() {
  local tap_dir="$1"
  local version="$2"
  local sha="$3"
  local configure_bot_git="${4:-false}"

  local cask_file="$tap_dir/Casks/on-c.rb"
  local tmp_cask
  tmp_cask=$(mktemp)
  onc_render_homebrew_cask "$cask_file" "$tmp_cask" "$version" "$sha"
  mv "$tmp_cask" "$cask_file"

  if git -C "$tap_dir" diff --quiet -- Casks/on-c.rb; then
    echo "Cask already at $version ($sha); nothing to commit."
    return 0
  fi

  if [[ "$configure_bot_git" == "true" ]]; then
    git -C "$tap_dir" config user.name "github-actions[bot]"
    git -C "$tap_dir" config user.email "41898282+github-actions[bot]@users.noreply.github.com"
  fi
  git -C "$tap_dir" add Casks/on-c.rb
  git -C "$tap_dir" commit -q -m "on-c $version" -- Casks/on-c.rb
  git -C "$tap_dir" push -q
}
