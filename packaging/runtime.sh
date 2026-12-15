#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
out=target/release/runtime
mkdir -p "$out"
cache=target/downloads
mkdir -p "$cache"

digest() {
    if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

fetch() {
    if [ -f "$1" ] && [ "$(digest "$1")" = "$2" ]; then return; fi
    curl -fLsS --retry 3 "$3" -o "$1.part"
    if [ "$(digest "$1.part")" != "$2" ]; then
        echo "Checksum mismatch for $1" >&2
        exit 1
    fi
    mv "$1.part" "$1"
}

target=$(rustc -vV | sed -n 's/^host: //p')
exe=ffmpeg
case "$target" in
    aarch64-apple-darwin) platform=macosx_12_0_arm64 ;;
    x86_64-apple-darwin) platform=macosx_10_13_x86_64 ;;
    x86_64-unknown-linux-gnu) platform=manylinux_2_28_x86_64 ;;
    aarch64-unknown-linux-gnu) platform=manylinux_2_28_aarch64 ;;
    x86_64-pc-windows-*) platform=win_amd64; exe=ffmpeg.exe ;;
    aarch64-pc-windows-*) platform=win_arm64; exe=ffmpeg.exe ;;
    *) echo "No FFmpeg build for $target" >&2; exit 1 ;;
esac

# Extract only the standalone executable from the pinned ZIP archive.
read -r archive hash url <<END
$(grep -F -- "-$platform.whl" packaging/ffmpeg.sha256)
END
fetch "$cache/$archive" "$hash" "$url"
unzip -p "$cache/$archive" 'imageio_ffmpeg/binaries/ffmpeg-*' > "$out/$exe"
chmod +x "$out/$exe"
"$out/$exe" -version > "$out/FFmpeg-build.txt"
if grep -q -- '--enable-nonfree' "$out/FFmpeg-build.txt"; then exit 1; fi
for option in libx264 libass; do grep -q -- "--enable-$option" "$out/FFmpeg-build.txt"; done

fetch "$out/ggml-base.en.bin" a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002 \
    https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin
fetch "$out/GPL-3.0.txt" 8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903 \
    https://raw.githubusercontent.com/FFmpeg/FFmpeg/n6.1.1/COPYING.GPLv3
cp packaging/Whisper-LICENSE.txt packaging/FFmpeg.txt "$out/"
