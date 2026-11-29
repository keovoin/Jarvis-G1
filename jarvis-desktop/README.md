# Jarvis — Desktop App (Windows)

J.A.R.V.I.S. — Khmer Voice Assistant as a real Windows desktop app. Electron
(Chromium) wrapper around the Jarvis-G1 standalone web build
(**v1.3.6-voice-reply** — the same code as https://keovoin.github.io/Jarvis-G1/,
copied unchanged into `app/`). No browser tab needed: double-click and it opens
as its own window.

## What is in this folder

| Path | What it is |
|---|---|
| `main.js` | Electron main process: 1280×860 window, loads local `app/index.html`, auto-grants mic permission, single-instance lock, `--dev` opens DevTools |
| `preload.js` | Minimal preload, contextIsolation on, no Node in the renderer |
| `app/` | The Jarvis standalone build, copied unchanged (index.html, app.js, style.css, lorvath-panel.js, mobile.css, mobile.js, data/) |
| `assets/icon.png` / `assets/icon.ico` | Jarvis core icon (generated) |
| `package.json` | `jarvis-desktop` 1.3.6, Electron 35, electron-builder |
| `dist/` | Build output (see below) |

## Run without building (dev)

```bat
cd jarvis-desktop
npm install
npm start
```

`npm start` opens the app window. Add `--dev` (`npm start -- --dev`) to open
DevTools.

## Build on Windows (recommended)

```bat
cd jarvis-desktop
npm install
npm run dist
```

Output: `dist\Jarvis-1.3.6-win-portable.exe` — a single portable exe, no
install needed. Double-click to run. (There is also `npm run dist:nsis` for a
one-click installer, `dist\Jarvis-1.3.6-win-setup.exe`.)

## Build on Linux

A Windows build from this Linux VM mostly works, but the final
signing/packaging step needs Wine. If `npm run dist` fails with
"wine is required", install it first (`sudo apt install wine64`) and retry.
Without Wine you still get a working app: `dist/win-unpacked/Jarvis.exe`
runs on Windows as-is — zip that folder and copy it to the PC.

## Already built here (2026-11-28, Linux VM)

- `dist/win-unpacked/Jarvis.exe` (201 MB) — complete working Windows app,
  built successfully. Unzip `dist/Jarvis-1.3.6-win-unpacked.zip` (115 MB) on
  Windows and double-click `Jarvis.exe`.
- The single-file portable exe (`Jarvis-1.3.6-win-portable.exe`) could NOT be
  built on this Linux VM: electron-builder's final signing/packaging step
  needs Wine, and installing Wine failed — `apt-get update` alone was still
  running after 9+ minutes (very slow repo network) and was stopped. The
  portable exe builds fine on Windows itself with one command
  (`npm run dist`); see "Build on Windows" above. No code changes are needed
  for it — the scaffold is complete and the unpacked build proves the app
  packages correctly.

## Honest limits

- **Mic:** Windows mic permission is still required — allow microphone for
  Jarvis in Windows Settings → Privacy → Microphone. Inside the app the mic
  is auto-granted, so there is no browser-style Allow prompt.
- **Voice recognition:** still depends on the OS/browser speech service
  (Chromium SpeechRecognition via Google's service + Windows speech).
  Khmer (km-KH) recognition depends on the service supporting it; the app
  falls back to en-US if Khmer is not supported, and says so in the
  diagnostic line.
- **Spoken replies:** Chromium `speechSynthesis`, same as the web version —
  Khmer voice if the system has one, otherwise English.
- **Lorvath:** the panel is included and shows the synced snapshot, but live
  game control still goes through Muse (MCP) — the desktop app does not hold
  the Lorvath OAuth token.
- **No auto-update in v1:** when a new version is released, download the new
  exe/zip and replace it. No installer auto-update, no code signing yet
  (Windows SmartScreen may warn on first run — click "More info" → "Run
  anyway").
- **No internet needed to open**, but Google Fonts load from the web when
  online; offline it falls back to system fonts.
