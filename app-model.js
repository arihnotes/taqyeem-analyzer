"use strict";
var ZERO_PROB = 0.90;   /* عتبة قبول الصفر كدرجة حقيقية (أعلى من DIGIT_TH) */
function digitsFromWords(words) {
  var out = [];
  (words || []).forEach(function (w) {
    var d = normalizeDigits(w.text);
    if (!d) return;
    if (d.length > 2) return;
    out.push({ v: parseInt(d, 10), conf: (w.conf === undefined ? 0 : w.conf), x0: (w.bbox && w.bbox.x0) || 0 });
  });
  out.sort(function (a, b) { return a.x0 - b.x0; });
  return out;
}
function cleanName(s) {
  return String(s == null ? '' : s)
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
function arabicName(words) {
  var list = (words || []).slice();
  var boxed = list.filter(function (w) { return w && w.bbox && typeof w.bbox.x0 === 'number'; });
  if (list.length > 1 && boxed.length === list.length) {
    list.sort(function (a, b) { return b.bbox.x0 - a.bbox.x0; });   // ترتيب الكلمات من اليمين إلى اليسار
  }
  var parts = [];
  list.forEach(function (w) {
    var t = cleanName(String((w && w.text) || '').replace(/[^\u0621-\u064A\u0660-\u0669\u06F0-\u06F9\s]/g, ''));
    if (t && t.replace(/\s/g, '').length >= 2) parts.push(t);
  });
  return cleanName(parts.join(' '));
}

/* خطوط عمودية */
function findVLines(cv, y0, y1) {
  var ctx = cv.getContext('2d');
  var w = cv.width;
  var top = Math.max(0, y0), bot = Math.min(cv.height, y1);
  var hh = bot - top;
  if (hh < 10) return [];
  var d = ctx.getImageData(0, top, w, hh).data;
  var cols = new Array(w).fill(0);
  for (var y = 0; y < hh; y++) {
    for (var x = 0; x < w; x++) {
      var i = (y * w + x) * 4;
      var g = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (g < 150) cols[x]++;
    }
  }
  var lines = [];
  for (var x2 = 0; x2 < w; x2++) if (cols[x2] > hh * 0.6) lines.push(x2);
  var groups = [];
  lines.forEach(function (xx) {
    if (!groups.length || xx - groups[groups.length - 1][groups[groups.length - 1].length - 1] > 4) groups.push([xx]);
    else groups[groups.length - 1].push(xx);
  });
  return groups.map(function (g) { return g[Math.floor(g.length / 2)]; });
}
async function ocrCell(cv, x0, y0, x1, y1, langs, psm, whitelist, targetH, wide) {
  var pad = 3;
  var padX = wide ? 1 : Math.max(3, Math.round((x1 - x0) * 0.12));
  var c = cropBand(cv, Math.max(0, y0 + pad), y1 - pad, Math.max(0, x0 + padX), x1 - padX, targetH || 80);
  return await ocrCanvas(langs, c, psm, whitelist);
}
function bestDigit(res) {
  var best = null;
  (res.words || []).forEach(function (w) {
    var d = normalizeDigits(w.text);
    if (!d || d.length > 2) return;
    var conf = w.conf === undefined ? 0 : w.conf;
    if (!best || conf > best.conf) best = { v: parseInt(d, 10), conf: conf, raw: w.text };
  });
  if (!best) {
    var t = normalizeDigits(res.text);
    if (t && t.length <= 2) best = { v: parseInt(t, 10), conf: Math.round(res.confidence || 0), raw: res.text };
  }
  return best;
}

/* تحليل الصورة: صفوف الجدول ← أرقام كل صف + الاسم */
/* ---------- قارئ الأرقام على الجهاز (موديل ٢٨×٢٨) ---------- */
function digitModelReady() {
  if (!window.__digitsReady) return Promise.resolve(false);
  return window.__digitsReady;
}
/* يقرا خانة واحدة من الصورة المعالجة: يرجّع احتمالات ٢٠ فئة (٠-٩ عربي، ٠-٩ إنجليزي) */
/* يفصل رقمين جانب بعض: بيرجّع نصفين لو فيه فراغ بينهم، وإلا null */
function splitTwoGlyphs(sub, w, h) {
  var i, x, y, max = 0;
  for (i = 0; i < w * h; i++) { var v = (255 - sub[i]) / 255; if (v > max) max = v; }
  if (max < 0.3) return null;
  var thr = Math.max(0.25, 0.45 * max);
  var col = new Array(w), x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (x = 0; x < w; x++) {
    var c = 0;
    for (y = 0; y < h; y++) if ((255 - sub[y * w + x]) / 255 > thr) { c++; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    col[x] = c;
    if (c) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
  }
  if (x1 < 0 || y1 < 0) return null;
  var bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  if (bw < bh * 0.45) return null;                 /* أضيق من إنه يشيل رقمين */
  /* وديان عمودية: أعمدة مفيهاش حبر جوه حدود الحبر — الحد الفاصل بين رقمين */
  var minGap = Math.max(2, Math.round(bw * 0.035));
  var best = null, gapStart = -1;
  for (x = x0 + 1; x <= x1; x++) {
    var empty = (x <= x1 && col[x] === 0);
    if (empty && gapStart < 0) gapStart = x;
    if (!empty && gapStart >= 0) {
      var gw = x - gapStart, cut = gapStart + Math.floor(gw / 2);
      var lw = cut - x0, rw = x1 - cut + 1;
      if (gw >= minGap && lw >= bw * 0.18 && rw >= bw * 0.18) {
        var score = gw - Math.abs((x0 + x1) / 2 - cut) * 0.25;   /* أوسع وادي وأقربه للنص */
        if (!best || score > best.score) best = { cut: cut, score: score };
      }
      gapStart = -1;
    }
  }
  if (!best) return null;
  var cut2 = best.cut;
  var lw2 = cut2 - x0, rw2 = x1 - cut2 + 1;
  function part(px0, pw) {
    var out = new Uint8Array(pw * bh);
    for (var yy = 0; yy < bh; yy++) for (var xx = 0; xx < pw; xx++) out[yy * pw + xx] = sub[(y0 + yy) * w + (px0 + xx)];
    return { sub: out, w: pw, h: bh };
  }
  return [part(x0, lw2), part(cut2, rw2)];
}
/* إحصاءات بقعة الحبر داخل الخانة: بتميّز الصفر الحقيقي عن نقطة عابرة أو أثر خط */
function blobStats(sub, w, h) {
  var ink = 0, x0 = w, x1 = -1, y0 = h, y1 = -1, thr = 160;
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      if (sub[y * w + x] < thr) { ink++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  if (ink < 1 || x1 < 0) return { ink: 0, w: w, h: h, bw: 0, bh: 0, fill: 0, edge: true, ok: false };
  var bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  return { ok: true, ink: ink, w: w, h: h, bw: bw, bh: bh, fill: ink / (bw * bh),
           edge: (x0 <= 1 || y0 <= 1 || x1 >= w - 2 || y1 >= h - 2) };
}
/* الصفر المقروء بثقة يُقبل كدرجة حقيقية بس لو شكل الحبر يحتمل إنه صفر:
   مش نقطة عابرة صغيرة، مش مربع مصمت، مش أثر خط لازق في حدود الخانة.
   غير كده يفضل «؟» — مفيش تخمين. */
function zeroPlausible(b) {
  if (!b || !b.ok || !b.ink) return false;
  if (b.ink < 6) return false;
  if (b.bh < Math.max(5, 0.045 * b.h)) return false;
  if (b.bw < Math.max(4, 0.03 * b.w)) return false;
  if (b.fill > 0.92) return false;
  if (b.bw > 0.75 * b.w) return false;
  var ar = b.bh / b.bw;
  if (ar < 0.45 || ar > 2.2) return false;
  if (b.edge) return false;
  return true;
}
/* نفس القياس لكن من الـ canvas مباشرة (لخط tesseract اللي مش بيمر على الموديل) */
function cellInkBlob(cv, x0, y0, x1, y1) {
  var w = cv.width, h = cv.height;
  var pad = Math.max(4, Math.round(Math.min(x1 - x0, y1 - y0) * 0.08));
  var a = Math.max(0, Math.ceil(x0) + pad), b2 = Math.min(w, Math.floor(x1) - pad);
  var c2 = Math.max(0, Math.ceil(y0) + pad), d2 = Math.min(h, Math.floor(y1) - pad);
  var cw = b2 - a, ch = d2 - c2;
  if (cw < 8 || ch < 8) return null;
  var im = cv.getContext('2d').getImageData(a, c2, cw, ch).data;
  var sub = new Uint8Array(cw * ch);
  for (var i = 0, j = 0; i < im.length; i += 4, j++) sub[j] = (im[i] * 0.299 + im[i + 1] * 0.587 + im[i + 2] * 0.114) | 0;
  return blobStats(sub, cw, ch);
}
function modelCellRead(gray, gw, cell, band, padF) {
  var lib = window.__digitLib, model = window.__digitModel;
  if (!lib || !model || !gray) return null;
  var gh = Math.round(gray.length / gw);
  /* هامش داخلي يمنع دخول خط الجدول في الخانة (خطوط الصورة المعالجة أسمك من الأصل) */
  var padK = (padF == null ? 0.08 : padF);
  var pad = Math.max(2, Math.round(Math.min(cell.x1 - cell.x0, band.y1 - band.y0) * padK));
  var x0 = Math.max(0, Math.ceil(cell.x0) + pad), x1 = Math.min(gw, Math.floor(cell.x1) - pad);
  var y0 = Math.max(0, Math.ceil(band.y0) + pad), y1 = Math.min(gh, Math.floor(band.y1) - pad);
  var cw = x1 - x0, ch = y1 - y0;
  if (cw < 8 || ch < 8) return null;
  var sub = new Uint8Array(cw * ch);
  for (var y = 0; y < ch; y++) {
    var off = (y0 + y) * gw + x0;
    for (var x = 0; x < cw; x++) sub[y * cw + x] = gray[off + x];
  }
  /* لو فضل أثر لخط الجدول: نشيل الصفوف/الأعمدة اللي كلها حبر */
  var rowInk = function (yy) { var c = 0; for (var x2 = 0; x2 < cw; x2++) if (sub[yy * cw + x2] < 128) c++; return c / cw; };
  var colInk = function (xx) { var c = 0; for (var y2 = 0; y2 < ch; y2++) if (sub[y2 * cw + xx] < 128) c++; return c / ch; };
  var a = 0, b = ch - 1, p2 = 0, q = cw - 1;
  while (a < b && rowInk(a) > 0.8) a++;
  while (b > a && rowInk(b) > 0.8) b--;
  while (p2 < q && colInk(p2) > 0.8) p2++;
  while (q > p2 && colInk(q) > 0.8) q--;
  var nw = q - p2 + 1, nh = b - a + 1;
  if (nw > 8 && nh > 8 && (nw < cw || nh < ch)) {
    var s2 = new Uint8Array(nw * nh);
    for (var y3 = 0; y3 < nh; y3++) for (var x3 = 0; x3 < nw; x3++) s2[y3 * nw + x3] = sub[(a + y3) * cw + (p2 + x3)];
    sub = s2; cw = nw; ch = nh;
  }
  var nz = lib.normalizeGlyph(sub, cw, ch);
  if (!nz.ok) return null;
  var probs = model.forward(nz.data);
  /* خانتين جانب بعض (١٠ أو ٢٥): الموديل بيقرا رقم واحد، فبنقسّم الخانة ونقرا كل رقم لوحده */
  var two = null;
  try {
    var parts = splitTwoGlyphs(sub, cw, ch);
    if (parts) {
      var n1 = lib.normalizeGlyph(parts[0].sub, parts[0].w, parts[0].h);
      var n2 = lib.normalizeGlyph(parts[1].sub, parts[1].w, parts[1].h);
      if (n1.ok && n2.ok) {
        var q1 = model.forward(n1.data), q2 = model.forward(n2.data);
        var b1 = 0, b2 = 0, t2;
        for (t2 = 1; t2 < 20; t2++) { if (q1[t2] > q1[b1]) b1 = t2; if (q2[t2] > q2[b2]) b2 = t2; }
        var c1 = q1[b1], c2 = q2[b2];
        if (c1 >= DIGIT_TH && c2 >= DIGIT_TH) two = { a: b1 % 10, b: b2 % 10, conf: Math.min(c1, c2) };
      }
    }
  } catch (e) {}
  return { probs: probs, two: two, blob: blobStats(sub, cw, ch), glyph: Array.from(nz.data) };
}

/* خانة فاضية فعلًا (مفيش حبر جوه الإطار) مش «؟»: الأسبوع اللي لسه ما اتكتبش مش المفروض يطلب مراجعة ولا يتقرأ منه رقم من حرف خط الجدول. */
function markBlankCells(cv, r) {
  if (!r || !r.band || !r.cells || !r.colOf) return;
  var y0 = Math.max(0, Math.round(r.band.y0)), y1 = Math.min(cv.height, Math.round(r.band.y1)), hh = y1 - y0;
  if (hh < 10) return;
  var cw = cv.width, d = cv.getContext('2d').getImageData(0, y0, cw, hh).data, blanks = {};
  for (var i = 0; i < r.cells.length; i++) {
    if (i === r.nameIdx) continue;
    var c = r.cells[i], wd = c.x1 - c.x0;
    if (wd < 12) continue;
    var ix = Math.max(5, Math.round(wd * 0.2)), iy = Math.max(4, Math.round(hh * 0.2));
    var xa = Math.max(0, c.x0 + ix), xb = Math.min(cw, c.x1 - ix), ya = iy, yb = hh - iy, tot = 0, hist = new Array(256).fill(0);
    for (var y = ya; y < yb; y++) for (var x = xa; x < xb; x++) { var q = (y * cw + x) * 4; hist[Math.round((d[q] + d[q + 1] + d[q + 2]) / 3)]++; tot++; }
    /* حبر = أغمق من ورق الخانة نفسها بفرق واضح (الرصاص الفاتح كمان يتعد حبر، مش بس الغامق) */
    var acc = 0, med = 255; for (var h2 = 0; h2 < 256; h2++) { acc += hist[h2]; if (acc >= tot / 2) { med = h2; break; } }
    var cut = Math.min(140, med - 35), ink = 0; for (var h3 = 0; h3 < 256 && h3 < cut; h3++) ink += hist[h3];
    if (tot > 0 && ink / tot < 0.008) blanks[i] = true;
  }
  var keys = Object.keys(blanks);
  if (!keys.length) return;
  r.nums = (r.nums || []).filter(function (n) {
    for (var k = 0; k < r.cells.length; k++) if (blanks[k] && n.x0 >= r.cells[k].x0 - 2 && n.x0 < r.cells[k].x1) return false;
    return true;
  });
  keys.forEach(function (k) { r.colOf[k] = { blank: true, v: null, conf: 100 }; });
}
/* خانة مفيهاش ولا أثر حبر خالص: مفيش داعي نسأل الموديل عنها.
   نفس معيار markBlankCells لكن أشد بكتير (٣ بكسل حبر على الأكثر) عشان مايتخطاش
   خانة فيها أي أثر كتابة — التخطي هنا مايغيّرش أي نتيجة، بيسرّع بس. */
function cellTrulyEmpty(gray, gw, cell, band) {
  var gh = Math.round(gray.length / gw);
  var pad = Math.max(4, Math.round(Math.min(cell.x1 - cell.x0, band.y1 - band.y0) * 0.08));
  var x0 = Math.max(0, Math.ceil(cell.x0) + pad), x1 = Math.min(gw, Math.floor(cell.x1) - pad);
  var y0 = Math.max(0, Math.ceil(band.y0) + pad), y1 = Math.min(gh, Math.floor(band.y1) - pad);
  if (x1 - x0 < 8 || y1 - y0 < 8) return false;
  var hist = new Array(256).fill(0), tot = 0, y, x;
  for (y = y0; y < y1; y++) { var off = y * gw; for (x = x0; x < x1; x++) { hist[gray[off + x] | 0]++; tot++; } }
  if (!tot) return false;
  var acc = 0, med = 255;
  for (var i = 0; i < 256; i++) { acc += hist[i]; if (acc >= tot / 2) { med = i; break; } }
  var cut = Math.min(140, med - 35), ink = 0;
  for (var h3 = 0; h3 < 256 && h3 < cut; h3++) ink += hist[h3];
  return ink < 3;
}
async function analyze(img, onStep, resume) {
  var cv = preprocess(img);
  var bands = findBands(cv);
  /* خطوط الأعمدة: تُقاس على جسم الجدول كله (أدق بكتير من شريط شريط) */
  var vxAll = [];
  if (bands.length >= 2) {
    vxAll = findVLines(cv, bands[0].y0, bands[bands.length - 1].y1);
    if (vxAll.length < 3) vxAll = [];
    /* عمود فاضي تمامًا (مسافة أو خط زيادة) بيتشال: الجدول 26 عمود والحساب بيتلخبط لو زاد واحد */
    if (false && vxAll.length >= 6) {
      var ty0 = bands[0].y0, ty1 = bands[bands.length - 1].y1;
      var im0 = cv.getContext('2d').getImageData(0, ty0, cv.width, ty1 - ty0);
      var dd0 = im0.data, cw0 = cv.width, keepL = [vxAll[0]];
      for (var ci2 = 0; ci2 + 1 < vxAll.length; ci2++) {
        var xa = Math.max(0, vxAll[ci2] + 5), xb = Math.min(cw0 - 1, vxAll[ci2 + 1] - 5), ink0 = 0;
        for (var yy0 = 0; yy0 < ty1 - ty0; yy0 += 3) {
          for (var xx0 = xa; xx0 < xb; xx0 += 2) {
            var ii0 = (yy0 * cw0 + xx0) * 4;
            if ((dd0[ii0] + dd0[ii0 + 1] + dd0[ii0 + 2]) / 3 < 150) ink0++;
          }
        }
        if (ink0 > 3) keepL.push(vxAll[ci2 + 1]);   /* العمود فيه حبر → نحتفظ بحدّه */
      }
      if (keepL.length >= 6 && keepL.length < vxAll.length) vxAll = keepL;
    }
  }
  /* لو خطوط الجدول مش موجودة، مفيش فايدة نقرا خانات: نرجع فورًا عشان الرفض يظهر بسرعة */
  if (vxAll.length < 6 || bands.length < 3) {
    return { rows: [], header: { weeks: 0, monthly: false, numCol: false, text: '' }, plan: null,
             bandH: 0, ncols: 0, width: cv.width, height: cv.height, bands: bands.length, vlines: vxAll.length, vspan: vxAll.length ? [vxAll[0], vxAll[vxAll.length - 1], cv.width] : null,
             arabicSeen: false, tplUsed: false, zeroDoubt: false, modelCells: 0, handRows: 0,
             script: 'arabic', mass: { ar: 0, en: 0 }, refuse: true };
  }
  /* حارس مبكر: شبكة بعدد أعمدة مستحيل (شظية أو صورة مش كشف) تترفض قبل أي قراءة أسماء أو أرقام.
     ده مش بيوسّع القبول: أي شبكة مش من أعمدة كشفها المعروف (٢٠ لـ ٤٠) بترفض زي الأول، بس أسرع. */
  var ncol0 = vxAll.length - 1;
  if (ncol0 < 20 || ncol0 > 40) {
    return { rows: [], header: { weeks: 0, monthly: false, numCol: false, text: '' }, plan: null,
             bandH: 0, ncols: ncol0, width: cv.width, height: cv.height, bands: bands.length, vlines: vxAll.length,
             vspan: vxAll.length ? [vxAll[0], vxAll[vxAll.length - 1], cv.width] : null,
             arabicSeen: false, tplUsed: false, zeroDoubt: false, modelCells: 0, handRows: 0,
             script: 'arabic', mass: { ar: 0, en: 0 }, refuse: true, preGuard: true };
  }
  var mode = state.scriptMode || 'auto';
  /* وضع «أرقام مطبوعة» بيقرأ بموديل الأرقام زي التلقائي: الموديل بيقرا المطبوع أدق بكتير من tesseract.
     لو الموديل مش متاح (أول تشغيل أو الملفات مش محفوظة) بيرجع لـ tesseract زي الأول. */
  var libOk = await digitModelReady();
  var gray = libOk ? _grayOf(cv) : null;
  var modelCellsTotal = 0, handRows = 0;
  var w = cv.width;
  var rows = [];
  var arabicSeen = false;
  var tplUsed = false;
  var zeroDoubt = false;
  var total = bands.length + 1;
  var done = 0;
  /* استكمال مسح اتقطع: الصفوف اللي اتقرت قبل الخروج بتترجع من التخزين،
     بشرط إن هندسة الصفوف هي هي (نفس الصورة = نفس الشرائط). */
  var startAt = 0;
  if (resume && resume.rows && resume.rows.length && bands.length) {
    var okR = resume.rows.length <= bands.length;
    for (var ri2 = 0; okR && ri2 < resume.rows.length; ri2++) {
      var rb2 = resume.rows[ri2] && resume.rows[ri2].band;
      if (!rb2 || Math.abs(rb2.y0 - bands[ri2].y0) > 14 || Math.abs(rb2.y1 - bands[ri2].y1) > 14) okR = false;
    }
    if (okR) {
      rows = resume.rows;
      startAt = rows.length;
      rows.forEach(function (r0) { modelCellsTotal += (r0.mreads || []).length; });
    }
  }
  var report = function () { done++; if (onStep) onStep(Math.min(0.99, (done + startAt) / total), done + startAt, bands.length, rows); };
  for (var i = startAt; i < bands.length; i++) {
    var b = bands[i];
    var vx = vxAll.length >= 3 ? vxAll : findVLines(cv, b.y0, b.y1);
    var cells = [];
    if (vx.length >= 3) {
      for (var k = 0; k + 1 < vx.length; k++) cells.push({ x0: vx[k], x1: vx[k + 1] });
    } else {
      var cw = Math.floor(w / 5);
      for (var q = 0; q < 5; q++) cells.push({ x0: q * cw, x1: (q + 1) * cw });
    }
    var nameIdx = 0, widest = 0;
    cells.forEach(function (c, idx) { var ww = c.x1 - c.x0; if (ww > widest) { widest = ww; nameIdx = idx; } });
    /* لو كل الأعمدة بنفس العرض (جدول مش متساوي) عمود الاسم هو الأيمن في كشف عربي */
    var widths = cells.map(function (c) { return c.x1 - c.x0; }).sort(function (a, b) { return a - b; });
    var medW = widths[Math.floor(widths.length / 2)] || 0;
    if (medW && widest < medW * 1.25) nameIdx = cells.length - 1;
    var nums = [], cellHit = {};
    var plan0 = planColumns(cells.length, null);
    /* بنقرا كل خانة؛ مفيش عمود بيتخطّى عشان الترتيب ما يزحلقش */
    var isWeekSum = function (ci) { return false; };
    /* لما موديل الأرقام شغّال، هو اللي بيقرا كل خانة. tesseract مش بيلمس الأرقام خالص. */
    if (mode !== 'hand' && !libOk) {
    for (var ci = 0; ci < cells.length; ci++) {
      if (ci === nameIdx) continue;
      if (isWeekSum(ci)) continue;                      // متوسط الأسبوع مطبوع ومحسوب في التطبيق
      var cell = cells[ci];
      var d = null;
      try {
        var r1 = await ocrCell(cv, cell.x0, b.y0, cell.x1, b.y1, 'eng', 10, '0123456789', 90);
        d = bestDigit(r1);
        if (d) d.eng = true;
      } catch (e) {}
      try {
        var r2 = await ocrCell(cv, cell.x0, b.y0, cell.x1, b.y1, 'ara', 10, '\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669', 90);
        var d2 = bestDigit(r2);
        if (d2) d2.ara = true;
        if (d2 && (!d || d2.conf > d.conf + 3)) d = d2;
      } catch (e) {}
      if (!d || d.v === 0) {
        var mt = null;
        try {
          var cellCv = cropBand(cv, b.y0 + 3, b.y1 - 3, cell.x0 + 3, cell.x1 - 3, 90);
          mt = matchDigit(cellCv);
        } catch (e) {}
        if (mt && mt.v !== 0) { d = { v: mt.v, conf: 70 }; tplUsed = true; }
        else if (d && d.v === 0) {
          /* صفر من tesseract: بنقبله لو الثقة عالية والحبر شكله صفر محتمل */
          var zb = null;
          try { zb = cellInkBlob(cv, cell.x0, b.y0, cell.x1, b.y1); } catch (e) {}
          if (d.conf >= 85 && zeroPlausible(zb)) d = { v: 0, conf: Math.round(d.conf), eng: !!d.eng };
          else { d = null; zeroDoubt = true; }
        }
      }
      /* خط tesseract مفيش موديل بيصدّقه: بنقبل قراءته بثقة عالية بس (≥٨٥)، وإلا «؟».
         من غير البوابة دي رقم بثقة ٢٥٪ كان بيتحسب درجة في وضع «أرقام مطبوعة». */
      if (d && d.conf < 85) { d = null; }
      if (d) { nums.push({ v: d.v, conf: d.conf, x0: cell.x0, eng: !!d.eng }); cellHit[ci] = d.conf >= 55 ? 1 : 0; }
    }
    }
    nums.sort(function (a, bb) { return a.x0 - bb.x0; });
    var arDigits = [];
    /* مسح tesseract للصف كله بيتشغّل بس لما الموديل ما قراش ولا خانة في الصف.
       الموديل هو المرجع في الأرقام، وtesseract مش بيعدّل قراءته. */
    if (mode !== 'hand' && !libOk) try {
      var numRight = 0, numLeft = 1e9;
      for (var cj = 0; cj < cells.length; cj++) {
        if (cj === nameIdx) continue;
        if (cells[cj].x0 < numLeft) numLeft = cells[cj].x0;
        if (cells[cj].x1 > numRight) numRight = cells[cj].x1;
      }
      var rowRes = await ocrCell(cv, numLeft, b.y0, numRight, b.y1, 'ara', 7, '\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669 ', 110);
      var toks = String(rowRes.text || '').split(/\s+/);
      toks.forEach(function (t) {
        var d = normalizeDigits(t);
        if (d && d.length <= 2) arDigits.push({ v: parseInt(d, 10), conf: Math.round(rowRes.confidence || 0) });
      });
      if (arDigits.length >= 2 && nums.length === 0 && cells.length >= 5 && Math.round(rowRes.confidence || 0) >= 55) arabicSeen = true;
    } catch (e) {}
    var numericCells = cells.length - 1;
    var arabicFullRow = false;
    if (nums.length < numericCells && arDigits.length >= numericCells) {
      arabicFullRow = true;
      nums = arDigits.slice(0, numericCells).map(function (d, ix) { return { v: d.v, conf: Math.min(d.conf, 72), x0: ix }; });
    } else if (nums.length && arDigits.length === nums.length) {
      nums = nums.map(function (n, ix) {
        var a = arDigits[ix];
        if (!a) return n;
        if (a.conf > n.conf + 5) return { v: a.v, conf: Math.min(a.conf, 72), x0: n.x0 };
        return n;
      });
    }
    var name = '', nameConf = 0;
    try {
      var nc = cells[nameIdx];
      var nr = await ocrCell(cv, Math.max(0, nc.x0 - 6), b.y0, Math.min(w - 1, nc.x1), b.y1, 'ara', 6, '', 130, true);
      name = arabicName(nr.words) || String(nr.text || '').replace(/[^\u0621-\u064A\s]/g, '').trim();
      var nw = (nr.words || []).filter(function (x) { return x && x.text && /[\u0621-\u064A]/.test(x.text); });
      nameConf = nw.length ? Math.max.apply(null, nw.map(function (x) { return x.conf || 0; })) : 0;
      /* اسم مكتوب بحروف إنجليزي: بنعيد القراءة بمحرك إنجليزي وناخد الأوضح */
      if (!name || !/[\u0621-\u064A]/.test(name)) {
        try {
          var er = await ocrCell(cv, Math.max(0, nc.x0 - 6), b.y0, Math.min(w - 1, nc.x1), b.y1, 'eng', 6, '', 130, true);
          var ewords = (er.words || []).filter(function (x) { return x && x.text && /[A-Za-z]/.test(x.text); });
          var etext = ewords.map(function (x) { return x.text; }).join(' ').replace(/[^A-Za-z\s'.-]/g, '').trim();
          if (etext && etext.length >= 3) {
            name = etext;
            nameConf = Math.max.apply(null, ewords.map(function (x) { return x.conf || 0; }));
          }
        } catch (e2) {}
      }
    } catch (e) {}
    /* موديل الأرقام: يكمّل الخانات اللي tesseract ما قراهاش، ويقرا الصف كله لو باين إنه بخط الإيد */
    var mreads = [], handRow = false;
    if (gray && !arabicFullRow) {
      var numCount = 0, miss = 0;
      for (var mv = 0; mv < cells.length; mv++) {
        if (mv === nameIdx) continue;
        numCount++;
        if (!cellHit[mv]) miss++;
      }
      handRow = (mode === 'hand');   // الصف كله بالموديل في وضع «خط إيد» الصريح بس
      for (var mw = 0; mw < cells.length; mw++) {
        if (mw === nameIdx) continue;
        if (isWeekSum(mw)) continue;
        var mr = modelCellRead(gray, w, cells[mw], b);   // الموديل بيُسأل عن كل خانة رقم
        if (mr) { mreads.push({ x0: cells[mw].x0, probs: mr.probs, two: mr.two, blob: mr.blob, glyph: mr.glyph }); modelCellsTotal++; }
      }
      if (handRow) handRows++;
    }
    report();
    /* مفيش داعي نرمي الشريط لو أرقامه مش واضحة: الصف بيفضل بـ«؟» والاسم بتاعه معاه */
    rows.push({ id: 'r' + i, name: name, nameConf: nameConf, nums: nums, band: b, mreads: mreads, handRow: handRow, ncols: cells.length, nameIdx: nameIdx, cells: cells });
  }
  /* نظام الأرقام من قراءات الموديل نفسها (عربي ٠-٩ أو إنجليزي 0-9) */
  var sheetScript = 'arabic', massAr = 0, massEn = 0;
  if (modelCellsTotal) {
    rows.forEach(function (r) {
      (r.mreads || []).forEach(function (m) {
        for (var i = 0; i < 10; i++) massAr += m.probs[i];
        for (var j = 10; j < 20; j++) massEn += m.probs[j];
      });
    });
    if (massAr > massEn * 1.3) sheetScript = 'arabic';
    else if (massEn > massAr * 1.3) sheetScript = 'ascii';
    else sheetScript = arabicSeen ? 'arabic' : (massEn >= massAr ? 'ascii' : 'arabic');
  }
  rows.forEach(function (r) {
    var base = sheetScript === 'arabic' ? 0 : 10, byX = {};
    (r.nums || []).forEach(function (n) {
      /* في صف بخط الإيد: أرقام tesseract مش موثوقة، ناخد منها الواثق جدًا بس (≥٨٥) */
      if (!r.handRow || n.conf >= 85) byX[Math.round(n.x0)] = n;
    });
    /* مرجع لارتفاع الرقم في الصف: بنقارن بيه حجم الصفر، عشان نقطة عابرة ما تتحسبش صفر */
    var digitH = [];
    (r.mreads || []).forEach(function (m) {
      var bi = 0, bp = -1;
      for (var i = 0; i < 10; i++) if (m.probs[base + i] > bp) { bp = m.probs[base + i]; bi = i; }
      if (!m.two && bi !== 0 && bp >= DIGIT_TH && m.blob && m.blob.ok) digitH.push(m.blob.bh);
    });
    digitH.sort(function (a, b) { return a - b; });
    var refH = digitH.length >= 3 ? digitH[Math.floor(digitH.length / 2)] : 0;
    (r.mreads || []).forEach(function (m) {
      var bi = 0, bp = -1;
      for (var i = 0; i < 10; i++) if (m.probs[base + i] > bp) { bp = m.probs[base + i]; bi = i; }
      /* أزواج بتتلخبط في خط الإيد (٥/٦، ٧/٩، ٤/٩، ٣/٨، ٠/٦): لو التاني قريب والثقة مش عالية جدًا،
         الخانة تفضل «؟» — ممنوع رقم غلط. */
      var CONFUSED = { 0: [6], 1: [7], 3: [8], 4: [9], 5: [6], 6: [5, 0], 7: [1, 9], 8: [3], 9: [4, 7] };
      var guard = false, force = false;
      if (CONFUSED[bi]) {
        var b2p = -1, b2i = -1;
        for (var i3 = 0; i3 < 10; i3++) { if (i3 === bi) continue; if (m.probs[base + i3] > b2p) { b2p = m.probs[base + i3]; b2i = i3; } }
        /* ٨ و٩ بتيجي من الموديل بثقة متوسطة (٠٫٦٥–٠٫٨٩) والتاني بعيد جدًا: نقبلها بقاعدة مقيسة
           على كشفها (٤ خانات كانت بتترفض وهي صح). باقي الأزواج تفضل على ٠٫٩٥ لأن ٥/٦ بتتلخبط بثقة عالية. */
        var loose = (bi === 8 || bi === 9) && bp >= 0.65 && b2p <= 0.12;
        if (loose) force = true;
        else if (CONFUSED[bi].indexOf(b2i) >= 0 && bp < 0.95) { guard = true; bp = 0; }
      }
      /* خانة فيها رقمين (١٠ أو ٢٥): لازم عرض الحبر يشهد إن فيه رقمين فعلًا.
         رقم واحد عرضه تقريبًا زي ارتفاعه؛ من غير الشرط ده خانة «٤» ممكن تتقري «٤٠».
         لو مفيش مرجع ارتفاع للصف، بنقارن بارتفاع الحبر في الخانة نفسها. */
      var refFor2 = refH || (m.blob && m.blob.ok ? m.blob.bh : 0);
      var wideEnough = !!(m.blob && m.blob.ok && refFor2 && m.blob.bw >= 1.25 * refFor2);
      if (m.two && m.two.conf >= DIGIT_TH && wideEnough) {  // خانة فيها رقمين: ١٠ أو ٢٥
        var tv = m.two.a * 10 + m.two.b;
        if (tv >= 10 && tv <= 99) { byX[Math.round(m.x0)] = { v: tv, conf: Math.round(m.two.conf * 100), x0: m.x0, model: true, two: true }; return; }
      }
      if (bp < DIGIT_TH && !force) {
        /* صوت تالت: قوالب خط القلم من كشوفها (لو الموديل العام مش متأكد) */
        try {
          /* قوالب خط القلم بتشتغل بس على جهاز فيه معايرة القلم: جهاز جديد = الموديل العام بس، صفر تحيّز */
          if (window.TQWriter && m.glyph && window.TQCalib && window.TQCalib.has()) {
            var wr = window.TQWriter.classify(m.glyph, bi);
            if (wr && wr.v >= 0 && wr.v <= 9) { byX[Math.round(m.x0)] = { v: wr.v, conf: Math.round(Math.min(99, wr.sim * 100)), x0: m.x0, model: true, writer: true }; return; }
          }
        } catch (ew) {}
        /* قبل الرفض: الخانة بتتقارن بأرقام القلم اللي اتكتبت في المعايرة (لو موجودة) */
        try {
          if (window.TQCalib && m.glyph) {
            var tc = window.TQCalib.classify(m.glyph, base);
            if (tc && tc.v >= 0 && tc.v <= 9) { byX[Math.round(m.x0)] = { v: tc.v, conf: tc.conf, x0: m.x0, model: true, calib: true }; return; }
          }
        } catch (ec) {}
        if (guard) return;          /* زوج متلخبط: مفيش تأكيد بقصّ تاني — تفضل «؟» */
        /* مش متأكد: قراءة تانية بقصّ مختلف، والقبول بس لو القراءتين اتفقتا على نفس الرقم */
        var acc = null;
        try {
          var cellX = null;
          for (var cx = 0; cx < (r.cells || []).length; cx++) {
            if (Math.round(r.cells[cx].x0) === Math.round(m.x0)) { cellX = r.cells[cx]; break; }
          }
          if (cellX) {
            var pads = [0.02, 0.14];
            for (var pi = 0; pi < pads.length && !acc; pi++) {
              var alt = modelCellRead(gray, w, cellX, r.band, pads[pi]);
              if (!alt) continue;
              var abi = 0, abp = -1;
              for (var ai = 0; ai < 10; ai++) if (alt.probs[base + ai] > abp) { abp = alt.probs[base + ai]; abi = ai; }
              if (abi === bi && abp >= DIGIT_TH && !alt.two) {
                if (abi === 0) {
                  if (abp >= ZERO_PROB && zeroPlausible(alt.blob) && (!refH || alt.blob.bh >= 0.18 * refH)) acc = { v: 0, conf: Math.round(Math.min(abp, bp) * 100) };
                } else acc = { v: abi, conf: Math.round(Math.min(abp, 0.90) * 100) };
              }
            }
          }
        } catch (eR) {}
        if (!acc && cellX && !m.two && bi > 0 && m.blob && m.blob.ok && m.blob.bw <= 1.12 * m.blob.bh) {
          var strongValue = function (q) {
            return q && !q.two && [base + bi, (10 - base) + bi].some(function (k) {
              return q.probs[k] >= DIGIT_TH && q.probs.every(function (p, i) { return i % 10 === bi || p < q.probs[k] / 3; });
            });
          };
          if (strongValue(m) && strongValue(modelCellRead(gray, w, cellX, r.band, 0.02)))
            acc = { v: bi, conf: Math.round(DIGIT_TH * 100) };
        }
        if (!acc) return;
        byX[Math.round(m.x0)] = { v: acc.v, conf: acc.conf, x0: m.x0, model: true, agree: true };
        return;
      }
      var kx = Math.round(m.x0);
      /* الصفر: ثقة أعلى + شكل حبر محتمل + حجم يقارن بأرقام الصف، وإلا يفضل «؟» */
      if (bi === 0) {
        var okZero = bp >= ZERO_PROB && zeroPlausible(m.blob) && (!refH || m.blob.bh >= 0.18 * refH);
        if (!okZero) { zeroDoubt = true; return; }
      }
      /* الموديل هو المرجع الوحيد في خانة الرقم: tesseract ما يزوّدش رقم ولا يلغي قراءة الموديل */
      if ((bi === 5 || bi === 6) && m.probs[base + (bi === 5 ? 6 : 5)] >= 0.01) {
        var checkCell = (r.cells || []).find(function (c) { return Math.round(c.x0) === kx; });
        var check = checkCell && modelCellRead(gray, w, checkCell, r.band, 0.02);
        if (!check || check.two || check.probs[base + bi] < 0.95 || check.probs[base + (bi === 5 ? 6 : 5)] >= 0.02) return;
      }
      byX[kx] = { v: bi, conf: Math.round(bp * 100), x0: m.x0, model: true };
    });
    /* في الوضعين التلقائي وخط الإيد: أرقام الموديل بس. tesseract ما يزوّدش رقم في خانة */
    if (gray) {
      /* tesseract مش مصدر لأرقام الدرجات. يُقبل بس كخط رجوع للأرقام اللاتينية المطبوعة
         اللي الموديل ما قراهاش، وفي صف مفيهوش أرقام عربية. */
      var rowHadArabic = false;
      (r.nums || []).forEach(function (n) { if (n.ara) rowHadArabic = true; });
      Object.keys(byX).forEach(function (k) {
        var e = byX[k];
        if (e.model) return;
        if (!rowHadArabic && e.eng && e.conf >= 85 && e.v >= 0 && e.v <= 9) return;
        byX[k] = { v: e.v, conf: 40, x0: e.x0 };
      });
    }
    var nums = [];
    Object.keys(byX).forEach(function (k) { nums.push(byX[k]); });
    nums.sort(function (a, bb) { return a.x0 - bb.x0; });
    r.nums = nums;
    var colOf = {};
    nums.forEach(function (nn) {
      var cs = r.cells || [];
      for (var cix = 0; cix < cs.length; cix++) {
        if (nn.x0 >= cs[cix].x0 - 2 && nn.x0 < cs[cix].x1) { colOf[cix] = { v: nn.v, conf: nn.conf }; break; }
      }
    });
    r.colOf = colOf;
    try { markBlankCells(cv, r); } catch (eb) {}
    delete r.mreads;
  });
  /* خانة سابها الموديل فاضية في كشف لاتيني: قراءة tesseract لاتينية واحدة بثقة عالية بس */
  if (sheetScript !== 'arabic') {
    var gapBudget = 9999;   /* سقف لقراءات tesseract الاحتياطية: تمنع البطء على الكشوف بخط الإيد */
    for (var rg = 0; rg < rows.length; rg++) {
      if (gapBudget <= 0) break;
      var rgR = rows[rg];
      if (!rgR.colOf) continue;
      var csG = rgR.cells || [];
      for (var cg = 0; cg < csG.length; cg++) {
        if (cg === rgR.nameIdx || isWeekSum(cg)) continue;
        if (rgR.colOf[cg]) continue;
        var ccG = csG[cg];
        try {
          if (gapBudget <= 0) break;
          gapBudget--;
          var rfG = await ocrCell(cv, ccG.x0, rgR.band.y0, ccG.x1, rgR.band.y1, 'eng', 10, '0123456789', 90);
          var dfG = bestDigit(rfG);
          if (dfG && dfG.conf >= 85 && dfG.v >= 0 && dfG.v <= 9) rgR.colOf[cg] = { v: dfG.v, conf: Math.round(dfG.conf) };
        } catch (e4) {}
      }
    }
  }
  /* الصفوف اللي أرقامها مش واضحة تفضل موجودة بـ«؟» — مش بنرميها.
     بنشيل بس شريط الرأس (أقصر بكتير من وسيط ارتفاع الصفوف). */
  var hs2 = rows.map(function (r) { return r.band ? (r.band.y1 - r.band.y0) : 0; }).sort(function (a, b) { return a - b; });
  var medH2 = hs2[Math.floor(hs2.length / 2)] || 0;
  rows = rows.filter(function (r) {
    if (r.handRow) return true;
    var bh = r.band ? (r.band.y1 - r.band.y0) : 0;
    if (medH2 > 0 && bh > 0 && bh < 0.62 * medH2) return false;   /* الرأس */
    return true;
  });
  /* عنوان الكشف: أسماء الأسابيع وعمود المتوسط الشهري وعمود رقم الطالب */
  var hdr = { weeks: 0, monthly: false, numCol: false, text: '' };
  try {
    if (bands.length) {
      var hy0 = bands[0].y0, hy1 = (bands.length > 1 && bands[1].y1 - bands[1].y0 < cv.height * 0.09) ? bands[1].y1 : bands[0].y1;
      var hr = await ocrCell(cv, 0, hy0, w, hy1, 'ara', 6, '', 120);
      hdr.text = String(hr.text || '');
      var wk = {}, mm = hdr.text.match(/الأسبوع\s*[\u0660-\u0669\d]/g) || [];
      wk = {}; mm.forEach(function (t) { var d2 = t.replace(/[^\u0660-\u0669\d]/g, ''); var v2 = d2.replace(/[\u0660-\u0669]/g, function (ch) { return String(ch.charCodeAt(0) - 0x0660); }); wk[v2] = 1; });
      hdr.weeks = Object.keys(wk).length;
      hdr.monthly = /متوسط\s*الشهر|المتوسط\s*الشهري|الشهري/.test(hdr.text);
      hdr.numCol = /(^|[\s|])رقم([\s|]|$)/.test(hdr.text);
    }
  } catch (e) {}
  var bandH = 0;
  if (bands.length) { var hs = bands.map(function (b) { return b.y1 - b.y0; }).sort(function (a, b) { return a - b; }); bandH = hs[Math.floor(hs.length / 2)]; }
  var ncolsTyp = 0;
  if (rows.length) { var ncs = rows.map(function (r) { return r.ncols || 0; }).sort(function (a, b) { return a - b; }); ncolsTyp = ncs[Math.floor(ncs.length / 2)]; }
  window.__cellMap = { cv: cv, rows: rows.map(function (r) { return { band: r.band, cells: r.cells, nameIdx: r.nameIdx }; }) };
  return { rows: rows, header: hdr, plan: planColumns(ncolsTyp, hdr), bandH: bandH, ncols: ncolsTyp, width: w, height: cv.height, bands: bands.length, vlines: vxAll.length, vspan: vxAll.length ? [vxAll[0], vxAll[vxAll.length - 1], cv.width] : null, arabicSeen: !!arabicSeen, tplUsed: !!tplUsed, zeroDoubt: !!zeroDoubt, modelCells: modelCellsTotal, handRows: handRows, script: sheetScript, mass: { ar: Math.round(massAr * 100) / 100, en: Math.round(massEn * 100) / 100 } };
}

/* خطة الأعمدة: عدد أسابيع × عدد حقول الأسبوع، وهل فيه عمود رقم طالب أو مجموعة متوسط شهري */
function planColumns(ncols, hdr) {
  var num = (ncols && ncols >= 3) ? ncols - 1 : 0;      // بدون عمود الاسم
  var hW = (hdr && hdr.weeks) || 0, hM = !!(hdr && hdr.monthly), hN = !!(hdr && hdr.numCol);
  var cands = [];
  function add(per, lead, monthly, base, mSize) {
    if (!num) return;
    var mN = monthly ? (mSize || 4) : 0;
    var rest = num - lead - mN;
    if (rest <= 0 || rest % per) return;
    var wk = rest / per;
    if (wk < 1 || wk > 8) return;
    var sc = base;
    if (hW >= 2) sc += (wk === hW ? 10 : -10);
    if (hM) sc += (monthly ? 7 : -7);
    if (hN) sc += (lead ? 6 : -6);
    cands.push({ per: per, lead: lead, monthly: mN, weeks: wk, score: sc });
  }
  /* مجموعة المتوسط الشهري في ورقها خمس خانات زي مجموعة الأسبوع (صفي، منزلي، تقييم، سلوك، متوسط الأسبوع) */
  /* ورقة ٢٨ عمود: المجموع الشهري خلية واحدة (مش خمس) — ١ + ١ + ٥×٥ + الاسم */
  add(5, 1, 1, 16, 1); add(5, 0, 1, 14, 1);
  add(5, 1, 1, 14, 5); add(5, 0, 1, 12, 5);
  add(5, 1, 1, 8); add(5, 0, 1, 7); add(5, 0, 0, 6); add(5, 1, 0, 4);
  add(4, 1, 1, 4); add(4, 0, 1, 3); add(4, 0, 0, 5); add(4, 1, 0, 2);
  if (!cands.length) return null;
  cands.sort(function (a, b) { return b.score - a.score; });
  return cands[0];
}
/* قيم الصف مرتّبة يمين ← يسار على أعمدة الجدول نفسها، عشان خانة مش مقروءة ما تزحلقش الباقي */
function rowSeq(p) {
  var ncols = p.ncols || 0, nameIdx = p.nameIdx, seq = [];
  if (ncols >= 2 && p.colOf) {
    for (var i = ncols - 1; i >= 0; i--) {
      if (i === nameIdx) continue;
      var c = p.colOf[i];
      seq.push(c ? (c.blank ? { v: null, conf: 100, blank: true } : { v: c.v, conf: c.conf }) : null);
    }
    return seq;
  }
  return (p.nums || []).slice().reverse();
}
var HEADER_WORDS = /^(الاسم|الأسماء|اسماء|أسماء|اسم|الطالب|الطلاب|اسم الطالب|كشف|كشف التقييمات|الفصل|الصف|م|رقم)$/;
function isHeaderRow(p) {
  var nm = String(p && p.name || '').replace(/[\s\u0640\u064B-\u0652.,،:;؛"'()\-]/g, '');
  if (!nm || !HEADER_WORDS.test(nm)) return false;
  return !(p.nums || []).some(function (c) { return c && c.conf >= 55; });
}
var HEADER_NAME = /الأسبوع|اسبوع|المتوسط|الشهري|شهري|اسم\s*الطالب|الاسم|رقم|صفي|منزلي|تقييم|سلوك|كشف|الفصل/;
function isHeaderName(p) {
  var nm = String((p && p.name) || '').trim();
  if (!nm) return true;
  return HEADER_NAME.test(nm);
}
function rowsToModel(parsed, plan, names) {
  var src = (parsed || []).filter(function (p) { return !isHeaderRow(p); });
  var hs2 = src.map(function (p) { return (p.band ? (p.band.y1 - p.band.y0) : 0); }).filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; });
  var medH = hs2.length ? hs2[Math.floor(hs2.length / 2)] : 0;
  var cut = 0, usedRun = false;
  if (plan && plan.lead) {
    var nums2 = src.map(function (p) {
      var c0 = rowSeq(p)[0];
      return (c0 && c0.v >= 1 && c0.v <= 400) ? c0.v : null;
    });
    var bestI = -1, bestLen = 0;
    for (var i2 = 0; i2 < nums2.length; i2++) {
      if (nums2[i2] == null) continue;
      var len = 1, prev = nums2[i2];
      for (var j2 = i2 + 1; j2 < nums2.length; j2++) {
        if (nums2[j2] == null) continue;
        if (nums2[j2] > prev && nums2[j2] - prev <= 2) { len++; prev = nums2[j2]; } else break;
      }
      if (len > bestLen) { bestLen = len; bestI = i2; }
    }
    /* الرقم بيثبت الترتيب بس. لو أول الصفوف رقمها ما اتقراش، ده مش معناه إن الجدول يبدأ هناك */
    if (bestLen >= 3 && bestI > 0 && bestI <= 2) { cut = bestI; usedRun = true; }
  }
  if (!usedRun) {
    while (cut < src.length && cut < 2) {
      var p0 = src[cut];
      var bh = p0.band ? (p0.band.y1 - p0.band.y0) : 0;
      if ((medH && bh > medH * 1.25) || isHeaderName(p0)) cut++; else break;
    }
  }
  if (src.length - cut > 0) src = src.slice(cut);
  if (!src.length) src = parsed || [];
  if (!plan) {
    var nT = src.length ? (src[0].nums || []).length : 0;
    plan = { per: (nT >= 10 && nT % 5 === 0) ? 5 : 4, lead: 0, monthly: 0, weeks: 0 };
  }
  /* رقم الطالب في أي طرف؟ ده اللي بيحدد اتجاه خريطة الأعمدة */
  function looksLikeNumberRun(vals) {
    var got = vals.filter(function (v) { return v && v.v >= 1 && v.v <= 200 && v.conf >= 50; });
    if (got.length < 3) return false;
    var inc = 0;
    for (var i2 = 1; i2 < got.length; i2++) if (got[i2].v > got[i2 - 1].v && got[i2].v - got[i2 - 1].v <= 2) inc++;
    return inc >= Math.max(2, Math.floor(got.length * 0.6));
  }
  var sideInfo = null;
  try {
    var seqs = src.map(function (p) { return rowSeq(p); }).filter(function (x) { return x && x.length; });
    if (seqs.length) {
      var atFront = looksLikeNumberRun(seqs.map(function (x) { return x[0]; }));
      var atEnd = looksLikeNumberRun(seqs.map(function (x) { return x[x.length - 1]; }));
      if (atFront !== atEnd) sideInfo = { leadAtFront: atFront, leadAtEnd: atEnd };
    }
  } catch (e) { sideInfo = null; }
  return src.map(function (p, idx) {
    var seq = rowSeq(p);                              // يمين ← يسار على أعمدة الجدول
    var writtenMonth = null;
    if (sideInfo && sideInfo.leadAtFront) {
      /* ورقها: الاسم | المتوسط الشهري (٥) | الأسابيع | رقم — فالمتوسط جنب الاسم والرقم في الطرف التاني */
      seq = seq.slice(5);
      if (plan.lead) seq = seq.slice(0, Math.max(0, seq.length - 1));
    } else if (sideInfo && sideInfo.leadAtEnd && plan.monthly === 5) {
      /* ورقة ٢٧ عمود: المتوسط الشهري جنب الاسم ورقم في الطرف التاني */
      seq = seq.slice(5);
      seq = seq.slice(0, Math.max(0, seq.length - 1));
    } else if (plan.monthly === 1) {
      /* ورقة ٢٨ عمود: الأسابيع | المجموع الشهري (خلية) | رقم الطالب في الطرف الشمال */
      var mCell = plan.lead ? seq[seq.length - 2] : seq[seq.length - 1];
      if (mCell && !mCell.blank && mCell.conf >= 55 && mCell.v != null && mCell.v <= 25) writtenMonth = mCell.v;
      var drop = 1 + (plan.lead ? 1 : 0);
      seq = seq.slice(0, Math.max(0, seq.length - drop));
    } else {
      if (plan.lead) seq = seq.slice(1);              // عمود رقم الطالب
      if (plan.monthly) seq = seq.slice(0, Math.max(0, seq.length - plan.monthly));
    }
    var groups = [];
    var n = seq.length;
    var per = plan.per || 4;
    for (var i = 0; i + per <= n; i += per) groups.push(seq.slice(i, i + per));
    if (!groups.length && n) groups.push(seq.slice(0, per));

    var writtenWeeks = [];
    var weeks = groups.map(function (g) {
      var values = {}, flag = {};
      var wCell = (per >= 5 && g[4] && !g[4].blank && g[4].conf >= 55 && g[4].v != null && g[4].v <= 25) ? g[4].v : null;
      writtenWeeks.push(wCell);
      var anyVal = false;
      FIELDS.forEach(function (f, i) {
        var cell = g[i];
        if (cell && cell.blank) { values[f.key] = null; flag[f.key] = false; return; }
        if (!cell) { values[f.key] = null; flag[f.key] = true; anyVal = true; return; }
        if (cell.conf < 55 || cell.v > f.max) { values[f.key] = null; flag[f.key] = true; anyVal = true; return; }
        values[f.key] = cell.v; flag[f.key] = false; anyVal = true;
      });
      /* أسبوع فيه خانات مكتوبة وخانات فاضية = ناقص، بيطلب كتابة. أسبوع كله فاضي = لسه ما اتكتبش، من غير «؟». */
      if (anyVal) FIELDS.forEach(function (f, i) { var cl = g[i]; if (cl && cl.blank) flag[f.key] = true; });
      return { values: values, flag: flag };
    });
    var sameAll = weeks.every(function (w) {
      var vs = FIELDS.map(function (f) { return w.values[f.key]; });
      return vs.every(function (v) { return v != null && v === vs[0]; });
    });
    var ocrName = (p.name || '').trim();
    var listName = '';
    var numVal = null;
    if (plan.lead) { var firstC = rowSeq(p)[0]; if (firstC && firstC.v >= 1 && firstC.v <= 200) numVal = firstC.v; }
    if (names && names.length) {
      if (numVal && names[numVal - 1]) listName = names[numVal - 1];
      else if (names[idx]) listName = names[idx];
    }
    /* الاسم المطبوع هو الحقيقة؛ القائمة بتكمّل بس، والاختلاف بيبان */
    var ocrOk = !!ocrName && !/^طالب\s/.test(ocrName) && ocrName.split(/\s+/).length >= 2 && (p.nameConf || 0) >= 60;
    var normN = function (t) { return String(t || '').replace(/[\s\u0640\u064B-\u0652]/g, ''); };
    var conflict = !!(ocrOk && listName && normN(ocrName) !== normN(listName));
    var finalName = ocrOk ? ocrName : (listName || ('طالب ' + (numVal || idx + 1)));   // مفيش اسم نصف مقروء
    var rowId = p.id + '_' + idx;
    if (window.__geoById && p.band && p.cells) {
      try { window.__geoById[rowId] = { band: p.band, cells: p.cells, nameIdx: p.nameIdx }; } catch (e) {}
    }
    return {
      id: rowId,
      name: finalName,
      nameConflict: conflict,
      nameMissing: !finalName || /^طالب\s/.test(finalName),
      weeks: weeks,
      /* هندسة الصف من نفس المسح: قصّة «؟» بتاخد منها عشان ما تحصلش إزاحة بين الصفوف */
      geo: (p.band && p.cells) ? { band: p.band, cells: p.cells, nameIdx: p.nameIdx } : null,
      writtenWeeks: writtenWeeks,
      writtenMonth: writtenMonth,
      review: !!sameAll && weeks.length > 0
    };
  });
}

var workers = {};
function getWorker(langs, onProgress) {
  if (workers[langs]) return workers[langs];
  workers[langs] = Tesseract.createWorker(langs, 1, {
    logger: function (m) { if (onProgress && m && typeof m.progress === 'number') onProgress(m.progress); }
  });
  return workers[langs];
}
async function ocrCanvas(langs, cv, psm, whitelist) {
  var w = await getWorker(langs);
  var params = { tessedit_pageseg_mode: String(psm) };
  if (whitelist) params.tessedit_char_whitelist = whitelist;
  else params.tessedit_char_whitelist = '';
  await w.setParameters(params);
  var res = await w.recognize(cv, {}, { text: true, blocks: true });
  var d = (res && res.data) || {};
  var ws = [];
  (d.blocks || []).forEach(function (b) {
    (b.paragraphs || []).forEach(function (p) {
      (p.lines || []).forEach(function (l) {
        (l.words || []).forEach(function (x) { ws.push({ text: x.text, conf: x.confidence, bbox: x.bbox }); });
      });
    });
  });
  return { text: (d.text || '').trim(), words: ws, confidence: d.confidence || 0 };
}

/* تقسيم الصورة لصفوف بالخطوط الأفقية */
function findBands(cv) {
  var ctx = cv.getContext('2d');
  var w = cv.width, h = cv.height;
  var d = ctx.getImageData(0, 0, w, h).data;
  var dark = new Array(h);
  for (var y = 0; y < h; y++) {
    var c = 0;
    for (var x = 0; x < w; x += 2) {
      var i = (y * w + x) * 4;
      var g = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (g < 150) c++;
    }
    dark[y] = c / Math.ceil(w / 2);
  }
  var lines = [];
  for (var y2 = 0; y2 < h; y2++) if (dark[y2] > 0.55) lines.push(y2);
  // تجميع الخطوط المتقاربة
  var groups = [];
  lines.forEach(function (yy) {
    if (!groups.length || yy - groups[groups.length - 1][groups[groups.length - 1].length - 1] > 4) groups.push([yy]);
    else groups[groups.length - 1].push(yy);
  });
  var centers = groups.map(function (g) { return g[Math.floor(g.length / 2)]; });
  var bands = [];
  if (centers.length >= 2) {
    for (var k = 0; k + 1 < centers.length; k++) {
      var y0 = centers[k] + 3, y1 = centers[k + 1] - 3;
      if (y1 - y0 > 14) bands.push({ y0: y0, y1: y1 });
    }
  }
  var pg = pitchGrid(dark, h);
  if (bands.length <= 2) {
    /* مفيش خطوط صفوف متلقطة: نستخدم الشبكة من الخطوة والأصل */
    var fit = fitRowGrid(dark, h);
    if (fit && fit.length > bands.length) bands = fit;
    if (pg && pg.length > bands.length) bands = pg;
  } else if (pg && pg.length > bands.length && (bands.length < 3 || (function () {
      /* الشبكة تحل محل الخطوط الحقيقية بس لو معظم الشرائط أطول من المتوسط بوضوح،
         يعني فيه خطوط صفوف ما اتلقطتش. كشف قصير (٦ طلاب) كان بيتلغى لصالح شبكة
         موحّدة وده كان بيزحلق كل الصفوف صف واحد. */
      var hs = bands.map(function (b) { return b.y1 - b.y0; }).sort(function (a, b) { return a - b; });
      var med = hs[Math.floor(hs.length / 2)] || 0;
      if (!med) return false;
      var tall = bands.filter(function (b) { return (b.y1 - b.y0) > 1.6 * med; }).length;
      return tall >= Math.ceil(bands.length / 2);
    })())) {
    bands = pg;
  }
  /* لو الخطوط المتلقطة كتير ومنتظمة، هي الأدق من الشبكة — الخط المطبوع حقيقة */
  if (!bands.length) {
    var n0 = 8, bh0 = Math.floor(h / n0);
    for (var q0 = 0; q0 < n0; q0++) bands.push({ y0: q0 * bh0 + 2, y1: (q0 + 1) * bh0 - 2 });
  }
  return bands;
}
function cropBand(cv, y0, y1, x0, x1, targetH) {
  var w = Math.round(x1 - x0), h = Math.round(y1 - y0);
  var scale = Math.min(4, Math.max(1, (targetH || 72) / Math.max(1, h)));
  var out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(w * scale));
  out.height = Math.max(1, Math.round(h * scale));
  var c = out.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, out.width, out.height);
  c.imageSmoothingEnabled = true;
  c.drawImage(cv, x0, y0, w, h, 0, 0, out.width, out.height);
  return out;
}
function digitsFromWords(words) {
  var out = [];
  (words || []).forEach(function (w) {
    var d = normalizeDigits(w.text);
    if (!d) return;
    if (d.length > 2) return;
    out.push({ v: parseInt(d, 10), conf: (w.conf === undefined ? 0 : w.conf), x0: (w.bbox && w.bbox.x0) || 0 });
  });
  out.sort(function (a, b) { return a.x0 - b.x0; });
  return out;
}
function cleanName(s) {
  return String(s == null ? '' : s)
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
function arabicName(words) {
  var list = (words || []).slice();
  var boxed = list.filter(function (w) { return w && w.bbox && typeof w.bbox.x0 === 'number'; });
  if (list.length > 1 && boxed.length === list.length) {
    list.sort(function (a, b) { return b.bbox.x0 - a.bbox.x0; });   // ترتيب الكلمات من اليمين إلى اليسار
  }
  var parts = [];
  list.forEach(function (w) {
    var t = cleanName(String((w && w.text) || '').replace(/[^\u0621-\u064A\u0660-\u0669\u06F0-\u06F9\s]/g, ''));
    if (t && t.replace(/\s/g, '').length >= 2) parts.push(t);
  });
  return cleanName(parts.join(' '));
}

/* خطوط عمودية */
function findVLines(cv, y0, y1) {
  var ctx = cv.getContext('2d');
  var w = cv.width;
  var top = Math.max(0, y0), bot = Math.min(cv.height, y1);
  var hh = bot - top;
  if (hh < 10) return [];
  var d = ctx.getImageData(0, top, w, hh).data;
  var cols = new Array(w).fill(0);
  for (var y = 0; y < hh; y++) {
    for (var x = 0; x < w; x++) {
      var i = (y * w + x) * 4;
      var g = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (g < 150) cols[x]++;
    }
  }
  var lines = [];
  for (var x2 = 0; x2 < w; x2++) if (cols[x2] > hh * 0.6) lines.push(x2);
  var groups = [];
  lines.forEach(function (xx) {
    if (!groups.length || xx - groups[groups.length - 1][groups[groups.length - 1].length - 1] > 4) groups.push([xx]);
    else groups[groups.length - 1].push(xx);
  });
  return groups.map(function (g) { return g[Math.floor(g.length / 2)]; });
}
async function ocrCell(cv, x0, y0, x1, y1, langs, psm, whitelist, targetH, wide) {
  var pad = 3;
  var padX = wide ? 1 : Math.max(3, Math.round((x1 - x0) * 0.12));
  var c = cropBand(cv, Math.max(0, y0 + pad), y1 - pad, Math.max(0, x0 + padX), x1 - padX, targetH || 80);
  return await ocrCanvas(langs, c, psm, whitelist);
}
function bestDigit(res) {
  var best = null;
  (res.words || []).forEach(function (w) {
    var d = normalizeDigits(w.text);
    if (!d || d.length > 2) return;
    var conf = w.conf === undefined ? 0 : w.conf;
    if (!best || conf > best.conf) best = { v: parseInt(d, 10), conf: conf, raw: w.text };
  });
  if (!best) {
    var t = normalizeDigits(res.text);
    if (t && t.length <= 2) best = { v: parseInt(t, 10), conf: Math.round(res.confidence || 0), raw: res.text };
  }
  return best;
}

/* تحليل الصورة: صفوف الجدول ← أرقام كل صف + الاسم */


function isPdf(file) {
  return /application\/pdf/i.test(file.type || '') || /\.pdf$/i.test(file.name || '');
}
