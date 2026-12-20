# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

### Desktop App (`desktop/`)
- `cd desktop && npm ci` — install dependencies
- `cd desktop && npm start` — run the desktop application
- `cd desktop && npm test` — run Node-based test suite (`node --test`)
- `cd desktop && npx electron-builder --dir` — pack unpacked build directory
- `cd desktop && npx electron-builder` — build installer for current platform

### Bridge (`bridge/`)
- `./bridge/gradlew :app:installDist` — build the JVM bridge sidecar
- `./bridge/gradlew test` — run bridge tests

## Architecture & Big Picture

Cinelab is a free, open-source media centre for Android and PC (`desktop/`), built around community extension repositories (CloudStream-compatible `.cs3` plugins).

1. **Desktop App (`desktop/`)**:
   - Built with Electron, plain HTML/CSS/JS (no heavy framework), and context-isolated IPC.
   - Renderer uses vanilla web tech, vendors `hls.js` and `dash.js` for playback, and communicates with the main process securely via preload IPC bindings (`src/main/preload.js`).
   - Core modules live in `desktop/src/main/` (`bridge.js`, `extensions.js`, `downloads.js`, `tmdb.js`, `proxy.js`, etc.) handling local configuration, repo management, HTTP streaming, subtitles, and external service sync.

2. **Bridge Sidecar (`bridge/`)**:
   - A JVM/Kotlin sidecar that runs Android `.cs3` plugins on PC.
   - Translates Android DEX/bytecode, maps Android APIs via `android-shim/`, and hosts extensions via a local loopback HTTP server. The Electron main process communicates with the bridge to fetch catalog data, home sections, search results, and stream sources.

3. **Android App (`android/`)**:
   - Located in `android/`, standard Kotlin-based Android/Android TV application.
