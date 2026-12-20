/* واجهة المسح (معاينة القص بأربع نقط تتحرك) + حفظ الشغل في IndexedDB واسترجاعه. كله على الجهاز. */
(function () {
  var $ = function (s) { return document.querySelector(s); };

  /* ---------- معاينة القص ---------- */
  function fullCanvasOf(img) {
    var c = document.createElement('canvas'); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
    c.getContext('2d').drawImage(img, 0, 0); return c;
  }
  window.TQScanPreview = function (img) {
    return new Promise(function (resolve) {
      var I = window.TQScanInternals;
      if (!I || !I.refineQuad) { resolve(null); return; }
      var full = fullCanvasOf(img), W0 = I.toCanvas(img, 1000), view = $('#scan-view');
      if (!view) { resolve(null); return; }
      var cv = $('#scan-cv'), ctx = cv.getContext('2d'), msg = $('#scan-msg');
      view.hidden = false; msg.textContent = 'بنلقط حدود الجدول…';
      var maxW = Math.min(window.innerWidth - 16, 760), maxH = Math.round(window.innerHeight * 0.68);
      var s = Math.min(maxW / full.width, maxH / full.height);
      cv.width = Math.round(full.width * s); cv.height = Math.round(full.height * s);
      var quad = null, drag = -1, dragged = false;
      function draw() {
        ctx.drawImage(full, 0, 0, cv.width, cv.height);
        if (!quad) return;
        ctx.lineWidth = 3; ctx.strokeStyle = '#2f9e6b'; ctx.fillStyle = 'rgba(47,158,107,0.12)';
        ctx.beginPath(); quad.forEach(function (p, i) { var x = p[0] * s, y = p[1] * s; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.closePath(); ctx.fill(); ctx.stroke();
        quad.forEach(function (p) { ctx.beginPath(); ctx.arc(p[0] * s, p[1] * s, 13, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = '#2f7d74'; ctx.stroke(); });
      }
      draw();
      var done = function (r) { view.hidden = true; cleanup(); resolve(r); };
      function pos(e) { var r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width / s, (e.clientY - r.top) * cv.height / r.height / s]; }
      function down(e) {
        if (!quad) return; var p = pos(e), best = -1, bd = 1e9;
        quad.forEach(function (q, i) { var d = Math.hypot(q[0] - p[0], q[1] - p[1]) * s; if (d < bd) { bd = d; best = i; } });
        if (bd < 60) { drag = best; try { cv.setPointerCapture(e.pointerId); } catch (x) {} e.preventDefault(); }
      }
      function move(e) { if (drag < 0) return; dragged = true; var p = pos(e); quad[drag] = [Math.max(0, Math.min(full.width, p[0])), Math.max(0, Math.min(full.height, p[1]))]; draw(); e.preventDefault(); }
      function up() { drag = -1; }
      cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
      var bRead = $('#scan-go'), bCancel = $('#scan-cancel'), bAuto = $('#scan-auto'), bSkip = $('#scan-skip');
      function cleanup() { cv.removeEventListener('pointerdown', down); cv.removeEventListener('pointermove', move); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); bRead.onclick = bCancel.onclick = bAuto.onclick = bSkip.onclick = null; }
      bRead.onclick = function () { if (quad) done({ quad: quad, full: full, moved: dragged }); };
      bCancel.onclick = function () { done({ cancel: true }); };
      bSkip.onclick = function () { done(null); };
      function auto() {
        msg.textContent = 'بنلقط حدود الجدول…'; bRead.disabled = true;
        setTimeout(function () {
          try { var aq = I.autoQuad(img, full); quad = aq.quad || I.initialQuad(W0, 0.05); msg.textContent = aq.quad ? 'اسحبي النقط الأربع لو القص مش على حدود الجدول، وبعدين «اقرأي».' : 'مقدرتش ألقط الحدود لوحدي. حطي النقط الأربع على أركان الجدول، وبعدين «اقرأي».'; }
          catch (e) { quad = I.initialQuad(W0, 0.04); msg.textContent = 'مقدرتش ألقط الحدود لوحدي. حطي النقط الأربع على أركان الجدول.'; }
          bRead.disabled = false; draw();
        }, 30);
      }
      bAuto.onclick = auto; auto();
    });
  };

  /* ---------- حفظ الشغل في IndexedDB ---------- */
  var DB = 'sm-work', STORE = 'work', KEY = 'current', PROG = 'progress', dbp = null;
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
  var photo = null, timer = null, ptimer = null, lastProg = 0;
  /* الصفوف اللي اتقرت في نص المسح: بنخزن نسخة خفيفة (من غير صور الأرقام) عشان الشغل يرجع */
  function serRows(rows) {
    return rows.map(function (r) {
      return {
        name: r.name, nameConf: r.nameConf, band: r.band, cells: r.cells, nameIdx: r.nameIdx,
        ncols: r.ncols, handRow: r.handRow, nums: r.nums,
        mreads: (r.mreads || []).map(function (m) {
          return { x0: m.x0, probs: Array.prototype.slice.call(m.probs), two: m.two, blob: m.blob };
        })
      };
    });
  }
  window.TQStore = {
    setPhoto: function (blob) { photo = blob || null; this.save(true); },
    save: function (now) {
      function go() {
        if (!window.state) return;
        var rows = state.rows || [];
        if (!rows.length && !photo) return;
        var rec = { rows: rows, edited: state.edited || {}, week: state.week || 0, ts: Date.now(), photo: photo, partial: false };
        /* بنمسح سجل التقدّم بس لما تكون فيه نتيجة كاملة؛ الخروج وسط المسح مايمسحش الشغل */
        tx('readwrite', function (st) { if (rows.length) st.delete(PROG); return st.put(rec, KEY); }).catch(function (e) { console.warn('idb save', e); });
      }
      if (now) { clearTimeout(timer); go(); return; }
      clearTimeout(timer); timer = setTimeout(go, 400);
    },
    /* حفظ وسط المسح: مفتاح لوحده عشان مايمسحش النتيجة الكاملة.
       الكتابة مش debounce: كل صف بييجي بيلغي المؤقت، فكان مايتكتبش ولا مرة أثناء المسح.
       هنا بنكتب فورًا وبعدين كل ٨٠٠ مللي على الأكثر. */
    saveProgress: function (rows, done, total) {
      if (!rows || !rows.length || !photo) return;
      var now = Date.now();
      var write = function () {
        lastProg = Date.now();
        var rec = { partial: true, rows: serRows(rows), done: done || rows.length, total: total || 0, ts: Date.now(), photo: photo };
        tx('readwrite', function (st) { return st.put(rec, PROG); }).catch(function (e) { console.warn('idb progress', e); });
      };
      clearTimeout(ptimer);
      if (!lastProg || now - lastProg >= 800) write();
      else ptimer = setTimeout(write, 800 - (now - lastProg));
    },
    loadProgress: function () { return tx('readonly', function (st) { return st.get(PROG); }).catch(function () { return null; }); },
    load: function () { return tx('readonly', function (st) { return st.get(KEY); }).catch(function () { return null; }); },
    clear: function () { photo = null; clearTimeout(timer); clearTimeout(ptimer); return tx('readwrite', function (st) { st.delete(KEY); return st.delete(PROG); }).catch(function () {}); }
  };
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  window.addEventListener('pagehide', function () { window.TQStore.save(true); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') window.TQStore.save(true); });
})();
