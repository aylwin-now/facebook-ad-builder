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

## Export an MP4

In the Tauri app, choose a source video under **MP4 video export**, then choose **Export MP4**. The app places the current page name, primary text, headline, website, call to action, and uploaded logo over the video. It keeps the source video's dimensions, duration, and audio, and encodes the result as H.264/AAC MP4.

The Tauri app bundles verified FFmpeg and ffprobe 9.0.2 binaries for Apple Silicon, along with their GPL license texts and build metadata. The export uses `libx264` and does not require FFmpeg to be installed separately. Tauri development stages and uses the same bundled binaries.

The included FFmpeg builds are GPL-3.0-or-later. The matching source reference and build details are included in the app resources; distribution also requires satisfying the GPL's corresponding-source requirements. Review those obligations before sharing the app. This first bundled build targets Apple Silicon only; Intel Mac support needs a separate build.
