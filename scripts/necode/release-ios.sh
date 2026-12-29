#!/usr/bin/env bash
# Builds the Necode iOS app and uploads it to TestFlight. Testers in the internal
# "Equipo" group get it automatically; with TestFlight's Automatic Updates on,
# their phones install it without asking.
#
# Usage: scripts/necode/release-ios.sh
# Needs: ~/.config/necode/asc.env, Xcode 27.1 or later, CocoaPods (brew install cocoapods).
set -euo pipefail

# The iPhone Duo only gives the whole screen, and moves the bars to its side, to apps built with the
# iOS 27.1 SDK. An older Xcode builds without complaint and leaves the black strip.
SDK="$(xcrun --sdk iphoneos --show-sdk-version)"
if [ "$(printf '27.1\n%s\n' "$SDK" | sort -V | head -1)" != "27.1" ]; then
  echo "This Xcode has the iOS $SDK SDK and the iPhone Duo needs 27.1 or later. Update Xcode, or set DEVELOPER_DIR to a newer one." >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MOBILE="$ROOT/apps/mobile"
TMP_BASE="${TMPDIR:-/tmp}"
[ -d /Volumes/NecoraDev/tmp ] && TMP_BASE="/Volumes/NecoraDev/tmp"
WORK="$(mktemp -d "$TMP_BASE/necode-ios.XXXXXX")"
trap 'rm -rf "$WORK" "$MOBILE/ios"' EXIT
export PATH="$ROOT/node_modules/.bin:/opt/homebrew/opt/node@24/bin:$PATH" LANG=en_US.UTF-8

set -a
# shellcheck disable=SC1090
. "$HOME/.config/necode/asc.env"
set +a

# Necode's own features must still work (an upstream merge can unhook them) before publishing.
"$ROOT/scripts/necode/check-necode.sh"

BUILD_NUMBER="$(date -u +%Y%m%d%H%M)"
echo "Building Necode iOS, build $BUILD_NUMBER"

cd "$MOBILE"
APP_VARIANT=production EXPO_NO_GIT_STATUS=1 pnpm exec expo prebuild --clean --platform ios >/dev/null
# Keep the generated native project and its Pods out of Dropbox sync.
xattr -w com.dropbox.ignored 1 ios 2>/dev/null || true

for plist in ios/Necode/Info.plist ios/ExpoWidgetsTarget/Info.plist ios/expo-sharing-extension/Info.plist; do
  [ -f "$plist" ] && /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD_NUMBER" "$plist"
done
sed -i '' "s/CURRENT_PROJECT_VERSION = [0-9]*;/CURRENT_PROJECT_VERSION = $BUILD_NUMBER;/" ios/Necode.xcodeproj/project.pbxproj

AUTH=(-allowProvisioningUpdates -authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")

xcodebuild -workspace ios/Necode.xcworkspace -scheme Necode -configuration Release \
  -destination "generic/platform=iOS" -archivePath "$WORK/Necode.xcarchive" archive \
  -derivedDataPath "$WORK/DerivedData" \
  "${AUTH[@]}" DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Automatic -quiet

cat >"$WORK/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>upload</string>
<key>teamID</key><string>$APPLE_TEAM_ID</string>
<key>signingStyle</key><string>automatic</string>
<key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST

# Xcode packages with Apple's rsync, which looks up its other half on PATH;
# Homebrew's rsync rejects its options and the export dies with "Copy failed".
PATH="/usr/bin:$PATH" xcodebuild -exportArchive -archivePath "$WORK/Necode.xcarchive" \
  -exportOptionsPlist "$WORK/ExportOptions.plist" -exportPath "$WORK/export" "${AUTH[@]}" -quiet

# The build folder and the generated native project take gigabytes; prebuild --clean makes the
# project again next time.
rm -rf "$WORK" "$MOBILE/ios"
echo "Uploaded build $BUILD_NUMBER. It reaches TestFlight after Apple finishes processing (5 to 30 minutes)."
