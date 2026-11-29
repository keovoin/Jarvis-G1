/* JARVIS + LORVATH — MOBILE JS
   Separate module in ~/workspace/lorvath-jarvis/mobile/
   Load AFTER app.js / lorvath-panel.js, only on the merged page.
   No token, no lorvath.com call, no redesign — touch / viewport helpers
   only. Safe to load on desktop too: it no-ops when not mobile. */
(function () {
  'use strict';

  var root = document.documentElement;

  function isMobile() {
    try {
      return window.matchMedia('(max-width: 768px)').matches ||
        window.matchMedia('(pointer: coarse)').matches;
    } catch (e) { return window.innerWidth <= 768; }
  }

  function isTouch() {
    return ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0;
  }

  /* 100dvh is not reliable in older mobile browsers when the address bar
     shows/hides. Keep a --jarvis-vh fallback the CSS can use if needed. */
  function setVh() {
    try { root.style.setProperty('--jarvis-vh', (window.innerHeight * 0.01) + 'px'); } catch (e) {}
  }

  function applyClasses() {
    root.classList.toggle('is-mobile', isMobile());
    root.classList.toggle('is-touch', isTouch());
    setVh();
  }

  /* When the Lorvath approval card opens on a phone, scroll it into view
     so Approve / Cancel are actually reachable — the card is near the
     bottom of a long single-column page. */
  function watchApproval() {
    var card = document.getElementById('lvApproval');
    if (!card || !('MutationObserver' in window)) return;
    var obs = new MutationObserver(function () {
      if (card.classList.contains('open') && isMobile()) {
        try { card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {}
      }
    });
    obs.observe(card, { attributes: true, attributeFilter: ['class'] });
  }

  /* Swipe left/right on the presentation stage = Next / Prev.
     Only fires when the overlay is open and a slide is showing; otherwise
     it does nothing (normal page scroll is untouched). */
  function watchPresentSwipe() {
    var stage = document.getElementById('presentStage');
    var overlay = document.getElementById('presentOverlay');
    if (!stage || !overlay) return;
    var x0 = null, y0 = null;
    stage.addEventListener('touchstart', function (e) {
      if (!e.touches || !e.touches[0]) return;
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
    }, { passive: true });
    stage.addEventListener('touchend', function (e) {
      if (x0 === null || !e.changedTouches || !e.changedTouches[0]) return;
      var dx = e.changedTouches[0].clientX - x0;
      var dy = e.changedTouches[0].clientY - y0;
      x0 = null; y0 = null;
      if (overlay.hidden) return;
      if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      var btn = document.getElementById(dx < 0 ? 'presentNextBtn' : 'presentPrevBtn');
      if (btn) btn.click();
    }, { passive: true });
  }

  /* Viewport meta check — logs a warning, changes nothing.
     index.html already has width=device-width, initial-scale=1.0.
     viewport-fit=cover is recommended for iPhone notch / home indicator;
     if it is missing, the merge step in MOBILE-PLAN.md adds it. */
  function checkViewport() {
    try {
      var meta = document.querySelector('meta[name="viewport"]');
      if (!meta) { console.warn('[JarvisMobile] no viewport meta tag'); return; }
      var c = meta.getAttribute('content') || '';
      if (c.indexOf('viewport-fit=cover') === -1) {
        console.warn('[JarvisMobile] viewport meta has no viewport-fit=cover — see MOBILE-PLAN.md §1');
      }
      if (/maximum-scale\s*=\s*1/.test(c) || /user-scalable\s*=\s*no/.test(c)) {
        console.warn('[JarvisMobile] viewport disables zoom — do not ship that; it blocks accessibility');
      }
    } catch (e) {}
  }

  function init() {
    applyClasses();
    checkViewport();
    watchApproval();
    watchPresentSwipe();
    window.addEventListener('resize', applyClasses, { passive: true });
    window.addEventListener('orientationchange', function () { setTimeout(applyClasses, 120); });
  }

  window.JarvisMobile = { isMobile: isMobile, isTouch: isTouch, applyClasses: applyClasses };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
