/* معايرة أرقام القلم: مرة واحدة تكتب ٠–٩، وبنحفظ شكل كل رقم عندها في IndexedDB.
   بعد كده أي خانة الموديل العام مش متأكد منها بتتقارن بأرقامها هي قبل ما تترفض. كله على الجهاز. */
(function () {
  var $ = function (s) { return document.querySelector(s); };
  var KEY = 'calib', DB = 'sm-work', STORE = 'work', dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error('no idb')); return; }
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }
  function tx(mode, fn) {
    return open().then(function (db) { return new Promise(function (res, rej) { var t = db.transaction(STORE, mode), st = t.objectStore(STORE), rq = fn(st); t.oncomplete = function () { res(rq && rq.result); }; t.onerror = function () { rej(t.error); }; t.onabort = function () { rej(t.error); }; }); });
  }
  var digits = null;
  var ready = tx('readonly', function (st) { return st.get(KEY); }).catch(function () { return null; }).then(function (rec) {
    if (rec && rec.digits) { digits = {}; Object.keys(rec.digits).forEach(function (k) { digits[k] = Float32Array.from(rec.digits[k]); }); }
    return !!digits;
  });
  window.__calibReady = ready;
  function cos(a, b) {
    var n = a.length, sa = 0, sb = 0, s = 0;
    for (var i = 0; i < n; i++) { sa += a[i] * a[i]; sb += b[i] * b[i]; s += a[i] * b[i]; }
    if (!sa || !sb) return 0;
    return s / Math.sqrt(sa * sb);
  }
  window.TQCalib = {
    has: function () { return !!digits; },
    ready: ready,
    save: function (d) { digits = d; var o = {}; Object.keys(d).forEach(function (k) { o[k] = Array.from(d[k]); }); return tx('readwrite', function (st) { return st.put({ digits: o, ts: Date.now() }, KEY); }); },
    clear: function () { digits = null; return tx('readwrite', function (st) { return st.delete(KEY); }); },
    classify: function (glyph, base) {
      if (!digits || !glyph) return null;
      var best = -1, bi = -1, second = -1;
      for (var k = 0; k < 10; k++) {
        var t = digits[String(k)]; if (!t) continue;
        var s = cos(glyph, t);
        if (s > best) { second = best; best = s; bi = k; } else if (s > second) second = s;
      }
      if (bi < 0) return null;
      if (best < 0.93 || best - second < 0.06) return null;
      return { v: bi, conf: Math.round(Math.min(99, 70 + (best - 0.93) * 300)) };
    }
  };
  var order = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], idx = 0, got = {};
  function show() { var v = $('#cal-view'); if (!v) return; v.hidden = false; idx = 0; got = {}; drawStep(); }
  function hide() { var v = $('#cal-view'); if (v) v.hidden = true; }
  function clearBox() {
    var cv = $('#cal-cv'), c = cv.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    c.strokeStyle = '#cfd8d4'; c.lineWidth = 1; c.strokeRect(0.5, 0.5, cv.width - 1, cv.height - 1);
  }
  function drawStep() {
    var lab = $('#cal-digit'), btn = $('#cal-next');
    lab.textContent = String(order[idx]);
    btn.textContent = (idx === 9) ? 'خلّصت' : 'التالي';
    $('#cal-count').textContent = (idx + 1) + ' من 10';
    $('#cal-msg').textContent = 'اكتبي الرقم في المربع بإيدك، وبعدين «' + btn.textContent + '».';
    clearBox(); $('#cal-undo').disabled = true;
  }
  function bindCanvas() {
    var cv = $('#cal-cv'); if (!cv) return;
    var drawing = false, last = null;
    function pos(e) { var r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; }
    function down(e) { drawing = true; last = pos(e); $('#cal-undo').disabled = false; e.preventDefault(); }
    function move(e) {
      if (!drawing) return;
      var p = pos(e), c = cv.getContext('2d');
      c.strokeStyle = '#1b2b28'; c.lineWidth = 9; c.lineCap = 'round'; c.lineJoin = 'round';
      c.beginPath(); c.moveTo(last[0], last[1]); c.lineTo(p[0], p[1]); c.stroke();
      last = p; e.preventDefault();
    }
    function up() { drawing = false; }
    cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    $('#cal-undo').addEventListener('click', clearBox);
    $('#cal-next').addEventListener('click', function () {
      var g = glyphOf(cv);
      if (!g) { $('#cal-msg').textContent = 'الخانة فاضية — اكتبي الرقم الأول.'; return; }
      got[String(order[idx])] = g;
      if (idx >= 9) {
        window.TQCalib.save(got).then(function () {
          hide();
          try { if (window.showNote) window.showNote('حفظت أرقامك. من دلوقتي الخانات اللي مش واضحة بتتقارن بخط إيدك.'); } catch (e) {}
        }).catch(function () { $('#cal-msg').textContent = 'مقدرتش أحفظ. جرّبي تاني.'; });
        return;
      }
      idx++; drawStep();
    });
    $('#cal-skip').addEventListener('click', function () { hide(); });
  }
  function glyphOf(cv) {
    var d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, w = cv.width, h = cv.height;
    var sub = new Uint8Array(w * h), minX = w, minY = h, maxX = -1, maxY = -1;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var i = (y * w + x) * 4, v = (d[i] + d[i + 1] + d[i + 2]) / 3;
      sub[y * w + x] = v | 0;
      if (v < 140) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    }
    if (maxX < 0) return null;
    var pad = 4, x0 = Math.max(0, minX - pad), x1 = Math.min(w, maxX + pad + 1), y0 = Math.max(0, minY - pad), y1 = Math.min(h, maxY + pad + 1);
    var cw = x1 - x0, ch = y1 - y0, s2 = new Uint8Array(cw * ch);
    for (var yy = 0; yy < ch; yy++) for (var xx = 0; xx < cw; xx++) s2[yy * cw + xx] = sub[(y0 + yy) * w + (x0 + xx)];
    var lib = window.__digitLib;
    if (!lib || !lib.normalizeGlyph) return null;
    var nz = lib.normalizeGlyph(s2, cw, ch);
    return nz && nz.ok ? Float32Array.from(nz.data) : null;
  }
  document.addEventListener('DOMContentLoaded', function () {
    bindCanvas();
    var b = $('#cal-open'); if (b) b.addEventListener('click', show);
    ready.then(function (ok) { if (!ok) setTimeout(show, 800); });
  });
})();
