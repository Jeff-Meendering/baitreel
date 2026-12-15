# Baitreel

I built Baitreel so scambaiters could skip the part where they scrub through hours of AI calls looking for one funny exchange.

Drop in a folder of recordings or click **Try sample calls**. Baitreel picks up to five highlights. Search the transcript, trim the clips, put them in order and export a captioned MP4.

The desktop app includes FFmpeg and English Whisper, so it works offline. Listen before posting. Auto-mute can miss private details, and editing captions won't change the audio.

## Build from source

You'll need Rust, CMake and a C++ compiler. See [CI](.github/workflows/ci.yml) for Linux dependencies. On Windows, use Git Bash.

```sh
sh packaging/runtime.sh
cargo run --release
```

The script downloads and verifies the bundled files. On macOS, run `sh packaging/macos.sh` after building to create the app.
