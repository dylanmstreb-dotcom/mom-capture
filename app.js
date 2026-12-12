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
  // ---------- Facebook tab (2.5.2-jb2) ----------
  // Items whose Facebook text Dylan's weekly session has written, oldest first (door action fbQueue).
  // Each card: the photos (to save to the phone for Facebook), the text, Copy text and Mark posted.
  var fbLoading = false;

  function fbStatus(text) { $('tlFbStatus').textContent = text || ''; }

  function showFacebook() {
    $('tlFbPanel').hidden = false;
    $('tlFbPanel').scrollTop = 0;
    document.documentElement.classList.add('tl-noscroll');
    loadFacebook();
  }
  function hideFacebook() {
    $('tlFbPanel').hidden = true;
    document.documentElement.classList.remove('tl-noscroll');
  }

  function loadFacebook() {
    if (fbLoading) return;
    fbLoading = true;
    fbStatus('Loading…');
    window.tlApp.post('fbQueue', {}).then(function (r) {
      fbLoading = false;
      renderFacebook((r && r.items) || []);
    }, function (e) {
      fbLoading = false;
      fbStatus(e.message + ' Tap Refresh to try again.');
    });
  }

  function money(n) { return n ? '$' + (Math.round(n * 100) % 100 ? Number(n).toFixed(2) : String(Math.round(n))) : ''; }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // Photos are fetched one at a time (photo 1 of every card first), so the list shows quickly.
  var photoJobs = [], photoBusy = false;
  function queuePhoto(id, index, done) { photoJobs.push({ id: id, index: index, done: done }); nextPhoto(); }
  function nextPhoto() {
    if (photoBusy || !photoJobs.length) return;
    var job = photoJobs.shift();
    photoBusy = true;
    window.tlApp.post('pricingPhoto', { id: job.id, index: job.index }).then(function (url) {
      photoBusy = false; job.done(url || ''); nextPhoto();
    }, function () {
      photoBusy = false; job.done(''); nextPhoto();
    });
  }

  function dataUrlToFile(url, name) {
    var parts = String(url).split(','), bin = atob(parts[1] || ''), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name, { type: 'image/jpeg' });
  }

  function copyText(text) {
    var fallback = function () {
      var t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.top = '-1000px';
      document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(t);
      toast(ok ? 'Copied. Now paste it into Facebook.' : 'Could not copy. Press and hold the text to copy it.');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('Copied. Now paste it into Facebook.'); }, fallback);
    } else fallback();
  }

  function renderFacebook(items) {
    var list = $('tlFbList');
    list.innerHTML = '';
    photoJobs = [];
    if (!items.length) {
      fbStatus('');
      list.appendChild(el('div', 'tl-fb-empty', 'Nothing to post right now. Items you mark for Facebook show up here once their text is written.'));
      return;
    }
    fbStatus(items.length + (items.length === 1 ? ' item' : ' items') + ' to post');
    items.forEach(function (item) {
      var card = el('section', 'tl-fb-card');
      var photo = el('div', 'tl-fb-photo', 'Loading photo…');
      var count = Math.max(1, Number(item.photoCount) || 1);
      var photos = [];
      card.appendChild(photo);
      card.appendChild(el('h2', 'tl-fb-name', item.title || item.id));
      if (item.price) card.appendChild(el('div', 'tl-fb-price', money(item.price)));
      card.appendChild(el('div', 'tl-fb-text', item.text));
      var copy = el('button', 'tl-fb-big tl-primary', 'Copy text');
      copy.type = 'button';
      copy.onclick = function () { copyText(item.text); };
      var save = el('button', 'tl-fb-big tl-secondary', 'Save ' + (count === 1 ? 'the photo' : 'all ' + count + ' photos') + ' to phone');
      save.type = 'button';
      var gallery = el('div', 'tl-fb-gallery');
      var ready = null; // the photos as files, once all are fetched
      save.onclick = function () {
        if (ready && navigator.share) {
          navigator.share({ files: ready }).catch(function () {});
          return;
        }
        save.disabled = true;
        save.textContent = 'Getting photos…';
        var got = 0, urls = [];
        for (var n = 1; n <= count; n++) {
          (function (n) {
            var use = function (url) {
              urls[n - 1] = url; got += 1;
              if (got < count) { save.textContent = 'Getting photos… ' + got + ' of ' + count; return; }
              urls = urls.filter(Boolean);
              save.disabled = false;
              var files = urls.map(function (u, i) { return dataUrlToFile(u, item.id + '-' + (i + 1) + '.jpg'); });
              if (files.length && navigator.canShare && navigator.canShare({ files: files })) {
                // iPhone: a second tap opens the share sheet, where "Save Images" puts them in Photos.
                ready = files;
                save.textContent = 'Tap again: Save ' + files.length + (files.length === 1 ? ' photo' : ' photos');
              } else {
                save.textContent = 'Photos below: press and hold one, then Save to Photos';
                gallery.innerHTML = '';
                urls.forEach(function (u) { var img = el('img'); img.src = u; img.alt = 'Photo'; gallery.appendChild(img); });
              }
            };
            if (n === 1 && photos[0]) use(photos[0]); else queuePhoto(item.id, n, use);
          }(n));
        }
      };
      var posted = el('button', 'tl-fb-big tl-fb-posted', 'Mark posted');
      posted.type = 'button';
      posted.onclick = function () {
        if (!window.confirm('Did you post "' + (item.title || item.id) + '" on Facebook?')) return;
        posted.disabled = true;
        posted.textContent = 'Saving…';
        window.tlApp.post('markFbPosted', { id: item.id }).then(function () {
          card.parentNode && card.parentNode.removeChild(card);
          toast('Marked posted.');
          var left = $('tlFbList').querySelectorAll('.tl-fb-card').length;
          if (!left) renderFacebook([]); else fbStatus(left + (left === 1 ? ' item' : ' items') + ' to post');
        }, function (e) {
          posted.disabled = false;
          posted.textContent = 'Mark posted';
          toast(e.message);
        });
      };
      card.appendChild(save);
      card.appendChild(gallery);
      card.appendChild(copy);
      card.appendChild(posted);
      list.appendChild(card);
      queuePhoto(item.id, 1, function (url) {
        photos[0] = url;
        photo.textContent = url ? '' : 'No photo';
        if (url) { var img = el('img'); img.src = url; img.alt = item.title || 'Photo'; photo.appendChild(img); }
      });
    });
  }

  var fbLink = $('fbLink');
  if (fbLink) fbLink.addEventListener('click', function (event) { event.preventDefault(); showFacebook(); });
  $('tlFbToCapture').onclick = function (event) { event.preventDefault(); hideFacebook(); };
  $('tlFbRefresh').onclick = loadFacebook;

  // ---------- My Facebook description (2.5.2-jb2) ----------
  // One text, written once, kept in the sheet's Settings tab (door: get/saveFacebookDescription).
  function openFbDesc() {
    var box = $('tlFbDescText');
    $('tlFbDesc').hidden = false;
    $('tlFbDescNote').textContent = 'Loading…';
    box.disabled = true;
    $('tlFbDescSave').disabled = true;
    window.tlApp.post('getFacebookDescription', {}).then(function (r) {
      box.value = (r && r.text) || '';
      box.disabled = false;
      $('tlFbDescSave').disabled = false;
      $('tlFbDescNote').textContent = box.value ? '' : 'Nothing written yet.';
    }, function (e) {
      box.disabled = false;
      $('tlFbDescNote').textContent = e.message;
    });
  }
  function saveFbDesc() {
    var text = $('tlFbDescText').value;
    $('tlFbDescSave').disabled = true;
    $('tlFbDescNote').textContent = 'Saving…';
    window.tlApp.post('saveFacebookDescription', { text: text }).then(function () {
      $('tlFbDescSave').disabled = false;
      $('tlFbDescNote').textContent = 'Saved ✓';
    }, function (e) {
      $('tlFbDescSave').disabled = false;
      $('tlFbDescNote').textContent = e.message + ' Your text is still here; tap Save again.';
    });
  }
  $('tlFbDescOpen').onclick = openFbDesc;
  $('tlFbDescOpen2').onclick = openFbDesc;
  $('tlFbDescSave').onclick = saveFbDesc;
  $('tlFbDescClose').onclick = function () { $('tlFbDesc').hidden = true; };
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
    return !$('tlCam').hidden || !$('tlSettings').hidden || !$('tlFbPanel').hidden || !$('tlFbDesc').hidden ||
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
