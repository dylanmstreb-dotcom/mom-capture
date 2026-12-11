// Fast Capture app (PWA): burst camera, connection settings, service worker.
// Runs after the Fast Capture page script, which exposes window.__tlAddPhotoFiles and window.__tlPhotoCount.
(function () {
  'use strict';
  var MAX_PHOTOS = 12;
  var OUT_LONGEST = 1600; // the page shrinks to 1600 px too; this keeps the hand-off cheap
  var $ = function (id) { return document.getElementById(id); };

  // ---------- Burst camera ----------
  var stream = null, shots = [], busy = false;

  function room() { return Math.max(0, MAX_PHOTOS - (window.__tlPhotoCount ? window.__tlPhotoCount() : 0)); }

  function openCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      // No camera API (old browser, or not https): fall back to the phone's own camera, one shot at a time.
      $('photo').click();
      return;
    }
    if (!room()) { toast('That is the most photos for one item (' + MAX_PHOTOS + ').'); return; }
    shots = [];
    $('tlCam').hidden = false;
    document.documentElement.style.overflow = 'hidden';
    renderStrip();
    navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 4032 }, height: { ideal: 3024 } }
    }).then(function (s) {
      stream = s;
      var v = $('tlVideo');
      v.srcObject = s;
      return v.play();
    }).catch(function (e) {
      closeCamera(false);
      toast('The camera did not open (' + (e && e.name || 'error') + '). Using the phone camera instead.');
      $('photo').click();
    });
  }

  function stopStream() {
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null;
    $('tlVideo').srcObject = null;
  }

  function closeCamera(keep) {
    stopStream();
    $('tlCam').hidden = true;
    document.documentElement.style.overflow = '';
    var taken = shots.map(function (s) { return s.blob; });
    shots.forEach(function (s) { URL.revokeObjectURL(s.url); });
    shots = [];
    if (keep && taken.length && window.__tlAddPhotoFiles) window.__tlAddPhotoFiles(taken);
  }

  function takeShot() {
    var v = $('tlVideo');
    if (busy || !stream || !v.videoWidth || shots.length >= room()) return;
    busy = true;
    $('tlShutter').classList.add('busy');
    $('tlFlash').classList.add('on');
    setTimeout(function () { $('tlFlash').classList.remove('on'); }, 70);
    var w = v.videoWidth, h = v.videoHeight;
    var scale = Math.min(1, OUT_LONGEST / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    c.toBlob(function (blob) {
      c.width = c.height = 0;
      busy = false;
      $('tlShutter').classList.remove('busy');
      if (!blob) { toast('That shot failed. Try again.'); return; }
      shots.push({ blob: blob, url: URL.createObjectURL(blob) });
      renderStrip();
    }, 'image/jpeg', 0.92);
  }

  function renderStrip() {
    var strip = $('tlStrip');
    var limit = room();
    strip.innerHTML = '';
    shots.forEach(function (s, i) {
      var d = document.createElement('div');
      d.className = 'tl-thumb';
      var img = document.createElement('img');
      img.src = s.url;
      img.alt = 'Shot ' + (i + 1);
      var x = document.createElement('button');
      x.type = 'button';
      x.className = 'tl-x';
      x.setAttribute('aria-label', 'Delete shot ' + (i + 1));
      x.textContent = '×';
      x.onclick = function () { URL.revokeObjectURL(s.url); shots.splice(i, 1); renderStrip(); };
      d.appendChild(img);
      d.appendChild(x);
      strip.appendChild(d);
    });
    strip.scrollLeft = strip.scrollWidth;
    var already = MAX_PHOTOS - limit;
    $('tlCount').textContent = (already + shots.length) + ' / ' + MAX_PHOTOS;
    $('tlShutter').disabled = shots.length >= limit;
    $('tlDone').textContent = shots.length ? 'Use ' + shots.length : 'Close';
  }

  function isStandalone() {
    return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  }

  // ---------- Settings ----------
  function showSettings(message) {
    var s = window.tlApp.readSettings();
    $('tlUrl').value = s.url || '';
    $('tlKey').value = s.key || '';
    $('tlPricing').value = s.pricing || '';
    $('tlSettingsNote').textContent = message || '';
    $('tlSettings').hidden = false;
  }

  // A pasted setup link (whole link, or just the part after #) connects the phone in one step.
  function useSetupLink(text) {
    text = String(text || '').trim();
    if (!text) { $('tlSettingsNote').textContent = 'Nothing to paste yet. Copy the setup link first.'; return false; }
    try {
      if (!window.tlApp.applySetupLink(text)) {
        // Say what arrived (never the key: only the text before any # is shown), so the cause is clear.
        var seen = text.split('#')[0].replace(/\s+/g, ' ').slice(0, 60);
        var bare = /mom-capture\/?$/.test(seen.trim()) && text.indexOf('#') < 0;
        $('tlSettingsNote').textContent = bare
          ? 'That is the app\'s address without the key (the part after # is missing). Where this phone is already connected, tap ⚙ then Copy this phone\'s link, and paste that here.'
          : 'That is not a setup link. A setup link looks like https://…/mom-capture/#d=…&k=… What was pasted starts with: "' + seen + '"';
        return false;
      }
    } catch (e) { $('tlSettingsNote').textContent = e.message; return false; }
    $('tlLink').value = '';
    showSettings('');
    testConnection();
    return true;
  }

  function pasteSetupLink() {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      $('tlSettingsNote').textContent = 'Paste the link into the box below instead.';
      $('tlLink').focus();
      return;
    }
    navigator.clipboard.readText().then(useSetupLink, function () {
      $('tlSettingsNote').textContent = 'The phone did not allow pasting. Paste the link into the box below instead.';
      $('tlLink').focus();
    });
  }

  function copySetupLink() {
    var link = window.tlApp.setupLink();
    if (!link) { $('tlSettingsNote').textContent = 'This phone is not connected yet, so there is no link to copy.'; return; }
    var done = function () { $('tlSettingsNote').textContent = 'Copied. It holds this phone\'s key, so only paste it into your own app.'; };
    var manual = function () { $('tlLink').value = link; $('tlLink').focus(); $('tlLink').select(); $('tlSettingsNote').textContent = 'Copy the link from the box below.'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, manual);
    else manual();
  }

  function saveSettings() {
    // A setup link pasted into the box (or into the address box) wins over the hand-typed fields.
    var pasted = $('tlLink').value.trim() || ($('tlUrl').value.indexOf('#') >= 0 ? $('tlUrl').value.trim() : '');
    if (pasted) { useSetupLink(pasted); return; }
    var url = $('tlUrl').value.trim();
    var key = $('tlKey').value.trim();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
      $('tlSettingsNote').textContent = 'The address should look like https://script.google.com/macros/s/…/exec';
      return;
    }
    if (key.length < 24) { $('tlSettingsNote').textContent = 'The key is at least 24 characters.'; return; }
    window.tlApp.writeSettings({ url: url, key: key, pricing: $('tlPricing').value.trim(), setAt: new Date().toISOString() });
    testConnection();
  }

  function testConnection() {
    $('tlSettingsNote').textContent = 'Checking…';
    var t0 = Date.now();
    window.tlApp.post('ping', {}).then(function (r) {
      var who = window.__tlServer && window.__tlServer.user ? ' as ' + window.__tlServer.user : '';
      $('tlSettingsNote').textContent = 'Connected' + who + ' · server ' + r.version + ' · ' + (Date.now() - t0) + ' ms' +
        (isStandalone() ? '' : '. To use the home-screen app: tap Copy this phone\'s link here, open the app from the Home Screen, then tap Paste setup link there.');
      updateBadge();
      var ob = $('outbox'); if (ob) ob.click(); // retry anything waiting
    }, function (e) {
      $('tlSettingsNote').textContent = e.message;
    });
  }

  function updateBadge() {
    var s = window.tlApp.readSettings();
    var b = $('tlGear');
    b.classList.toggle('warn', !(s.url && s.key));
    b.title = s.url && s.key ? 'Connection settings' : 'Not connected: add the app key';
  }

  var toastTimer = null;
  function toast(text) {
    var t = $('tlToast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 4000);
  }

  // ---------- Wire up ----------
  $('tlBurst').onclick = openCamera;
  // ---------- Pricing tab ----------
  // With server 2.5.2 or newer, Pricing runs inside the app: pricing.html in a frame over the capture
  // screen. Switching tabs only shows or hides the frame, so both keep their place. With an older
  // server the Pricing tab opens the Google page in its own view, as before.
  function serverVersion() {
    var v = (window.__tlServer && window.__tlServer.version) || '';
    if (!v) { try { v = localStorage.getItem('jbApp.server') || ''; } catch (e) { v = ''; } }
    return String(v).split('.').map(function (n) { return parseInt(n, 10) || 0; });
  }
  function pricingInApp() {
    var v = serverVersion(), need = [2, 5, 2];
    for (var i = 0; i < 3; i++) { if ((v[i] || 0) !== need[i]) return (v[i] || 0) > need[i]; }
    return true;
  }
  function showPricing() {
    var frame = $('tlPricingFrame');
    if (!frame.getAttribute('src')) frame.setAttribute('src', 'pricing.html');
    else {
      // Coming back to the list: fetch it again, so items captured a moment ago are there.
      try {
        var doc = frame.contentDocument, list = doc && doc.getElementById('listView');
        if (list && !list.hidden) doc.getElementById('refreshButton').click();
      } catch (e) { /* frame still loading */ }
    }
    $('tlPricingPanel').hidden = false;
    document.documentElement.classList.add('tl-noscroll');
  }
  window.tlShowCapture = function () {
    $('tlPricingPanel').hidden = true;
    document.documentElement.classList.remove('tl-noscroll');
  };
  var pricingLink = $('pricingLink');
  if (pricingLink) pricingLink.addEventListener('click', function (event) {
    if (pricingInApp()) { event.preventDefault(); showPricing(); return; }
    // Older server: the Google page, in its own view, told that it was opened from the app.
    pricingLink.target = '_blank';
    pricingLink.rel = 'noopener';
    if (!/[?&]from=app/.test(pricingLink.href)) pricingLink.href += (pricingLink.href.indexOf('?') >= 0 ? '&' : '?') + 'from=app';
  }, true);
  $('tlShutter').onclick = takeShot;
  $('tlDone').onclick = function () { closeCamera(true); };
  $('tlGear').onclick = function () { showSettings(''); };
  $('tlSettingsSave').onclick = saveSettings;
  $('tlSettingsTest').onclick = testConnection;
  $('tlPasteLink').onclick = pasteSetupLink;
  $('tlCopyLink').onclick = copySetupLink;
  $('tlLink').addEventListener('paste', function () { setTimeout(function () { if ($('tlLink').value.trim()) useSetupLink($('tlLink').value); }, 0); });
  $('tlSettingsClose').onclick = function () { $('tlSettings').hidden = true; };
  window.addEventListener('tl-not-allowed', function () {
    updateBadge();
    if ($('tlSettings').hidden) toast('This phone\'s app key was refused. Tap ⚙ to check it.');
  });
  // If the app goes to the background mid-burst, keep what was taken.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && !$('tlCam').hidden) closeCamera(true);
  });

  updateBadge();
  $('tlBuild').textContent = 'App build ' + (window.TL_APP_BUILD || 'dev');
  if (window.__tlSetupJustSaved) { toast('Connected this phone. Checking…'); showSettings(''); testConnection(); }
  else if (window.__tlSetupError) showSettings(window.__tlSetupError);
  else { var s0 = window.tlApp.readSettings(); if (!(s0.url && s0.key)) showSettings('This phone is not connected yet.'); }

  // ---------- Updates ----------
  // The app opens from the copy saved on the phone, and a phone keeps a home-screen app alive in the
  // background for days, so it has to look for a new build itself: at every start and every time it
  // comes back to the front. When one has been fetched it loads at once if nothing is in progress;
  // otherwise the build line turns into an "Update ready" button, so no half-entered item is lost.
  function itemInProgress() {
    var label = $('quickLabel'), ob = $('outbox');
    return !$('tlCam').hidden || !$('tlSettings').hidden || !$('tlPricingPanel').hidden ||
      (window.__tlPhotoCount ? window.__tlPhotoCount() > 0 : false) ||
      !!(label && label.value.trim()) ||
      !!(ob && /saving|waiting/i.test(ob.textContent || ''));
  }
  function updateReady() {
    if (!itemInProgress()) { location.reload(); return; }
    var b = $('tlBuild');
    b.textContent = 'Update ready · tap to load';
    b.classList.add('tl-update');
    b.setAttribute('role', 'button');
    b.onclick = function () { location.reload(); };
  }
  if ('serviceWorker' in navigator && window.isSecureContext) {
    var hadWorker = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadWorker) { hadWorker = true; return; } // first install on this phone: nothing to swap
      updateReady();
    });
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      var lastCheck = 0;
      var check = function () {
        if (Date.now() - lastCheck < 60000) return; // at most once a minute
        lastCheck = Date.now();
        reg.update().catch(function () {});
      };
      check();
      document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
      window.addEventListener('pageshow', check);
      window.addEventListener('online', check);
    }).catch(function () {});
  }
}());
