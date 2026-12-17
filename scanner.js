/* مسح ضوئي داخل التطبيق: تصحيح الميل + قص حدود الجدول بمنظور (perspective) + تسوية الإضاءة.
   كله على الجهاز بـ canvas، من غير أي مكتبة أو سيرفر. */
(function () {
  function toCanvas(img, maxW) {
    var w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
    var s = Math.min(1, maxW / Math.max(w0, h0));
    var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w0 * s)); c.height = Math.max(1, Math.round(h0 * s));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return { c: c, s: s, w0: w0, h0: h0 };
  }
  function grayOf(c) {
    var d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = c.width * c.height, g = new Float32Array(n);
    for (var i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    return g;
  }
  /* تسوية الإضاءة: الصورة ÷ نسخة مموّهة (box blur بالتكامل) */
  function boxBlur(g, w, h, r) {
    var I = new Float64Array((w + 1) * (h + 1));
    for (var y = 0; y < h; y++) { var row = 0; for (var x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
    var o = new Float32Array(w * h);
    for (var y2 = 0; y2 < h; y2++) {
      var y0 = Math.max(0, y2 - r), y1 = Math.min(h, y2 + r + 1);
      for (var x2 = 0; x2 < w; x2++) {
        var x0 = Math.max(0, x2 - r), x1 = Math.min(w, x2 + r + 1);
        var sum = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
        o[y2 * w + x2] = sum / ((x1 - x0) * (y1 - y0));
      }
    }
    return o;
  }
  function darkMap(g, w, h) {            /* 1 = حبر/خط داكن بالنسبة للجوار */
    var bl = boxBlur(g, w, h, Math.max(6, Math.round(Math.min(w, h) / 40)));
    var b = new Uint8Array(w * h);
    for (var i = 0; i < w * h; i++) b[i] = (g[i] < bl[i] * 0.80) ? 1 : 0;
    return b;
  }
  /* زاوية الميل: أقوى تباين في بروفايل الصفوف بعد تدوير نقاط الحبر */
  function bestAngle(b, w, h, lo, hi, step, vertical) {
    var pts = [];
    for (var y = 0; y < h; y += 2) for (var x = 0; x < w; x += 2) if (b[y * w + x]) pts.push(x, y);
    var best = 0, bestS = -1, cx = w / 2, cy = h / 2, nb = h + w;
    for (var a = lo; a <= hi + 1e-9; a += step) {
      var t = a * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t), prof = new Float32Array(nb + 2);
      for (var i = 0; i < pts.length; i += 2) {
        var dx = pts[i] - cx, dy = pts[i + 1] - cy;
        var v = vertical ? (dx * cs + dy * sn) : (-dx * sn + dy * cs);
        var k = Math.round(v + nb / 2); if (k >= 0 && k < nb) prof[k]++;
      }
      var s = 0; for (var q = 0; q < nb; q++) s += prof[q] * prof[q];
      if (s > bestS) { bestS = s; best = a; }
    }
    return best;
  }
  function rotateCanvas(c, deg) {
    var t = deg * Math.PI / 180, w = c.width, h = c.height;
    var nw = Math.ceil(Math.abs(w * Math.cos(t)) + Math.abs(h * Math.sin(t))), nh = Math.ceil(Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t)));
    var o = document.createElement('canvas'); o.width = nw; o.height = nh;
    var x = o.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, nw, nh);
    x.translate(nw / 2, nh / 2); x.rotate(t); x.drawImage(c, -w / 2, -h / 2);
    return o;
  }
  function fitLine(pts) {          /* y = a*x + b (أو x = a*y + b) بحذف القيم الشاذة */
    var P = pts.slice();
    for (var it = 0; it < 3 && P.length > 3; it++) {
      var n = P.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
      P.forEach(function (p) { sx += p[0]; sy += p[1]; sxx += p[0] * p[0]; sxy += p[0] * p[1]; });
      var den = n * sxx - sx * sx; if (Math.abs(den) < 1e-9) break;
      var a = (n * sxy - sx * sy) / den, b = (sy - a * sx) / n;
      var res = P.map(function (p) { return Math.abs(p[1] - (a * p[0] + b)); });
      var sorted = res.slice().sort(function (x, y) { return x - y; }), med = sorted[Math.floor(n / 2)], lim = Math.max(2, med * 3);
      var P2 = P.filter(function (p, i) { return res[i] <= lim; });
      if (P2.length === P.length || P2.length < 3) { P = P2.length >= 3 ? P2 : P; break; }
      P = P2;
    }
    var n2 = P.length, sx2 = 0, sy2 = 0, sxx2 = 0, sxy2 = 0;
    P.forEach(function (p) { sx2 += p[0]; sy2 += p[1]; sxx2 += p[0] * p[0]; sxy2 += p[0] * p[1]; });
    var d2 = n2 * sxx2 - sx2 * sx2; if (n2 < 3 || Math.abs(d2) < 1e-9) return null;
    var A = (n2 * sxy2 - sx2 * sy2) / d2; return { a: A, b: (sy2 - A * sx2) / n2, n: n2 };
  }
  /* حواف الجدول من شرائح: أول وآخر خط طويل في كل شريحة */
  function edges(b, w, h) {
    var N = 28, top = [], bot = [], lef = [], rig = [];
    for (var i = 0; i < N; i++) {
      var x0 = Math.floor(w * (0.05 + 0.9 * i / N)), x1 = Math.floor(w * (0.05 + 0.9 * (i + 1) / N)), sw = x1 - x0;
      var rows = new Int32Array(h);
      for (var y = 0; y < h; y++) { var c = 0; for (var x = x0; x < x1; x++) c += b[y * w + x]; rows[y] = c; }
      var sm = function (arr, k) { return (arr[k - 1] || 0) + arr[k] + (arr[k + 1] || 0); };
      var first = -1, last = -1;
      for (var y2 = 1; y2 < h - 1; y2++) if (sm(rows, y2) >= sw * 0.7) { if (first < 0) first = y2; last = y2; }
      if (first >= 0) { top.push([(x0 + x1) / 2, first]); bot.push([(x0 + x1) / 2, last]); }
      var y0 = Math.floor(h * (0.05 + 0.9 * i / N)), y1 = Math.floor(h * (0.05 + 0.9 * (i + 1) / N)), sh = y1 - y0;
      var cols = new Int32Array(w);
      for (var x2 = 0; x2 < w; x2++) { var c2 = 0; for (var yy = y0; yy < y1; yy++) c2 += b[yy * w + x2]; cols[x2] = c2; }
      var f2 = -1, l2 = -1;
      for (var x3 = 1; x3 < w - 1; x3++) if (sm(cols, x3) >= sh * 0.7) { if (f2 < 0) f2 = x3; l2 = x3; }
      if (f2 >= 0) { lef.push([(y0 + y1) / 2, f2]); rig.push([(y0 + y1) / 2, l2]); }
    }
    return { T: fitLine(top), B: fitLine(bot), L: fitLine(lef), R: fitLine(rig) };
  }
  function solve8(A, y) {            /* حل نظام ٨×٨ للـ homography */
    var n = 8, M = A.map(function (r, i) { return r.concat([y[i]]); });
    for (var c = 0; c < n; c++) {
      var p = c; for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      var t = M[c]; M[c] = M[p]; M[p] = t;
      for (var r2 = c + 1; r2 < n; r2++) { var f = M[r2][c] / M[c][c]; for (var k = c; k <= n; k++) M[r2][k] -= f * M[c][k]; }
    }
    var x = new Array(n);
    for (var i = n - 1; i >= 0; i--) { var s = M[i][n]; for (var j = i + 1; j < n; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; }
    return x;
  }
  function homog(quad, outW, outH) {
    var dst = [[0, 0], [outW, 0], [outW, outH], [0, outH]], A = [], y = [];
    for (var i = 0; i < 4; i++) {
      var X = dst[i][0], Y = dst[i][1], u = quad[i][0], v = quad[i][1];
      A.push([X, Y, 1, 0, 0, 0, -u * X, -u * Y]); y.push(u);
      A.push([0, 0, 0, X, Y, 1, -v * X, -v * Y]); y.push(v);
    }
    return solve8(A, y);
  }
  function applyH(H, x, y) { var d = H[6] * x + H[7] * y + 1; return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d]; }
  function warp(src, quad, outW, outH) {
    /* quad: [tl,tr,br,bl] في إحداثيات src. نحسب homography من المستطيل الناتج إلى quad ونرسم بالعكس */
    var dst = [[0, 0], [outW, 0], [outW, outH], [0, outH]], A = [], y = [];
    for (var i = 0; i < 4; i++) {
      var X = dst[i][0], Y = dst[i][1], u = quad[i][0], v = quad[i][1];
      A.push([X, Y, 1, 0, 0, 0, -u * X, -u * Y]); y.push(u);
      A.push([0, 0, 0, X, Y, 1, -v * X, -v * Y]); y.push(v);
    }
    var H = solve8(A, y);
    var sc = src.getContext('2d'), sd = sc.getImageData(0, 0, src.width, src.height).data, sw = src.width, sh = src.height;
    var out = document.createElement('canvas'); out.width = outW; out.height = outH;
    var oc = out.getContext('2d'), od = oc.createImageData(outW, outH), o = od.data;
    for (var yy = 0; yy < outH; yy++) for (var xx = 0; xx < outW; xx++) {
      var dn = H[6] * xx + H[7] * yy + 1, sx = (H[0] * xx + H[1] * yy + H[2]) / dn, sy = (H[3] * xx + H[4] * yy + H[5]) / dn;
      var x0 = Math.floor(sx), y0 = Math.floor(sy), q = (yy * outW + xx) * 4;
      if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) { o[q] = o[q + 1] = o[q + 2] = 255; o[q + 3] = 255; continue; }
      var fx = sx - x0, fy = sy - y0, p00 = (y0 * sw + x0) * 4, p10 = p00 + 4, p01 = p00 + sw * 4, p11 = p01 + 4;
      for (var ch = 0; ch < 3; ch++) o[q + ch] = sd[p00 + ch] * (1 - fx) * (1 - fy) + sd[p10 + ch] * fx * (1 - fy) + sd[p01 + ch] * (1 - fx) * fy + sd[p11 + ch] * fx * fy;
      o[q + 3] = 255;
    }
    oc.putImageData(od, 0, 0); return out;
  }
  function flatten(c) {           /* تسوية الإضاءة وتباين: الصورة ÷ الخلفية المموّهة، مع الحفاظ على اللون */
    var w = c.width, h = c.height, ctx = c.getContext('2d'), im = ctx.getImageData(0, 0, w, h), d = im.data, g = new Float32Array(w * h);
    for (var i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    var sw = Math.max(1, Math.round(w / 8)), sh = Math.max(1, Math.round(h / 8)), sm = document.createElement('canvas'); sm.width = sw; sm.height = sh;
    sm.getContext('2d').drawImage(c, 0, 0, sw, sh);
    var sg = grayOf(sm), bg = boxBlur(sg, sw, sh, 3);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var bx = Math.min(sw - 1, Math.floor(x / 8)), by = Math.min(sh - 1, Math.floor(y / 8)), b = Math.max(40, bg[by * sw + bx]), k = 255 / (b * 1.02), p = (y * w + x) * 4;
      for (var ch = 0; ch < 3; ch++) d[p + ch] = Math.max(0, Math.min(255, d[p + ch] * k));
    }
    ctx.putImageData(im, 0, 0); return c;
  }

  /* «لقطة مسح»: كل بكسل ÷ الإضاءة المحلية، ثم منحنى حاد: الورق أبيض صافي والخطوط والحبر غامقة بنفس القوة في كل الورقة */
  function scanLook(c, lo, hi) {
    var w = c.width, h = c.height, ctx = c.getContext('2d'), im = ctx.getImageData(0, 0, w, h), d = im.data, g = new Float32Array(w * h);
    for (var i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    var bl = boxBlur(g, w, h, Math.max(12, Math.round(w / 70)));
    lo = lo || 0.62; hi = hi || 0.90;
    for (var k = 0, q = 0; k < g.length; k++, q += 4) {
      var r = g[k] / Math.max(30, bl[k]), t = (r - lo) / (hi - lo); t = t < 0 ? 0 : t > 1 ? 1 : t;
      var v = Math.round(255 * t * t * (3 - 2 * t));
      d[q] = d[q + 1] = d[q + 2] = v;
    }
    ctx.putImageData(im, 0, 0); return c;
  }

  /* ضبط الزوايا على الشبكة نفسها: نقص بالتقدير، نبحث عن خطوط الإطار قرب كل حافة، نركّب خطوط ونقاطعها، ونكرر */

  function ridgeMap(g, w, h, horiz, d, t) {     /* خط رفيع داكن: أغمق من جيرانه على الجانبين (حافة الورقة مش خط رفيع) */
    var o = new Uint8Array(w * h), st = horiz ? w : 1;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var i = y * w + x;
      if (horiz ? (y < d || y >= h - d) : (x < d || x >= w - d)) continue;
      var v = g[i], a = g[i - d * st], b = g[i + d * st];
      if (v < a - t && v < b - t) o[i] = 1;
    }
    return o;
  }
  function lineNear(b, w, h, edge, frac, N, delta) {
    var pts = [], horiz = (edge === 'T' || edge === 'B');
    for (var i = 0; i < N; i++) {
      var f0 = 0.04 + 0.92 * i / N, f1 = 0.04 + 0.92 * (i + 1) / N;
      var along = horiz ? w : h, across = horiz ? h : w;
      var a0 = Math.floor(along * f0), a1 = Math.floor(along * f1), len = a1 - a0;
      var c0 = (edge === 'T' || edge === 'L') ? 0 : across, lo = Math.max(2, Math.round(c0 - delta * across)), hi = Math.min(across - 3, Math.round(c0 + delta * across));
      var cov = [], mx = 0, p;
      for (p = lo; p <= hi; p++) {
        var c = 0;
        for (var t = a0; t < a1; t++) {
          var i0 = horiz ? (p * w + t) : (t * w + p), st = horiz ? w : 1;
          c += (b[i0] | b[i0 - st] | b[i0 + st] | b[i0 - 2 * st] | b[i0 + 2 * st]);
        }
        cov.push(c); if (c > mx) mx = c;
      }
      if (mx < len * frac) continue;
      var pick = -1, n = cov.length, expd = ((edge === 'T' || edge === 'L') ? 0.037 : 0.963) * across - lo, bestD = 1e9;
      for (var kk = 0; kk < n; kk++) {
        if (cov[kk] < len * frac) continue;
        var isMax = true;
        for (var u = 1; u <= 3; u++) { if ((kk - u >= 0 && cov[kk - u] > cov[kk]) || (kk + u < n && cov[kk + u] > cov[kk])) { isMax = false; break; } }
        if (!isMax) continue;
        var dd = Math.abs(kk - expd); if (dd < bestD) { bestD = dd; pick = kk; }
      }
      if (pick < 0) continue;
      pts.push([(a0 + a1) / 2, lo + pick]);
    }
    return pts.length >= 5 ? fitLine(pts) : null;
  }
  function initialQuad(W0, f) {          /* مستطيل داخل الصورة بهامش بسيط: التدقيق على الشبكة هيكمّل */
    f = f == null ? 0.02 : f; var w = W0.w0, h = W0.h0;
    return [[w * f, h * f], [w * (1 - f), h * f], [w * (1 - f), h * (1 - f)], [w * f, h * (1 - f)]];
  }
  function refineQuad(full, quad, iters, opts) {
    var outW = 1400, wpx = Math.max(Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]), Math.hypot(quad[2][0] - quad[3][0], quad[2][1] - quad[3][1])), hpx = Math.max(Math.hypot(quad[3][0] - quad[0][0], quad[3][1] - quad[0][1]), Math.hypot(quad[2][0] - quad[1][0], quad[2][1] - quad[1][1]));
    var outH = Math.round(outW * hpx / wpx), q = quad.map(function (p) { return p.slice(); }), used = 0, delta = opts && opts.delta || 0.12;
    for (var it = 0; it < (iters || 4); it++) {
      var cx0 = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy0 = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
      var qe = q.map(function (p) { return [cx0 + (p[0] - cx0) * 1.08, cy0 + (p[1] - cy0) * 1.08]; });
      var H = homog(qe, outW, outH), wc = warp(full, qe, outW, outH), g = grayOf(wc), b = darkMap(g, outW, outH);
      var bh = ridgeMap(g, outW, outH, true, 5, 14), bv = ridgeMap(g, outW, outH, false, 5, 14);
      var T = lineNear(bh, outW, outH, 'T', 0.5, 48, delta), B = lineNear(bh, outW, outH, 'B', 0.5, 48, delta), L = lineNear(bv, outW, outH, 'L', 0.5, 48, delta), R = lineNear(bv, outW, outH, 'R', 0.5, 48, delta);
      if (!T || !B || !L || !R) break;
      function inter(Hh, V) { var x = (V.a * Hh.b + V.b) / (1 - V.a * Hh.a), y = Hh.a * x + Hh.b; return [x, y]; }
      var c = [inter(T, L), inter(T, R), inter(B, R), inter(B, L)];
      var nq = c.map(function (p) { return applyH(H, p[0], p[1]); });
      var move = 0; for (var k = 0; k < 4; k++) move = Math.max(move, Math.hypot(nq[k][0] - q[k][0], nq[k][1] - q[k][1]));
      q = nq; used++; delta = Math.max(0.03, delta * 0.6);
      if (move < 1.5) break;
    }
    return { quad: q, iters: used };
  }

  /* ---- تقويم الخطوط: الورقة بتنحني شوية، فالخطوط بعد الـperspective بتفضل متقوسة كام بكسل.
     نقيس مكان كل خط في شرائح، نجمّع الشرائح على مكان واحد للخط، ونعدّل الصورة عشان كل خط يبقى مستقيم. ---- */
  function transposeG(g, w, h) { var o = new Float32Array(w * h); for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) o[x * h + y] = g[y * w + x]; return o; }
  /* g: رمادي w×h. بنقيس الخطوط العمودية: offsets[j][x] = المسافة اللي لازم نزحزحها */
  function lineOffsets(g, w, h, strips) {
    var bv = ridgeMap(g, w, h, false, 5, 12), sh = h / strips, peaksByStrip = [], all = [];
    for (var j = 0; j < strips; j++) {
      var y0 = Math.floor(j * sh), y1 = Math.floor((j + 1) * sh), prof = new Float32Array(w);
      for (var y = y0; y < y1; y++) for (var x = 0; x < w; x++) prof[x] += bv[y * w + x];
      var pk = [], thr = (y1 - y0) * 0.55;
      for (var x2 = 3; x2 < w - 3; x2++) {
        var v = prof[x2] + 0.5 * (prof[x2 - 1] + prof[x2 + 1]);
        if (v >= thr * 1.5 && prof[x2] >= prof[x2 - 1] && prof[x2] >= prof[x2 + 1] && prof[x2] >= prof[x2 - 2] && prof[x2] >= prof[x2 + 2]) {
          var sw = 0, sx = 0; for (var u = -2; u <= 2; u++) { sw += prof[x2 + u]; sx += prof[x2 + u] * (x2 + u); }
          pk.push(sx / sw);
        }
      }
      peaksByStrip.push(pk); pk.forEach(function (p) { all.push(p); });
    }
    all.sort(function (a, b) { return a - b; });
    var clusters = [], cur = [];
    all.forEach(function (p) { if (cur.length && p - cur[cur.length - 1] > 9) { clusters.push(cur); cur = []; } cur.push(p); });
    if (cur.length) clusters.push(cur);
    clusters = clusters.filter(function (c) { return c.length >= strips * 0.45; });
    var refs = clusters.map(function (c) { var m = c.slice().sort(function (a, b) { return a - b; }); return m[Math.floor(m.length / 2)]; });
    var offs = [], valid = [];
    for (var j2 = 0; j2 < strips; j2++) {
      var pairs = [];
      refs.forEach(function (r) {
        var best = null, bd = 12; peaksByStrip[j2].forEach(function (p) { var dd = Math.abs(p - r); if (dd < bd) { bd = dd; best = p; } });
        if (best != null) pairs.push([best, r - best]);
      });
      if (pairs.length < Math.max(4, refs.length * 0.5)) { offs.push(null); valid.push(false); continue; }
      pairs.sort(function (a, b) { return a[0] - b[0]; });
      var o = new Float32Array(w), pi = 0;
      for (var x3 = 0; x3 < w; x3++) {
        while (pi + 1 < pairs.length && pairs[pi + 1][0] <= x3) pi++;
        if (x3 <= pairs[0][0]) o[x3] = pairs[0][1];
        else if (x3 >= pairs[pairs.length - 1][0]) o[x3] = pairs[pairs.length - 1][1];
        else { var a = pairs[pi], b2 = pairs[pi + 1], t = (x3 - a[0]) / (b2[0] - a[0]); o[x3] = a[1] + (b2[1] - a[1]) * t; }
      }
      offs.push(o); valid.push(true);
    }
    var nv = valid.filter(Boolean).length;
    if (!refs.length || nv < strips * 0.5) return null;
    for (var j3 = 0; j3 < strips; j3++) if (!offs[j3]) {      /* شريحة من غير خطوط كفاية: نسخة من أقرب شريحة سليمة */
      var bj = -1, bdist = 1e9; for (var k = 0; k < strips; k++) if (valid[k] && Math.abs(k - j3) < bdist) { bdist = Math.abs(k - j3); bj = k; }
      offs[j3] = offs[bj];
    }
    return { offs: offs, nlines: refs.length, strips: strips, valid: nv, maxOff: (function () { var m = 0; offs.forEach(function (o) { for (var x = 0; x < w; x += 7) if (Math.abs(o[x]) > m) m = Math.abs(o[x]); }); return m; })() };
  }
  /* تطبيق زحزحة أفقية: src_x = x - off(x, y) حيث off مدمجة بين الشرائح عموديًا */
  function remapX(c, L) {
    var w = c.width, h = c.height, sd = c.getContext('2d').getImageData(0, 0, w, h).data, out = document.createElement('canvas'); out.width = w; out.height = h;
    var oc = out.getContext('2d'), od = oc.createImageData(w, h), o = od.data, sh = h / L.strips;
    for (var y = 0; y < h; y++) {
      var f = y / sh - 0.5, j0 = Math.max(0, Math.min(L.strips - 1, Math.floor(f))), j1 = Math.min(L.strips - 1, j0 + 1), t = Math.max(0, Math.min(1, f - j0));
      var A = L.offs[j0], B = L.offs[j1];
      for (var x = 0; x < w; x++) {
        var off = A[x] * (1 - t) + B[x] * t, sx = x - off, x0 = Math.floor(sx), fx = sx - x0, q = (y * w + x) * 4;
        if (x0 < 0 || x0 >= w - 1) { o[q] = o[q + 1] = o[q + 2] = 255; o[q + 3] = 255; continue; }
        var p0 = (y * w + x0) * 4;
        for (var ch = 0; ch < 3; ch++) o[q + ch] = sd[p0 + ch] * (1 - fx) + sd[p0 + 4 + ch] * fx;
        o[q + 3] = 255;
      }
    }
    oc.putImageData(od, 0, 0); return out;
  }
  function transposeCanvas(c) {
    var w = c.width, h = c.height, sd = c.getContext('2d').getImageData(0, 0, w, h).data, out = document.createElement('canvas'); out.width = h; out.height = w;
    var oc = out.getContext('2d'), od = oc.createImageData(h, w), o = od.data;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) { var a = (y * w + x) * 4, b = (x * h + y) * 4; o[b] = sd[a]; o[b + 1] = sd[a + 1]; o[b + 2] = sd[a + 2]; o[b + 3] = 255; }
    oc.putImageData(od, 0, 0); return out;
  }
  function straighten(c) {
    var info = { v: null, h: null };
    var g = grayOf(c), Lx = lineOffsets(g, c.width, c.height, 30);
    if (Lx && Lx.maxOff < 40) { c = remapX(c, Lx); info.v = { lines: Lx.nlines, maxOff: Math.round(Lx.maxOff * 10) / 10 }; }
    var t = transposeCanvas(c), gt = grayOf(t), Ly = lineOffsets(gt, t.width, t.height, 30);
    if (Ly && Ly.maxOff < 40) { t = remapX(t, Ly); info.h = { lines: Ly.nlines, maxOff: Math.round(Ly.maxOff * 10) / 10 }; c = transposeCanvas(t); }
    return { canvas: c, info: info };
  }
  /* الواجهة: بترجّع {canvas, info} أو null لو مالقتش حدود جدول موثوقة */
  window.TQScanInternals = { autoQuad: autoQuad, straighten: straighten, refineQuad: refineQuad, initialQuad: initialQuad, homog: homog, warp: warp, flatten: flatten, scanLook: scanLook, toCanvas: toCanvas, grayOf: grayOf, darkMap: darkMap, bestAngle: bestAngle, rotateCanvas: rotateCanvas, edges: edges };

  /* قص تلقائي: نقدّر ميل الصفحة، نجرب كذا مستطيل بداية (هوامش مختلفة)، نضبط كل واحد على الإطار، ونختار اللي شبكته أوضح */
  function gridScore(full, q) {
    var w = 900, wpx = Math.max(Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), Math.hypot(q[2][0] - q[3][0], q[2][1] - q[3][1])), hpx = Math.max(Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]), Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1]));
    if (wpx < 50 || hpx < 50) return -1;
    var h = Math.round(w * hpx / wpx), c = warp(full, q, w, h), g = grayOf(c), Lx = lineOffsets(g, w, h, 20);
    var gt = transposeG(g, w, h), Ly = lineOffsets(gt, h, w, 20);
    return (Lx ? Lx.nlines : 0) + (Ly ? Ly.nlines : 0);
  }
  function autoQuad(img, full) {
    var W0 = toCanvas(img, 1000), w = W0.c.width, h = W0.c.height, g = grayOf(W0.c), b = darkMap(g, w, h);
    var a = bestAngle(b, w, h, -15, 15, 0.5, false); a = bestAngle(b, w, h, a - 0.5, a + 0.5, 0.1, false);
    var t = -a * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t), cx = W0.w0 / 2, cy = W0.h0 / 2, best = null, bestS = -1, tried = [];
    [0.02, 0.07, 0.13, 0.2, 0.28].forEach(function (f) {
      var hw = W0.w0 / 2 * (1 - 2 * f), hh = W0.h0 / 2 * (1 - 2 * f);
      var q = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(function (p) { return [cx + p[0] * cs - p[1] * sn, cy + p[0] * sn + p[1] * cs]; });
      var r; try { r = refineQuad(full, q, 6, { delta: 0.16 }); } catch (e) { return; }
      var sc = gridScore(full, r.quad);
      var ar = Math.abs((r.quad[1][0] - r.quad[0][0]) * (r.quad[3][1] - r.quad[0][1]) - (r.quad[3][0] - r.quad[0][0]) * (r.quad[1][1] - r.quad[0][1])) / (W0.w0 * W0.h0);
      tried.push([f, sc, Math.round(ar * 100)]);
      if (ar > 0.2 && sc > bestS) { bestS = sc; best = r.quad; }
    });
    return { quad: best, score: bestS, angle: a, tried: tried };
  }
  /* مستطيل الجدول من خطوط إطاره الحقيقية: بنلاقي خط فوق وخط تحت (كل واحد ممكن يكون مايل)
     وخط شمال وخط يمين، وبناخد تقاطعاتهم = الزوايا. ده بيصحّح ميل المنظور مش بس الدوران. */
  function lineQuad(cv) {
    var g = grayOf(cv), w = cv.width, h = cv.height;
    if (!g || w < 50 || h < 50) return null;
    var NC = 12, sw = w / NC, NR = 10, sh = h / NR;
    function stripRowProfile(x0, x1) {
      var p = new Float32Array(h);
      for (var y = 0; y < h; y++) {
        var c = 0, n = 0;
        for (var x = Math.max(0, x0); x < Math.min(w, x1); x += 2) { n++; if (g[y * w + x] < 150) c++; }
        p[y] = n ? c / n : 0;
      }
      return p;
    }
    function stripColProfile(y0, y1) {
      var p = new Float32Array(w);
      for (var x = 0; x < w; x++) {
        var c = 0, n = 0;
        for (var y = Math.max(0, y0); y < Math.min(h, y1); y += 2) { n++; if (g[y * w + x] < 150) c++; }
        p[x] = n ? c / n : 0;
      }
      return p;
    }
    function fit(pts) {
      if (pts.length < 4) return null;
      var n = pts.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (var i = 0; i < n; i++) { var x = pts[i][0], y = pts[i][1]; sx += x; sy += y; sxx += x * x; sxy += x * y; }
      var den = n * sxx - sx * sx;
      if (Math.abs(den) < 1e-6) return null;
      var a = (n * sxy - sx * sy) / den, b = (sy - a * sx) / n;
      return { a: a, b: b };
    }
    var topPts = [], botPts = [], leftPts = [], rightPts = [];
    for (var ci = 0; ci < NC; ci++) {
      var x0 = Math.floor(ci * sw), x1 = Math.floor((ci + 1) * sw);
      var pr = stripRowProfile(x0, x1), ty = -1, by = -1;
      for (var y2 = 0; y2 < h; y2++) if (pr[y2] > 0.45) { ty = y2; break; }
      for (var y3 = h - 1; y3 >= 0; y3--) if (pr[y3] > 0.45) { by = y3; break; }
      var xc = (x0 + x1) / 2;
      if (ty >= 0) topPts.push([xc, ty]);
      if (by >= 0) botPts.push([xc, by]);
    }
    for (var ri = 0; ri < NR; ri++) {
      var y0 = Math.floor(ri * sh), y1 = Math.floor((ri + 1) * sh);
      var pc = stripColProfile(y0, y1), lx = -1, rx = -1;
      for (var x2 = 0; x2 < w; x2++) if (pc[x2] > 0.45) { lx = x2; break; }
      for (var x3 = w - 1; x3 >= 0; x3--) if (pc[x3] > 0.45) { rx = x3; break; }
      var yc = (y0 + y1) / 2;
      if (lx >= 0) leftPts.push([lx, yc]);
      if (rx >= 0) rightPts.push([rx, yc]);
    }
    var lt = fit(topPts), lb = fit(botPts), ll = fit(leftPts), lr = fit(rightPts);
    if (!lt || !lb || !ll || !lr) return null;
    function cross(hf, vf) {
      var den = 1 - hf.a * vf.a;
      if (Math.abs(den) < 1e-6) return null;
      var y = (hf.a * vf.b + hf.b) / den, x = vf.a * y + vf.b;
      return [x, y];
    }
    var tl = cross(lt, ll), tr = cross(lt, lr), br = cross(lb, lr), bl = cross(lb, ll);
    if (!tl || !tr || !br || !bl) return null;
    var pts = [tl, tr, br, bl];
    for (var pi = 0; pi < 4; pi++) {
      if (pts[pi][0] < -w * 0.1 || pts[pi][0] > w * 1.1 || pts[pi][1] < -h * 0.1 || pts[pi][1] > h * 1.1) return null;
    }
    var wtop = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), wbot = Math.hypot(br[0] - bl[0], br[1] - bl[1]);
    var hleft = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]), hright = Math.hypot(br[0] - tr[0], br[1] - tr[1]);
    if (Math.min(wtop, wbot) < w * 0.5 || Math.min(hleft, hright) < h * 0.5) return null;
    var mx = Math.round(Math.min(w, h) * 0.004);
    return pts.map(function (pt) { return [pt[0] - mx, pt[1] - mx]; });
  }
  /* مستطيل الجدول من خطوط إطاره: أقوى خط داكن طويل فوق/تحت/يمين/شمال */
  function borderQuad(cv) {
    var g = grayOf(cv), w = cv.width, h = cv.height;
    if (!g || !w || !h) return null;
    var rowF = new Float32Array(h), colF = new Float32Array(w);
    for (var y = 0; y < h; y++) {
      var off = y * w;
      for (var x = 0; x < w; x++) if (g[off + x] < 150) { rowF[y]++; colF[x]++; }
    }
    var rt = w * 0.55, ct = h * 0.55, top = -1, bot = -1, left = -1, right = -1;
    for (var y2 = 0; y2 < h; y2++) if (rowF[y2] > rt) { top = y2; break; }
    for (var y3 = h - 1; y3 >= 0; y3--) if (rowF[y3] > rt) { bot = y3; break; }
    for (var x2 = 0; x2 < w; x2++) if (colF[x2] > ct) { left = x2; break; }
    for (var x3 = w - 1; x3 >= 0; x3--) if (colF[x3] > ct) { right = x3; break; }
    if (top < 0 || bot < 0 || left < 0 || right < 0) return null;
    if (bot - top < h * 0.5 || right - left < w * 0.5) return null;
    var m = Math.round(Math.min(w, h) * 0.005);
    return [[left - m, top - m], [right + m, top - m], [right + m, bot + m], [left - m, bot + m]];
  }
  /* المسار الكامل: مستطيل تقريبي ← ضبط الزوايا على الإطار ← perspective ← تقويم الخطوط ← لقطة مسح */
  window.TQScan = function (img, opts) {
    opts = opts || {};
    var t0 = Date.now(), W0 = toCanvas(img, 1000), full = document.createElement('canvas');
    full.width = W0.w0; full.height = W0.h0; full.getContext('2d').drawImage(img, 0, 0);
    /* ١) تقدير ميل الورقة على نسخة صغيرة، ٢) لف الصورة، ٣) قص الهوامش البيضا،
       ٤) بعد كده القص العادي بيشتغل على صورة مستقيمة زي الأصل. */
    var rotUsed = 0, src = img;
    try {
      if (!opts.quad && opts.rot !== false) {
        var gA = grayOf(W0.c), bA = darkMap(gA, W0.c.width, W0.c.height);
        var angA = bestAngle(bA, W0.c.width, W0.c.height, -14, 14, 0.5, false);
        angA = bestAngle(bA, W0.c.width, W0.c.height, angA - 0.5, angA + 0.5, 0.1, false);
        if (Math.abs(angA) >= 0.5 && Math.abs(angA) <= 14) {
          var rotCv = rotateCanvas(full, -angA);
          var gF = grayOf(rotCv), Wf = rotCv.width, Hf = rotCv.height;
          var bx0 = Wf, bx1 = -1, by0 = Hf, by1 = -1;
          for (var yf = 0; yf < Hf; yf += 2) for (var xf = 0; xf < Wf; xf += 2) {
            if (gF[yf * Wf + xf] < 200) { if (xf < bx0) bx0 = xf; if (xf > bx1) bx1 = xf; if (yf < by0) by0 = yf; if (yf > by1) by1 = yf; }
          }
          if (bx1 - bx0 > Wf * 0.4 && by1 - by0 > Hf * 0.4) {
            var mgf = Math.round(Math.min(Wf, Hf) * 0.012);
            var cx0 = Math.max(0, bx0 - mgf), cy0 = Math.max(0, by0 - mgf);
            var cw2 = Math.min(Wf - cx0, bx1 - bx0 + 2 * mgf), ch2 = Math.min(Hf - cy0, by1 - by0 + 2 * mgf);
            var cropped = document.createElement('canvas'); cropped.width = cw2; cropped.height = ch2;
            cropped.getContext('2d').drawImage(rotCv, cx0, cy0, cw2, ch2, 0, 0, cw2, ch2);
            full = cropped; W0 = toCanvas(cropped, 1000); src = cropped;
            rotUsed = Math.round(angA * 10) / 10;
          }
        }
      }
    } catch (eRot) {}
    var aq = opts.quad ? { quad: opts.quad } : autoQuad(src, full), qd = aq.quad || initialQuad(W0, 0.02);
    /* بعد اللف والقص على حدود الورقة: لو المستطيل اللي اتلقى أضيق بكتير من الصورة،
       يبقى الهوامش ضيّعته — ناخد حدود الورقة نفسها (الصورة كلها) بدل المستطيل الضيّق. */
    /* قصّ حدود الورقة بيتعمل بس لما نكون لفّينا صورة مايلة — الصور المستقيمة
       بتفضل على مسارها المجرّب (autoQuad) بدون أي تغيير. */
    if (rotUsed) {
      var bq = null;
      try { bq = borderQuad(full); } catch (eBq) {}
      if (bq) qd = bq;
    }
    if (rotUsed && qd) {
      var qw = Math.max(Math.hypot(qd[1][0] - qd[0][0], qd[1][1] - qd[0][1]), Math.hypot(qd[2][0] - qd[3][0], qd[2][1] - qd[3][1]));
      if (qw < full.width * 0.92) qd = [[0, 0], [full.width, 0], [full.width, full.height], [0, full.height]];
    }
    var res0 = window.TQScanFromQuad(full, qd, opts, { t0: t0, iters: 0 });
    if (res0 && res0.info) res0.info.rotUsed = rotUsed;
    return res0;
  };
  window.TQScanFromQuad = function (full, quad, opts, meta) {
    opts = opts || {}; meta = meta || { t0: Date.now(), iters: 0 };
    var q = quad.map(function (p) { return p.slice(); }), cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    q = q.map(function (p) { return [cx + (p[0] - cx) * 1.012, cy + (p[1] - cy) * 1.012]; });
    var wpx = Math.max(Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), Math.hypot(q[2][0] - q[3][0], q[2][1] - q[3][1]));
    var hpx = Math.max(Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]), Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1]));
    var k = Math.min(1, (opts.maxW || 2200) / wpx), outW = Math.round(wpx * k), outH = Math.round(hpx * k);
    var out = warp(full, q, outW, outH), st = straighten(out);
    if (opts.look !== false) scanLook(st.canvas, opts.lo || 0.72, opts.hi || 0.93);
    return { canvas: st.canvas, info: { quad: q, iters: meta.iters, straighten: st.info, outW: st.canvas.width, outH: st.canvas.height, ms: Date.now() - meta.t0 } };
  };
})();
