# Jarvis — Standalone Mirror

A standalone HTML/CSS/JS mirror of the Muse Jarvis voice-assistant panel (v3).
**Muse panel is primary.** This repo is the sync mirror for further developing
outside Muse.

Repo: `keovoin/Jarvis-G1` (public, empty at first, default branch `main`).

## What it is

- Deep navy / glowing cyan HUD, Marvel Jarvis-inspired (no Marvel assets).
- Animated reactor core at the center, visibly moving at all times: rotating
  light sweep, expanding sonar ripples, orbiting satellite dots, scan sweep,
  faster rings, breathing glow, always-moving equalizer.
- Wake word: listener **ON by default**, auto-starts when the page opens,
  no click needed. Say **“Hey Jarvis”** / **“Jarvis”**, then give your command
  in Khmer or English. Jarvis replies, then goes back to standby.
- Replies are friendly **Khmer mixed with English**. Technical terms
  (email, schedule, post, CV, Facebook, upload, etc.) are kept in English,
  never translated to Khmer. An English translation is shown under each
  Khmer reply.
- Tasks: say “Jarvis, ចាំថា…” / “remember…” and it is saved to the task
  list on the same screen. Check off / delete tasks; the counter shows
  active tasks. Conversation and tasks are saved in `localStorage`
  between visits. Typing works too, in Khmer or English.

## How to open it

### Locally
Open `index.html` in Chrome. No build step, no server needed.
(Chrome may still ask for mic permission — see below.)

### GitHub Pages
Settings → Pages → Deploy from a branch → branch `main`, folder `/ (root)`.
Then open the Pages URL. The entry point is `index.html`.

## Mic permission — Allow once

1. Open the page.
2. If Chrome asks for the microphone, tap once on the page and press
   **Allow** mic. Chrome remembers this — next time it will not ask again.
3. If it asks again, that is the browser, not Jarvis: you may be in
   incognito, have pressed Block before, or have cleared site data.
   Use the same Chrome, keep the panel open, and press Allow once.

If the browser blocks the mic until one interaction, the wake-word
listener **stays armed** (it does not switch itself off) and re-arms on
any tap anywhere on the page.

## Limits (honest)

- Browser Web Speech API only — no backend, no API keys, no secrets.
- Khmer voice recognition and Khmer spoken replies depend on the
  device browser and its installed voices. Works best on **Chrome /
  Android**. If no Khmer voice is available, replies are spoken in
  English; the Khmer text is always shown.
- The panel must stay open to listen. It cannot hear you when closed.
- This standalone mirror can save tasks and answer general questions.
  Big jobs (for example posting to Facebook) still go through the main
  Muse panel.

## Files

- `index.html` — single entry point, links `style.css` and `app.js`
- `style.css` — HUD theme and all motion animations
- `app.js` — wake-word listening, SpeechRecognition / speechSynthesis,
  chat, and task list (localStorage)
- `README.md` — this file
