#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
sh packaging/runtime.sh
mkdir -p dist
work=$(mktemp -d dist/.build.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
app="$work/Baitreel.app"
contents="$app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"
cp target/release/baitreel "$contents/MacOS/Baitreel"
cp target/release/runtime/ffmpeg "$contents/MacOS/"
cp target/release/runtime/*.txt target/release/runtime/ggml-base.en.bin "$contents/Resources/"
codesign --force --sign - "$contents/MacOS/ffmpeg"

icons="$work/Baitreel.iconset"
mkdir "$icons"
for size in 16 32 128 256 512
do
    sips -Z "$size" assets/icon.png --out "$icons/icon_${size}x${size}.png" >/dev/null
    sips -Z "$((size*2))" assets/icon.png --out "$icons/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil --convert icns "$icons" --output "$contents/Resources/Baitreel.icns"
cp LICENSE assets/AtkinsonHyperlegible-OFL.txt "$contents/Resources/"
version=$(awk -F'"' '/^version =/ {print $2;exit}' Cargo.toml)
cat >"$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
    <key>CFBundleExecutable</key><string>Baitreel</string>
    <key>CFBundleIconFile</key><string>Baitreel.icns</string>
    <key>CFBundleName</key><string>Baitreel</string>
    <key>CFBundleIdentifier</key><string>com.jeffmeendering.baitreel</string>
    <key>CFBundleShortVersionString</key><string>$version</string>
    <key>CFBundleVersion</key><string>$version</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
codesign --force --sign - "$app"
codesign --verify --strict --deep "$app"
ditto -c -k --keepParent "$app" "$work/Baitreel-macOS.zip"
if [ -d dist/Baitreel.app ]; then mv dist/Baitreel.app "$work/previous.app"; fi
mv "$app" dist/Baitreel.app
mv "$work/Baitreel-macOS.zip" dist/
