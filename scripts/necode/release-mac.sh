#!/usr/bin/env bash
# Builds, signs, notarizes and publishes a Necode macOS release to GitHub Releases.
# Installed copies find it through their built-in updater (Settings shows "Update").
#
# Usage: scripts/necode/release-mac.sh [version]
#   version defaults to the latest GitHub release with its patch number bumped.
# Needs: ~/.config/necode/asc.env (App Store Connect API key, used for notarization),
#        a Developer ID Application certificate in the keychain, gh logged in.
set -euo pipefail

REPO="PabloDeRosacruz33/necode"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
export PATH="$ROOT/node_modules/.bin:/opt/homebrew/opt/node@24/bin:$PATH"

set -a
# shellcheck disable=SC1090
. "$HOME/.config/necode/asc.env"
set +a

# Necode's own features must still work (an upstream merge can unhook them) before publishing.
"$ROOT/scripts/necode/check-necode.sh"

if [ "${1:-}" != "" ]; then
  VERSION="$1"
else
  LATEST="$(gh release list --repo "$REPO" --limit 1 --json tagName --jq '.[0].tagName' 2>/dev/null || true)"
  LATEST="${LATEST#v}"
  if [ -z "$LATEST" ]; then
    VERSION="0.1.0"
  else
    IFS=. read -r MAJOR MINOR PATCH <<<"$LATEST"
    VERSION="$MAJOR.$MINOR.$((PATCH + 1))"
  fi
fi
echo "Releasing Necode $VERSION"

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Commit your changes first: the release is built from HEAD." >&2
  exit 1
fi
TARGET_BRANCH="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null | sed 's#^origin/##' || true)"
if [ -z "$TARGET_BRANCH" ]; then
  TARGET_BRANCH="$(git rev-parse --abbrev-ref HEAD)"
fi
git push origin "HEAD:$TARGET_BRANCH"

# The server reports its package version to clients, which wait for it after an update; without
# this every build said 0.1.0 and "update everything" never saw the Mac mini come back.
node scripts/update-release-package-versions.ts "$VERSION"
trap 'git checkout -- apps/server/package.json apps/desktop/package.json apps/web/package.json packages/contracts/package.json 2>/dev/null || true' EXIT

export APPLE_API_KEY="$ASC_KEY_PATH" APPLE_API_KEY_ID="$ASC_KEY_ID" APPLE_API_ISSUER="$ASC_ISSUER_ID"
export T3CODE_DESKTOP_SIGNED=true T3CODE_DESKTOP_UPDATE_REPOSITORY="$REPO"
node scripts/build-desktop-artifact.ts --platform mac --target dmg --arch arm64 --build-version "$VERSION"

ASSETS=(
  "release/Necode-$VERSION-arm64.dmg"
  "release/Necode-$VERSION-arm64.dmg.blockmap"
  "release/Necode-$VERSION-arm64.zip"
  "release/Necode-$VERSION-arm64.zip.blockmap"
  "release/latest-mac.yml"
)
for asset in "${ASSETS[@]}"; do
  [ -f "$asset" ] || { echo "Missing build output: $asset" >&2; exit 1; }
done

gh release create "v$VERSION" "${ASSETS[@]}" \
  --repo "$REPO" \
  --target "$(git rev-parse HEAD)" \
  --title "Necode $VERSION" \
  --notes "Necode $VERSION for macOS (Apple silicon)."
echo "Published v$VERSION. Installed copies will offer the update."

# Each build is hundreds of megabytes and lives on GitHub; keep only this one and the previous.
ls -t release/Necode-*-arm64.* 2>/dev/null \
  | sed -E 's/.*Necode-([0-9.]+)-arm64.*/\1/' | awk '!seen[$0]++' | tail -n +3 \
  | while read -r old; do rm -f release/Necode-"$old"-arm64.*; done
