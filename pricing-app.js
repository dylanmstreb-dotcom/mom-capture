// Fast Capture app (PWA): glue for the Pricing tab (pricing.html, built from the Apps Script Pricing page).
// The page runs in a frame on top of the capture screen, so its "Fast capture" tab just puts the frame
// away; nothing reloads and both tabs keep their place.
(function () {
  'use strict';
  var capture = document.getElementById('navCapture');
  var pricing = document.getElementById('navPricing');
  function inApp() {
    try { return window.parent !== window && typeof window.parent.tlShowCapture === 'function'; } catch (e) { return false; }
  }
  if (capture) capture.addEventListener('click', function (event) {
    event.preventDefault();
    if (inApp()) window.parent.tlShowCapture();
    else location.href = './'; // opened on its own: go to the app's capture screen
  }, true);
  if (pricing) pricing.addEventListener('click', function (event) { event.preventDefault(); }, true);
}());
