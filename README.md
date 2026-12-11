# Meta Ad Preview Builder

A React app for composing Meta ad previews, with a macOS desktop build powered by Tauri.

## Run the web app

```sh
npm install
npm run dev
```

## Run the macOS app

Building or running the Tauri app requires Rust and the macOS Xcode Command Line Tools. Install the Rust toolchain with rustup.

```sh
npm run tauri:dev
```

Prepare the bundled media tools manually, if needed:

```sh
npm run tauri:prepare
```

Create a distributable `.app` and `.dmg` with:

```sh
npm run tauri:build
```

## Export a creative

Choose a creative file and the export format follows its extension: JPG or PNG exports the full Meta ad placement as PNG; MP4 or MOV exports an H.264/AAC MP4 with the video in the creative area and the surrounding ad layout, including page identity, copy, call to action, and engagement controls. Video export is available in the Tauri Mac app.

The Tauri app bundles verified FFmpeg and ffprobe 9.0.2 binaries for Apple Silicon, along with their GPL license texts and build metadata. The export uses `libx264` and does not require FFmpeg to be installed separately. Tauri development stages and uses the same bundled binaries.

The included FFmpeg builds are GPL-3.0-or-later. The matching source reference and build details are included in the app resources; distribution also requires satisfying the GPL's corresponding-source requirements. Review those obligations before sharing the app. This first bundled build targets Apple Silicon only; Intel Mac support needs a separate build.

PNG exports include the copy, page logo, creative, call-to-action, and engagement controls, captured at 2× preview resolution.
