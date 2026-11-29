'use strict';
// Minimal preload: contextIsolation is on, no Node in the renderer.
// The Jarvis standalone code runs unchanged against the Chromium web APIs
// (SpeechRecognition / speechSynthesis / localStorage / fetch).
window.addEventListener('DOMContentLoaded', () => {
  document.title = 'J.A.R.V.I.S. — Khmer Voice Assistant';
});
