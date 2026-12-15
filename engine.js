/* ===== TQEnhance: page detect -> warp -> deskew -> upscale -> normalise ===== */
/* ===== page quad detection: largest bright region -> four extreme corners =====
   Runs on a downscaled greyscale copy. Returns [tl,tr,br,bl] in full-resolution
   coordinates, or null when no confident paper-like quad is found. */
window.TQPageQuad = function (img, W0, H0) {
  var variants = [{ S: 760, q: 0.50, minArea: 0.20 }, { S: 520, q: 0.35, minArea: 0.16 }];
  for (var vi = 0; vi < variants.length; vi++) {
    var v = variants[vi];
    var S = Math.min(1, v.S / Math.max(W0, H0));
    var aw = Math.max(24, Math.round(W0 * S)), ah = Math.max(24, Math.round(H0 * S));
    var c = document.createElement('canvas'); c.width = aw; c.height = ah;
    var ctx = c.getContext('2d');
    try { ctx.drawImage(img, 0, 0, aw, ah); } catch (e) { continue; }
    var d = ctx.getImageData(0, 0, aw, ah).data;
    var g = new Uint8Array(aw * ah), hist = new Uint32Array(256), i, p, x, y;
    for (i = 0, p = 0; i < d.length; i += 4, p++) {
      var val = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0;
      g[p] = val; hist[val]++;
    }
    /* Otsu, but never below the variant's brightness floor (paper is bright) */
    var total = aw * ah, sum = 0;
    for (i = 0; i < 256; i++) sum += i * hist[i];
    var sumB = 0, wB = 0, best = 0, otsu = 128;
    for (i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue;
      var wF = total - wB; if (!wF) break;
      sumB += i * hist[i];
      var mB = sumB / wB, mF = (sum - sumB) / wF;
      var bt = wB * wF * (mB - mF) * (mB - mF);
      if (bt > best) { best = bt; otsu = i; }
    }
    var thr = Math.max(otsu, Math.round(v.q * 255));
    /* largest 4-connected bright component */
    var seen = new Uint8Array(aw * ah), stack = new Int32Array(aw * ah);
    var bestCount = 0, bestPts = null;
    for (var s0 = 0; s0 < aw * ah; s0++) {
      if (seen[s0] || g[s0] < thr) continue;
      var sp = 0; stack[sp++] = s0; seen[s0] = 1;
      var pts = [], count = 0;
      while (sp) {
        var q = stack[--sp]; count++; pts.push(q);
        var qx = q % aw, qy = (q - qx) / aw;
        if (qx > 0) { var n1 = q - 1; if (!seen[n1] && g[n1] >= thr) { seen[n1] = 1; stack[sp++] = n1; } }
        if (qx < aw - 1) { var n2 = q + 1; if (!seen[n2] && g[n2] >= thr) { seen[n2] = 1; stack[sp++] = n2; } }
        if (qy > 0) { var n3 = q - aw; if (!seen[n3] && g[n3] >= thr) { seen[n3] = 1; stack[sp++] = n3; } }
        if (qy < ah - 1) { var n4 = q + aw; if (!seen[n4] && g[n4] >= thr) { seen[n4] = 1; stack[sp++] = n4; } }
      }
      if (count > bestCount) { bestCount = count; bestPts = pts; }
    }
    if (!bestPts || bestCount < aw * ah * v.minArea) continue;
    /* extreme corners: TL=min(x+y) TR=max(x-y) BR=max(x+y) BL=min(x-y) */
    var a1 = 1e9, a2 = -1e9, b1 = 1e9, b2 = -1e9, cTL = null, cBR = null, cTR = null, cBL = null;
    for (var k = 0; k < bestPts.length; k++) {
      var idx = bestPts[k], px = idx % aw, py = (idx - px) / aw;
      var s1 = px + py, s2 = px - py;
      if (s1 < a1) { a1 = s1; cTL = [px, py]; }
      if (s1 > a2) { a2 = s1; cBR = [px, py]; }
      if (s2 > b2) { b2 = s2; cTR = [px, py]; }
      if (s2 < b1) { b1 = s2; cBL = [px, py]; }
    }
    if (!cTL || !cTR || !cBR || !cBL) continue;
    var quad = [cTL, cTR, cBR, cBL];
    /* sanity: area share, paper-like aspect, convexity, edge lengths */
    var poly = 0;
    for (var k2 = 0; k2 < 4; k2++) {
      var q1 = quad[k2], q2 = quad[(k2 + 1) % 4];
      poly += q1[0] * q2[1] - q2[0] * q1[1];
    }
    var areaFrac = Math.abs(poly) / 2 / (aw * ah);
    var wTop = Math.hypot(cTR[0] - cTL[0], cTR[1] - cTL[1]);
    var wBot = Math.hypot(cBR[0] - cBL[0], cBR[1] - cBL[1]);
    var hL = Math.hypot(cBL[0] - cTL[0], cBL[1] - cTL[1]);
    var hR = Math.hypot(cBR[0] - cTR[0], cBR[1] - cTR[1]);
    var aspect = ((wTop + wBot) / 2) / Math.max(1, (hL + hR) / 2);
    var cross = [];
    for (var k3 = 0; k3 < 4; k3++) {
      var A = quad[k3], B = quad[(k3 + 1) % 4], C = quad[(k3 + 2) % 4];
      cross.push((B[0] - A[0]) * (C[1] - B[1]) - (B[1] - A[1]) * (C[0] - B[0]));
    }
    var convex = (cross[0] > 0 && cross[1] > 0 && cross[2] > 0 && cross[3] > 0) ||
                 (cross[0] < 0 && cross[1] < 0 && cross[2] < 0 && cross[3] < 0);
    var minEdge = Math.min(wTop, wBot, hL, hR);
    var ok = areaFrac > 0.22 && areaFrac < 0.995 && aspect > 0.45 && aspect < 2.4 && convex &&
             minEdge > 0.25 * Math.min(aw, ah);
    if (!ok) continue;
    var kf = 1 / S;
    var qf = quad.map(function (q) { return [q[0] * kf, q[1] * kf]; });
    /* لو المنطقة اللي اتلقطت هي إطار الجدول مش الورقة (نسبة مش نسبة A4)
       نكبّرها 2.5% عشان خطوط الإطار تبقى جوّه الصورة بعد التصحيح */
    if (aspect < 1.33 || aspect > 1.50) {
      var cxm = 0, cym = 0;
      for (var kd = 0; kd < 4; kd++) { cxm += qf[kd][0]; cym += qf[kd][1]; }
      cxm /= 4; cym /= 4;
      qf = qf.map(function (q) { return [cxm + (q[0] - cxm) * 1.025, cym + (q[1] - cym) * 1.025]; });
      var dil = 1;
    }
    return { quad: qf,
             meta: { areaFrac: Math.round(areaFrac * 1000) / 1000, aspect: Math.round(aspect * 1000) / 1000,
                     variant: vi, thr: thr, minEdge: Math.round(minEdge), dilated: (aspect < 1.33 || aspect > 1.50) } };
  }
  return null;
};

window.TQEnhance = function (img, onStep) {
  var step = onStep || function () {};
  var W0 = img.naturalWidth || img.width, H0 = img.naturalHeight || img.height;
  if (!W0 || !H0) return null;
  var info = { srcW: W0, srcH: H0, warped: false, angle: 0, scale: 1, outW: 0, outH: 0 };

  /* ---------- 1. analysis copy ---------- */
  var S = Math.min(1, 900 / Math.max(W0, H0));
  var aw = Math.max(8, Math.round(W0 * S)), ah = Math.max(8, Math.round(H0 * S));
  var ac = document.createElement('canvas'); ac.width = aw; ac.height = ah;
  var actx = ac.getContext('2d'); actx.drawImage(img, 0, 0, aw, ah);
  var ad = actx.getImageData(0, 0, aw, ah).data;
  var g = new Uint8Array(aw * ah);
  var hist = new Uint32Array(256), i, p;
  for (i = 0, p = 0; i < ad.length; i += 4, p++) {
    var v = (0.299 * ad[i] + 0.587 * ad[i + 1] + 0.114 * ad[i + 2]) | 0;
    g[p] = v; hist[v]++;
  }
  step(0.08);

  /* Otsu threshold */
  var total = aw * ah, sum = 0;
  for (i = 0; i < 256; i++) sum += i * hist[i];
  var sumB = 0, wB = 0, best = 0, thr = 128;
  for (i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    var wF = total - wB; if (!wF) break;
    sumB += i * hist[i];
    var mB = sumB / wB, mF = (sum - sumB) / wF;
    var between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = i; }
  }
  /* paper is the brightest large region: blend Otsu with the bright tail so a bright desk is excluded */
  var cdf = 0, p50 = 0, p95 = 0, i2;
  for (i2 = 0; i2 < 256; i2++) {
    cdf += hist[i2];
    if (!p50 && cdf >= total * 0.5) p50 = i2;
    if (!p95 && cdf >= total * 0.95) { p95 = i2; break; }
  }
  var thrPaper = p50 + 0.55 * Math.max(0, p95 - p50);
  thr = Math.min(250, Math.max(thr + 8, thrPaper));

  /* ---------- 1b. page band by bright profiles ---------- */
  var thrLow = p50 + 0.18 * Math.max(0, p95 - p50);
  var rowCnt = new Int32Array(ah), colCnt = new Int32Array(aw);
  for (var y0i = 0; y0i < ah; y0i++) {
    for (var x0i = 0; x0i < aw; x0i++) {
      if (g[y0i * aw + x0i] >= thrLow) { rowCnt[y0i]++; colCnt[x0i]++; }
    }
  }
  var maxRow = 0, maxCol = 0;
  for (y0i = 0; y0i < ah; y0i++) if (rowCnt[y0i] > maxRow) maxRow = rowCnt[y0i];
  for (x0i = 0; x0i < aw; x0i++) if (colCnt[x0i] > maxCol) maxCol = colCnt[x0i];
  var ry0 = -1, ry1 = -1, cx0 = -1, cx1 = -1;
  for (y0i = 0; y0i < ah; y0i++) { if (rowCnt[y0i] > 0.55 * maxRow) { if (ry0 < 0) ry0 = y0i; ry1 = y0i; } }
  for (x0i = 0; x0i < aw; x0i++) { if (colCnt[x0i] > 0.55 * maxCol) { if (cx0 < 0) cx0 = x0i; cx1 = x0i; } }
  info.band = [ry0, ry1, cx0, cx1];
  if (ry0 < 0 || cx0 < 0) { ry0 = 0; ry1 = ah - 1; cx0 = 0; cx1 = aw - 1; }
  info.paperFrac = ((ry1 - ry0) * (cx1 - cx0)) / (aw * ah);

  /* ---------- 2. paper edges by projections ---------- */
  var minX = new Int32Array(ah).fill(-1), maxX = new Int32Array(ah).fill(-1);
  var minY = new Int32Array(aw).fill(-1), maxY = new Int32Array(aw).fill(-1);
  for (var y = ry0; y <= ry1; y++) {
    for (var x = cx0; x <= cx1; x++) {
      if (g[y * aw + x] >= thrLow) {
        if (minX[y] < 0) minX[y] = x;
        maxX[y] = x;
        if (minY[x] < 0) minY[x] = y;
        maxY[x] = y;
      }
    }
  }
  function fit(pts) { /* least squares y = m*x + b over [[x,y],...] */
    var n = pts.length; if (n < 8) return null;
    var sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (var k = 0; k < n; k++) { var px = pts[k][0], py = pts[k][1]; sx += px; sy += py; sxx += px * px; sxy += px * py; }
    var den = n * sxx - sx * sx; if (!den) return null;
    var m = (n * sxy - sx * sy) / den, b = (sy - m * sx) / n;
    return { m: m, b: b };
  }
  var leftP = [], rightP = [], topP = [], botP = [];
  var bandH = ry1 - ry0 + 1, bandW = cx1 - cx0 + 1;
  var minRun = bandW * 0.5, minRunY = bandH * 0.5;
  for (y = ry0; y <= ry1; y++) {
    if (minX[y] < 0 || (maxX[y] - minX[y]) < minRun) continue;
    leftP.push([minX[y], y]); rightP.push([maxX[y], y]);
  }
  for (x = cx0; x <= cx1; x++) {
    if (minY[x] < 0 || (maxY[x] - minY[x]) < minRunY) continue;
    topP.push([x, minY[x]]); botP.push([x, maxY[x]]);
  }
  var L = fit(leftP), R = fit(rightP), T = fit(topP), B = fit(botP);
  info.edges = !!(L && R && T && B);

  var quad = null;
  if (L && R && T && B) {
    /* left/right: x = m*y+b  -> use as x(y); top/bottom: y = m*x+b */
    function ix(LR, TB) { /* intersect x = a*y + c with y = m*x + b */
      var a = LR.m, c = LR.b, m = TB.m, b = TB.b;
      var y = (m * c + b) / (1 - m * a);
      var x = a * y + c;
      return [x / S, y / S];
    }
    var tl = ix(L, T), tr = ix(R, T), br = ix(R, B), bl = ix(L, B);
    function inb(q) { return q[0] > -W0 * 0.05 && q[0] < W0 * 1.05 && q[1] > -H0 * 0.05 && q[1] < H0 * 1.05; }
    function area(q) { var s2 = 0; for (var k = 0; k < 4; k++) { var a1 = q[k], a2 = q[(k + 1) % 4]; s2 += a1[0] * a2[1] - a2[0] * a1[1]; } return Math.abs(s2) / 2; }
    info.quadTry = [tl, tr, br, bl]; info.quadArea = area([tl, tr, br, bl]) / (W0 * H0);
    info.inb = [inb(tl), inb(tr), inb(br), inb(bl)];
    if (inb(tl) && inb(tr) && inb(br) && inb(bl) && area([tl, tr, br, bl]) > 0.22 * W0 * H0) quad = [tl, tr, br, bl];
  }
  if (!quad) {
    var pq = null;
    try { pq = window.TQPageQuad(img, W0, H0); } catch (e) { pq = null; }
    if (pq && pq.quad) { quad = pq.quad; info.quadSource = 'detected'; info.quadMeta = pq.meta; }
  }
  if (!quad) {
    /* مفيش حدود اتلقطت: منقصّش الصورة من نفسنا. القص بالهامش كان بيقطع
       خط الإطار الخارجي للجدول على الورق اللي هامشه صغير. */
    info.quadSource = 'none';
  }
  if (!info.quadSource) info.quadSource = 'linefit';
  step(0.22);

  /* ---------- 3. perspective warp ---------- */
  var src = document.createElement('canvas'); src.width = W0; src.height = H0;
  var sctx = src.getContext('2d'); sctx.drawImage(img, 0, 0);
  var srcData = sctx.getImageData(0, 0, W0, H0).data;

  var outW = W0, outH = H0, dstData = srcData;
  if (quad) {
    var p0 = quad[0], p1 = quad[1], p2 = quad[2], p3 = quad[3];
    function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
    outW = Math.round(Math.max(dist(p0, p1), dist(p3, p2)));
    outH = Math.round(Math.max(dist(p0, p3), dist(p1, p2)));
    if (outW > 40 && outH > 40) {
      /* Heckbert unit-square -> quad */
      var dx1 = p1[0] - p2[0], dx2 = p3[0] - p2[0], sx = p0[0] - p1[0] + p2[0] - p3[0];
      var dy1 = p1[1] - p2[1], dy2 = p3[1] - p2[1], sy = p0[1] - p1[1] + p2[1] - p3[1];
      var A, Bc, C, D, E, F, G = 0, H = 0;
      if (Math.abs(sx) < 1e-6 && Math.abs(sy) < 1e-6) {
        A = p1[0] - p0[0]; Bc = p3[0] - p0[0]; C = p0[0];
        D = p1[1] - p0[1]; E = p3[1] - p0[1]; F = p0[1];
      } else {
        var den = dx1 * dy2 - dx2 * dy1;
        if (!den) { den = 1e-6; }
        G = (sx * dy2 - dx2 * sy) / den;
        H = (dx1 * sy - sx * dy1) / den;
        A = p1[0] - p0[0] + G * p1[0]; Bc = p3[0] - p0[0] + H * p3[0]; C = p0[0];
        D = p1[1] - p0[1] + G * p1[1]; E = p3[1] - p0[1] + H * p3[1]; F = p0[1];
      }
      /* هامش أبيض حوالين المنطقة عشان خطوط الجدول الطرفية ما تبقاش على حد الصورة */
      var pad = Math.round(Math.max(outW, outH) * 0.03);
      var pw = outW + pad * 2, ph = outH + pad * 2;
      var dst = new Uint8ClampedArray(pw * ph * 4);
      for (var fi = 0; fi < dst.length; fi += 4) { dst[fi] = 255; dst[fi + 1] = 255; dst[fi + 2] = 255; dst[fi + 3] = 255; }
      for (var oy = 0; oy < ph; oy++) {
        var vv = (oy - pad + 0.5) / outH;
        for (var ox = 0; ox < pw; ox++) {
          var uu = (ox - pad + 0.5) / outW;
          if (uu < 0 || uu >= 1 || vv < 0 || vv >= 1) continue;
          var dd = G * uu + H * vv + 1;
          var sxp = (A * uu + Bc * vv + C) / dd, syp = (D * uu + E * vv + F) / dd;
          var di = (oy * pw + ox) * 4;
          if (sxp < 0 || syp < 0 || sxp >= W0 - 1 || syp >= H0 - 1) { dst[di] = 255; dst[di + 1] = 255; dst[di + 2] = 255; dst[di + 3] = 255; continue; }
          var x0 = sxp | 0, y0 = syp | 0, fx = sxp - x0, fy = syp - y0;
          var i00 = (y0 * W0 + x0) * 4, i10 = i00 + 4, i01 = i00 + W0 * 4, i11 = i01 + 4;
          for (var c = 0; c < 3; c++) {
            var t1 = srcData[i00 + c] * (1 - fx) + srcData[i10 + c] * fx;
            var t2 = srcData[i01 + c] * (1 - fx) + srcData[i11 + c] * fx;
            dst[di + c] = t1 * (1 - fy) + t2 * fy;
          }
          dst[di + 3] = 255;
        }
      }
      dstData = dst; info.warped = true;
      outW = pw; outH = ph; info.warpPad = pad;
    }
  }
  step(0.45);

  /* ---------- 3b. orientation: put the form's long axis horizontal ---------- */
  try {
    var oc = document.createElement('canvas'); oc.width = outW; oc.height = outH;
    oc.getContext('2d').putImageData(new ImageData(dstData, outW, outH), 0, 0);
    var os = Math.min(1, 600 / Math.max(outW, outH));
    var ow = Math.max(8, Math.round(outW * os)), oh = Math.max(8, Math.round(outH * os));
    var oc2 = document.createElement('canvas'); oc2.width = ow; oc2.height = oh;
    var ocx = oc2.getContext('2d'); ocx.drawImage(oc, 0, 0, ow, oh);
    var od = ocx.getImageData(0, 0, ow, oh).data;
    var og = new Uint8Array(ow * oh);
    for (i = 0, p = 0; i < od.length; i += 4, p++) og[p] = (0.299 * od[i] + 0.587 * od[i + 1] + 0.114 * od[i + 2]) | 0;
    var rowP = new Float64Array(oh), colP = new Float64Array(ow);
    for (y = 0; y < oh; y++) for (x = 0; x < ow; x++) {
      var inkv = 255 - og[y * ow + x];
      rowP[y] += inkv; colP[x] += inkv;
    }
    function varr(a) { var m = 0, k; for (k = 0; k < a.length; k++) m += a[k]; m /= a.length; var v = 0; for (k = 0; k < a.length; k++) { var dd2 = a[k] - m; v += dd2 * dd2; } return v / a.length; }
    var vh = varr(rowP), vv = varr(colP);
    var needRot = (vv > vh * 1.35) || (outH > outW * 1.12);
    if (needRot) {
      var tcan = document.createElement('canvas'); tcan.width = outH; tcan.height = outW;
      var tctx = tcan.getContext('2d');
      tctx.translate(outH / 2, outW / 2); tctx.rotate(Math.PI / 2);
      tctx.drawImage(oc, -outW / 2, -outH / 2);
      var tdata = tctx.getImageData(0, 0, outH, outW).data;
      dstData = tdata;
      var tmpW = outW; outW = outH; outH = tmpW;
      info.rotated90 = true;
    }
    info.aspect = outW / Math.max(1, outH);
  } catch (e) { info.rotated90 = false; }
  step(0.5);

  /* ---------- 3a. crop to the page band when no quad was accepted ---------- */
  if (!info.warped && info.band && info.band[0] >= 0 && info.paperFrac >= 0.78 && info.paperFrac < 0.97) {
    var kx = W0 / aw, ky = H0 / ah;
    var cxA = Math.max(0, Math.floor(info.band[2] * kx) - 2), cxB = Math.min(W0 - 1, Math.ceil(info.band[3] * kx) + 2);
    var cyA = Math.max(0, Math.floor(info.band[0] * ky) - 2), cyB = Math.min(H0 - 1, Math.ceil(info.band[1] * ky) + 2);
    var nw = cxB - cxA + 1, nh = cyB - cyA + 1;
    if (nw > 80 && nh > 80 && nw * nh < W0 * H0) {
      var cropped = new Uint8ClampedArray(nw * nh * 4);
      for (var yy2 = 0; yy2 < nh; yy2++) {
        var so = ((cyA + yy2) * W0 + cxA) * 4;
        cropped.set(srcData.subarray(so, so + nw * 4), yy2 * nw * 4);
      }
      dstData = cropped; outW = nw; outH = nh; info.cropped = true;
    }
  }
  /* ---------- 4. deskew by ink row profile ---------- */
  var bestAng = 0;
  try {
    var wc = document.createElement('canvas'); wc.width = outW; wc.height = outH;
    wc.getContext('2d').putImageData(new ImageData(dstData, outW, outH), 0, 0);
    var ss = Math.min(1, 700 / Math.max(outW, outH));
    var sw = Math.max(8, Math.round(outW * ss)), sh = Math.max(8, Math.round(outH * ss));
    var sc = document.createElement('canvas'); sc.width = sw; sc.height = sh;
    var scc = sc.getContext('2d'); scc.drawImage(wc, 0, 0, sw, sh);
    var sd = scc.getImageData(0, 0, sw, sh).data;
    var sg = new Uint8Array(sw * sh);
    for (i = 0, p = 0; i < sd.length; i += 4, p++) sg[p] = (0.299 * sd[i] + 0.587 * sd[i + 1] + 0.114 * sd[i + 2]) | 0;
    var bestScore = -1;
    for (var ang = -3; ang <= 3.001; ang += 0.5) {
      var rad = ang * Math.PI / 180, tn = Math.tan(rad);
      var prof = new Float64Array(sh);
      for (y = 0; y < sh; y++) {
        var acc = 0;
        for (x = 0; x < sw; x++) {
          var yy = Math.round(y + (x - sw / 2) * tn);
          if (yy < 0 || yy >= sh) continue;
          acc += (255 - sg[yy * sw + x]);
        }
        prof[y] = acc;
      }
      var mean = 0; for (y = 0; y < sh; y++) mean += prof[y]; mean /= sh;
      var varr = 0; for (y = 0; y < sh; y++) { var d2 = prof[y] - mean; varr += d2 * d2; }
      if (varr > bestScore) { bestScore = varr; bestAng = ang; }
    }
  } catch (e) { bestAng = 0; }
  info.angle = bestAng;
  step(0.62);

  /* ---------- 5. rotate residual skew + upscale + normalise ---------- */
  var base = document.createElement('canvas'); base.width = outW; base.height = outH;
  base.getContext('2d').putImageData(new ImageData(dstData, outW, outH), 0, 0);
  var rot = base;
  if (Math.abs(bestAng) > 0.2) {
    var rad2 = -bestAng * Math.PI / 180;
    var rw = outW, rh = outH;
    rot = document.createElement('canvas'); rot.width = rw; rot.height = rh;
    var rctx = rot.getContext('2d');
    rctx.fillStyle = '#fff'; rctx.fillRect(0, 0, rw, rh);
    rctx.translate(rw / 2, rh / 2); rctx.rotate(rad2);
    rctx.imageSmoothingQuality = 'high';
    rctx.drawImage(base, -rw / 2, -rh / 2);
  }

  var target = 2400;
  var scale = outW >= 2200 ? 1 : Math.min(4, Math.max(1, target / Math.max(1, outW)));
  var fw = Math.round(outW * scale), fh = Math.round(outH * scale);
  var fin = document.createElement('canvas'); fin.width = fw; fin.height = fh;
  var fctx = fin.getContext('2d');
  fctx.imageSmoothingEnabled = true; fctx.imageSmoothingQuality = 'high';
  fctx.drawImage(rot, 0, 0, fw, fh);
  info.scale = scale; info.outW = fw; info.outH = fh;
  step(0.78);

  /* illumination normalisation: divide by a wide box blur */
  if (!window.__enhNorm) { info.normalised = false; return { canvas: fin, info: info }; }
  try {
    var id = fctx.getImageData(0, 0, fw, fh);
    var px = id.data;
    var r = Math.max(6, Math.round(fw / 40));
    var ii = new Float64Array((fw + 1) * (fh + 1));
    for (y = 0; y < fh; y++) {
      var rowSum = 0;
      for (x = 0; x < fw; x++) {
        var q = (y * fw + x) * 4;
        rowSum += (px[q] * 0.299 + px[q + 1] * 0.587 + px[q + 2] * 0.114);
        ii[(y + 1) * (fw + 1) + (x + 1)] = ii[y * (fw + 1) + (x + 1)] + rowSum;
      }
    }
    for (y = 0; y < fh; y++) {
      var y0 = Math.max(0, y - r), y1 = Math.min(fh - 1, y + r);
      for (x = 0; x < fw; x++) {
        var x0 = Math.max(0, x - r), x1 = Math.min(fw - 1, x + r);
        var s = ii[(y1 + 1) * (fw + 1) + (x1 + 1)] - ii[y0 * (fw + 1) + (x1 + 1)] - ii[(y1 + 1) * (fw + 1) + x0] + ii[y0 * (fw + 1) + x0];
        var bgv = s / ((x1 - x0 + 1) * (y1 - y0 + 1));
        if (bgv < 1) bgv = 1;
        var q2 = (y * fw + x) * 4;
        for (var c2 = 0; c2 < 3; c2++) {
          var val = 128 + (px[q2 + c2] - bgv) * 1.7;
          px[q2 + c2] = val < 0 ? 0 : (val > 255 ? 255 : val);
        }
      }
    }
    fctx.putImageData(id, 0, 0);
    info.normalised = true;
  } catch (e) { info.normalised = false; }
  step(0.9);
  return { canvas: fin, info: info };
};



/* ===== رقعة: شكل الكشف بيتقري من الورقة نفسها بدل خطط ثابتة ===== */
(function () {
  var GEO = { cv: null, y0: 0, y1: 0, vx: null, bands: null };

  /* الدوال دي بتتعرف في ملفات بتتحمّل بعد engine.js، فالتركيب لازم يتأجل */
  /* حارس القطع: لو الجدول اللي اتلقط فيه عمود أعرض من ٨ أضعاف الوسيط،
     يبقى ده مش عمود اسم — ده فراغ لأن خطوط كتير ما اتلقطتش.
     الورقة الحقيقية: عمود الاسم ~٤ أضعاف، ورقم الطالب ~١.٥. */
  function gridLooksWhole(widths) {
    if (!widths || widths.length < 3) return false;
    var sorted = widths.slice().sort(function (a, b) { return a - b; });
    var medW = sorted[Math.floor(sorted.length / 2)];
    if (!medW) return false;
    return sorted[sorted.length - 1] <= 8 * medW;
  }

  function installHooks() {
    try {
      if (!window.__tqHookV && typeof window.findVLines === 'function') {
        var origV = window.findVLines;
        window.__tqOrigFindV = origV;
        window.__tqHookV = true;
        window.findVLines = function (cv, y0, y1) {
          var vx = origV.apply(null, arguments);
          try {
            /* بس المسح اللي على جسم الجدول كله، مش المسح الاحتياطي لشريط واحد */
            if (cv && (y1 - y0) > cv.height * 0.5) {
              GEO.cv = cv; GEO.y0 = y0; GEO.y1 = y1; GEO.vx = (vx || []).slice();
              window.__tqGeoDbg = { set: true, n: GEO.vx.length, y0: y0, y1: y1, h: cv.height };
            }
          } catch (e) {}
          return vx;
        };
      }
      if (!window.__tqHookB && typeof window.findBands === 'function') {
        var origB = window.findBands;
        window.__tqHookB = true;
        window.findBands = function (cv) {
          var b = origB.apply(null, arguments);
          try { GEO.bands = b; } catch (e) {}
          return b;
        };
      }
    } catch (e) {}
  }
  installHooks();
  setTimeout(installHooks, 0);
  setTimeout(installHooks, 60);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installHooks);
  setTimeout(installHooks, 600);


  /* سطور النص جوه شريط: صفوف فيها حبر، متجمّعة ومفصولة بصفوف فاضية */
  function textRuns(cv, y0, y1) {
    try {
      var w = cv.width, h = cv.height;
      var ya = Math.max(0, Math.round(y0)), yb = Math.min(h, Math.round(y1));
      var hh = yb - ya;
      if (hh < 8) return [];
      var d = cv.getContext('2d').getImageData(0, ya, w, hh).data;
      var ink = new Array(hh);
      for (var y = 0; y < hh; y++) {
        var c = 0, base = y * w * 4;
        for (var x = 0; x < w; x += 2) {
          var i = base + x * 4;
          if ((d[i] + d[i + 1] + d[i + 2]) / 3 < 128) c++;
        }
        ink[y] = c / Math.ceil(w / 2);
      }
      var mx = 0;
      for (var k = 0; k < hh; k++) if (ink[k] > mx) mx = ink[k];
      if (mx <= 0) return [];
      var thr = Math.max(0.004, mx * 0.12);
      var runs = [], start = -1;
      for (var y2 = 0; y2 < hh; y2++) {
        if (ink[y2] >= thr) { if (start < 0) start = y2; }
        else if (start >= 0) { if (y2 - start >= 6) runs.push([ya + start, ya + y2]); start = -1; }
      }
      if (start >= 0 && hh - start >= 6) runs.push([ya + start, ya + hh]);
      return runs;
    } catch (e) { return []; }
  }

  function med(a) {
    var b = a.slice().sort(function (x, y) { return x - y; });
    return b.length ? b[Math.floor(b.length / 2)] : 0;
  }

  /* نسبة الحبر في كل عمود على ارتفاع جسم الجدول: بتدي سمك كل خط */
  function colDark(cv, y0, y1) {
    var w = cv.width, h = cv.height;
    var ya = Math.max(0, Math.round(y0)), yb = Math.min(h, Math.round(y1));
    var hh = yb - ya;
    var out = new Float32Array(w);
    if (hh <= 0) return out;
    var d = cv.getContext('2d').getImageData(0, ya, w, hh).data;
    var step = Math.max(1, Math.round(hh / 400)), rows = 0;
    for (var y = 0; y < hh; y += step) {
      var base = y * w * 4;
      for (var x = 0; x < w; x++) {
        var i = base + x * 4;
        if ((d[i] + d[i + 1] + d[i + 2]) / 3 < 128) out[x] += 1;
      }
      rows++;
    }
    if (rows) for (var x2 = 0; x2 < w; x2++) out[x2] /= rows;
    return out;
  }

  function thickAt(dark, x) {
    var c0 = Math.round(x), best = 0;
    for (var s = -3; s <= 3; s++) {
      var k = c0 + s;
      if (k < 0 || k >= dark.length || dark[k] <= 0.5) continue;
      var c = 1;
      for (var a = k - 1; a >= 0 && dark[a] > 0.5; a--) c++;
      for (var b = k + 1; b < dark.length && dark[b] > 0.5; b++) c++;
      if (c > best) best = c;
    }
    return best;
  }

  /* حبر عنوان كل مجموعة: عنوان «متوسط الشهر» أطول من «الأسبوع ١»، وده اللي بيفرّقهم */
  function titleInk(cv, bands, vx, groups) {
    var w = cv.width, h = cv.height;
    var y0, y1;
    if (bands && bands.length >= 2) {
      y0 = bands[0].y0; y1 = bands[0].y1;
      /* لو شريط الرأس دمج عنوان الكشف وصف عناوين المجموعات وصف أسماء الخانات،
         بنقسمه لسطور النص بتاعته وناخد سطر عناوين المجموعات بس، وإلا عنوان
         الكشف الكبير اللي في النص بيكسب في مسابقة الحبر */
      var rowHs = [];
      for (var bi = 1; bi < bands.length; bi++) rowHs.push(bands[bi].y1 - bands[bi].y0);
      var rowH = med(rowHs);
      if (rowH && (y1 - y0) > 1.3 * rowH) {
        var runs = textRuns(cv, y0, y1);
        if (runs.length >= 2) {
          var pick = runs.length >= 3 ? runs[1] : runs[runs.length - 1];
          y0 = pick[0]; y1 = pick[1];
        } else if (runs.length === 1) {
          y0 = runs[0][0]; y1 = runs[0][1];
        }
      }
      /* لو أول شريطين قصيرين (عنوان + خانات) ناخد الأول بس */
    } else {
      y0 = Math.round(GEO.y0); y1 = Math.round(GEO.y0 + h * 0.10);
    }
    y0 = Math.max(0, Math.round(y0)); y1 = Math.min(h, Math.round(y1));
    if (y1 - y0 < 4) return groups.map(function () { return 0; });
    var d = cv.getContext('2d').getImageData(0, y0, w, y1 - y0).data;
    var hh = y1 - y0;
    var ink = groups.map(function (g) {
      var xa = Math.max(0, Math.round(vx[g[0]]) + 4);
      var xb = Math.min(w, Math.round(vx[g[1] + 1]) - 4);
      var c = 0;
      for (var y = 0; y < hh; y++) {
        var base = y * w * 4;
        for (var x = xa; x < xb; x++) {
          var i = base + x * 4;
          if ((d[i] + d[i + 1] + d[i + 2]) / 3 < 128) c++;
        }
      }
      return c;
    });
    return ink;
  }

  function infer(ncols, hdr) {
    var vx = GEO.vx, cv = GEO.cv;
    if (!vx || vx.length < 6 || !cv) return null;
    var n = vx.length - 1;
    if (ncols && ncols !== n) return null;
    var widths = [], i;
    for (i = 0; i < n; i++) widths.push(vx[i + 1] - vx[i]);
    var medW = med(widths);
    if (!medW) return null;
    /* شبكة مقطوعة = مفيش خطة، والرفض بيظهر بدل جدول غلط.
       بنعلّم عليها عشان ما نرجعش للخطة الاحتياطية وتعدّي الحراسة. */
    if (!gridLooksWhole(widths)) { GEO.cut = true; return null; }
    /* عمود الاسم: أعرض عمود بفارق واضح عن باقي الأعمدة */
    var nameIdx = 0;
    for (i = 1; i < n; i++) if (widths[i] > widths[nameIdx]) nameIdx = i;
    if (widths[nameIdx] < 1.6 * medW) return null;
    var nameRight = nameIdx >= n / 2;                       /* الاسم على اليمين؟ */

    /* فرضيتين: فيه عمود رقم في الطرف التاني، أو مفيش */
    function tryLayout(numIdx) {
      var body = [], k;
      for (k = 0; k < n; k++) if (k !== nameIdx && k !== numIdx) body.push(k);
      for (k = 1; k < body.length; k++) if (body[k] !== body[k - 1] + 1) return null;
      var bn = body.length;
      if (bn < 4) return null;
      var per = 0;
      if (bn % 5 === 0 && bn / 5 >= 1 && bn / 5 <= 12) per = 5;
      else if (bn % 4 === 0 && bn / 4 >= 1 && bn / 4 <= 12) per = 4;
      else return null;
      return { body: body, per: per, count: bn / per, numIdx: (numIdx == null ? -1 : numIdx) };
    }
    var numCand = (nameIdx === n - 1) ? 0 : (nameIdx === 0 ? n - 1 : (nameRight ? n - 1 : 0));
    var lay = tryLayout(numCand) || tryLayout(null);
    if (!lay) return null;

    /* حدود المجموعات من الخطوط التخينة، وإلا من عرض الأعمدة المتساوي */
    var dark = colDark(cv, GEO.y0, GEO.y1);
    var th = [];
    for (i = 0; i < vx.length; i++) th.push(thickAt(dark, vx[i]));
    var medTh = med(th.filter(function (t) { return t > 0; }));
    var thickTh = medTh * 1.6;
    /* سمك حرف الجدول: ورقها بيرسم الإطار أتخن من الخطوط الداخلية */
    var edgeTh = { first: th[0] || 0, last: th[th.length - 1] || 0, med: medTh };
    var groups = [], cur = [lay.body[0]];
    for (i = 1; i < lay.body.length; i++) {
      var cellPrev = lay.body[i - 1], cellNow = lay.body[i];
      var ruleIdx = cellNow;                                /* الخط بين الخليتين رقم cellNow */
      var isThick = medTh > 0 && th[ruleIdx] >= thickTh;
      if (isThick || cellNow !== cellPrev + 1) { groups.push(cur); cur = [cellNow]; }
      else cur.push(cellNow);
    }
    groups.push(cur);
    var uniform = groups.every(function (g) { return g.length === lay.per; });
    if (!uniform || groups.length !== lay.count) {
      /* الخطوط ما اتفقتش مع العدّ: نرجع للعدّ المتساوي ونقول إن الشكل مش مؤكد */
      groups = [];
      for (i = 0; i < lay.body.length; i += lay.per) {
        var g2 = [];
        for (var j = i; j < Math.min(i + lay.per, lay.body.length); j++) g2.push(lay.body[j]);
        groups.push(g2);
      }
    }
    var spans = groups.map(function (g) { return [g[0], g[g.length - 1]]; });

    /* مجموعة الشهر: اللي عنوانها أعرض حبرًا */
    var ink = titleInk(cv, GEO.bands, vx, spans);
    var order = ink.map(function (v, k) { return { k: k, v: v }; }).sort(function (a, b) { return b.v - a.v; });
    var monthlyIdx = -1, ambiguous = false;
    var inkMax = order.length ? order[0].v : 0;
    var inkMin = order.length ? order[order.length - 1].v : 0;
    if (order.length >= 2 && inkMax > 0) {
      if (inkMax >= 1.25 * Math.max(1, order[1].v)) {
        monthlyIdx = order[0].k;                       /* عنوان أطول بوضوح = مجموعة الشهر */
      } else {
        /* مش واضح من الحبر: بناخد الطرف البعيد عن الاسم (ورقها الحالي) ونسأل،
           بدل ما نخمّن الأعلى حبرًا لأن عنوان الكشف الكبير بيغيّر النتيجة */
        monthlyIdx = nameRight ? 0 : spans.length - 1;
        ambiguous = true;
      }
    } else {
      monthlyIdx = -1;
    }
    if (spans.length < 2) { monthlyIdx = -1; ambiguous = true; }

    var weeks = spans.length - (monthlyIdx >= 0 ? 1 : 0);
    var plan = {
      per: lay.per,
      lead: lay.numIdx >= 0 ? 1 : 0,
      monthly: monthlyIdx >= 0 ? lay.per : 0,
      weeks: weeks,
      score: 100,
      infer: {
        nameIdx: nameIdx,
        numIdx: lay.numIdx,
        nameRight: nameRight,
        fieldDir: nameRight ? -1 : 1,       /* اتجاه الحقول جوه المجموعة: من الاسم للطرف التاني */
        groups: spans,
        monthly: monthlyIdx,
        ink: ink,
        ambiguous: ambiguous,
        thick: !!thickTh && medTh > 0,
        edgeTh: edgeTh,
        per: lay.per,
        n: n
      }
    };
    return plan;
  }

  /* خطة احتياطية: نفس الترشيح القديم لو الهندسة مش متاحة */
  function fallbackPlan(ncols, hdr) {
    var num = (ncols && ncols >= 3) ? ncols - 1 : 0;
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
    add(5, 1, 1, 16, 1); add(5, 0, 1, 14, 1);
    add(5, 1, 1, 14, 5); add(5, 0, 1, 12, 5);
    add(5, 1, 1, 8); add(5, 0, 1, 7); add(5, 0, 0, 6); add(5, 1, 0, 4);
    add(4, 1, 1, 4); add(4, 0, 1, 3); add(4, 0, 0, 5); add(4, 1, 0, 2);
    if (!cands.length) return null;
    cands.sort(function (a, b) { return b.score - a.score; });
    return cands[0];
  }

  function planColumns(ncols, hdr) {
    GEO.cut = false;
    var p = null;
    try { p = infer(ncols, hdr); } catch (e) { p = null; window.__tqInferErr = String(e && e.message || e); }
    /* لو الهندسة متاحة ومقدرناش نستنتج الشكل، بنرفض. الخطة الاحتياطية
       بالعدّ هي اللي كانت بتحوّل الجدول المقطوع لجدول شكله معقول. */
    window.__tqPlanDbg = { geo: !!(GEO.vx && GEO.vx.length), cut: GEO.cut, p: !!p, hook: !!window.__tqHookV };
    if (GEO.vx && GEO.vx.length >= 6) return p;
    return p || fallbackPlan(ncols, hdr);
  }

  /* خريطة الخانات من الخطة نفسها: الحقول جوه المجموعة من الاسم للطرف التاني */
  function cellOfField(g, k, dir) {
    return dir < 0 ? (g[1] - k) : (g[0] + k);
  }

  function rowsToModel(parsed, plan, names) {
    /* خطة من غير هندسة = مفيش عمود معروف لكل قيمة.
       هنا كان بيحصل تخمين بالترتيب (fallbackRows) وده طلع قيم غلط في جدول شكله سليم.
       دلوقتي بنرجّع صفر صفوف، فالحارس بيرفض الجدول بدل ما يعرض تخمين. */
    if (!plan || !plan.infer) return [];
    var inf = plan.infer;
    var src = (parsed || []).filter(function (p) { return !isHeaderRow(p); });
    var hs2 = src.map(function (p) { return (p.band ? (p.band.y1 - p.band.y0) : 0); }).filter(function (x) { return x > 0; });
    var medH = hs2.length ? med(hs2) : 0;
    var cut = 0, usedRun = false;
    if (inf.numIdx >= 0) {
      var nums2 = src.map(function (p) {
        var c0 = (p.colOf || {})[inf.numIdx];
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
      if (bestLen >= 3 && bestI > 0 && bestI <= 2) { cut = bestI; usedRun = true; }
    }
    if (!usedRun) {
      /* صف الرأس في الصورة المصوّرة بيطلع تلات شرائط (عنوان مجموعات + خانات + سطر)،
         وصف التلميذ اللي اسمه مش مقروء ما يتشالش لو فيه أرقام اتقرت */
      while (cut < src.length && cut < 4) {
        var p0 = src[cut];
        var bh = p0.band ? (p0.band.y1 - p0.band.y0) : 0;
        var tall = !!(medH && bh > medH * 1.25);
        var noVals = !p0.colOf || Object.keys(p0.colOf).length === 0;
        if (tall || (isHeaderName(p0) && noVals)) cut++; else break;
      }
    }
    if (src.length - cut > 0) src = src.slice(cut);
    if (!src.length) src = parsed || [];

    var groups = inf.groups.slice();
    var ordered = inf.nameRight ? groups.slice().reverse() : groups.slice();
    var monthSpan = null, weekSpans = [];
    ordered.forEach(function (g) {
      if (inf.monthly >= 0 && g[0] === groups[inf.monthly][0]) monthSpan = g;
      else weekSpans.push(g);
    });

    function readGroup(g, p) {
      var colOf = p.colOf || {};
      var values = {}, flag = {}, extra = null;
      FIELDS.forEach(function (f, k) {
        var ci = cellOfField(g, k, inf.fieldDir);
        var c = colOf[ci];
        if (!c || c.conf < 55 || c.v > f.max) { values[f.key] = null; flag[f.key] = true; return; }
        values[f.key] = c.v; flag[f.key] = false;
      });
      if (inf.per >= 5) {
        var ai = cellOfField(g, 4, inf.fieldDir);
        var ac = colOf[ai];
        if (ac && ac.conf >= 55 && ac.v <= 25) extra = ac.v;
      }
      return { values: values, flag: flag, extra: extra };
    }

    /* ---- الشهر: الهندسة بتقول مجموعة، والبيانات بتحكم ----
       لو المجموعة اللي الهندسة اختارتها مفيهاش ولا قيمة مقروءة، ومجموعة تانية فيها قيم،
       الشهر يتحرك للي فيها قيم. ولو الاتنين فيهم قيم، بنقارن مجموع الأسابيع بالشهر. */
    function readCount(g) {
      var n = 0;
      src.forEach(function (p) {
        var co = p.colOf || {}, got = 0;
        FIELDS.forEach(function (f, k) {
          var c = co[cellOfField(g, k, inf.fieldDir)];
          if (c && c.conf >= 55 && c.v <= f.max) got++;
        });
        if (got) n++;
      });
      return n;
    }
    function sumErr(monthG, weekGs) {
      var tot = 0, cnt = 0;
      src.forEach(function (p) {
        var co = p.colOf || {};
        FIELDS.forEach(function (f, k) {
          var mc = co[cellOfField(monthG, k, inf.fieldDir)];
          if (!mc || mc.conf < 55 || mc.v > f.max) return;
          var s = 0, any = false;
          weekGs.forEach(function (g) {
            var c = co[cellOfField(g, k, inf.fieldDir)];
            if (c && c.conf >= 55 && c.v <= f.max) { s += c.v; any = true; }
          });
          if (!any) return;
          tot += Math.abs(mc.v - s) / Math.max(1, s);
          cnt++;
        });
      });
      return cnt ? tot / cnt : -1;
    }
    (function () {
      if (!monthSpan || !weekSpans.length) return;
      var cur = readCount(monthSpan);
      var alt = null, altBest = cur;
      weekSpans.forEach(function (g) { var c = readCount(g); if (c > altBest) { altBest = c; alt = g; } });
      if (alt) {
        weekSpans = weekSpans.filter(function (g) { return g !== alt; });
        weekSpans.push(monthSpan);
        monthSpan = alt;
        inf.monthMoved = true;
        return;
      }
      if (cur > 0) {
        var e1 = sumErr(monthSpan, weekSpans);
        var other = null, e2 = 1e9;
        weekSpans.forEach(function (g) {
          var rest = weekSpans.filter(function (x) { return x !== g; });
          var e = sumErr(g, rest.concat([monthSpan]));
          if (e >= 0 && e < e2) { e2 = e; other = g; }
        });
        if (other && e1 >= 0 && e2 < e1 * 0.6) {
          weekSpans = weekSpans.filter(function (g) { return g !== other; });
          weekSpans.push(monthSpan);
          monthSpan = other;
          inf.monthMoved = true;
        }
      }
    })();
    return src.map(function (p, idx) {
      var writtenWeeks = [], weeks = [];
      weekSpans.forEach(function (g) {
        var r = readGroup(g, p);
        writtenWeeks.push(r.extra);
        weeks.push({ values: r.values, flag: r.flag });
      });
      var month = null;
      if (monthSpan) { var mr = readGroup(monthSpan, p); month = { values: mr.values, flag: mr.flag, avg: mr.extra }; }
      var sameAll = weeks.every(function (w) {
        var vs = FIELDS.map(function (f) { return w.values[f.key]; });
        return vs.every(function (v) { return v != null && v === vs[0]; });
      });
      var ocrName = (p.name || '').trim();
      var numVal = null;
      if (inf.numIdx >= 0) {
        var nc = (p.colOf || {})[inf.numIdx];
        if (nc && nc.v >= 1 && nc.v <= 200) numVal = nc.v;
      }
      var listName = '';
      if (names && names.length) {
        if (numVal && names[numVal - 1]) listName = names[numVal - 1];
        else if (names[idx]) listName = names[idx];
      }
      var ocrOk = !!ocrName && !/^طالب\s/.test(ocrName) && ocrName.split(/\s+/).length >= 2 && (p.nameConf || 0) >= 60;
      var normN = function (t) { return String(t || '').replace(/[\s\u0640\u064B-\u0652]/g, ''); };
      var conflict = !!(ocrOk && listName && normN(ocrName) !== normN(listName));
      var finalName = ocrOk ? ocrName : (listName || ('طالب ' + (numVal || idx + 1)));
      return {
        id: p.id + '_' + idx,
        name: finalName,
        nameConflict: conflict,
        nameMissing: !finalName || /^طالب\s/.test(finalName),
        weeks: weeks,
        writtenWeeks: writtenWeeks,
        writtenMonth: month && month.avg != null ? month.avg : null,
        month: month,
        review: !!sameAll && weeks.length > 0
      };
    });
  }

  /* الاحتياطي: نفس منطق النسخة القديمة لو الخطة مش من الهندسة */
  function fallbackRows(parsed, plan, names) {
    var src = (parsed || []).filter(function (p) { return !isHeaderRow(p); });
    return src.map(function (p, idx) {
      var colOf = p.colOf || {};
      var keys = Object.keys(colOf).map(Number).sort(function (a, b) { return b - a; });
      var seq = keys.map(function (k) { return colOf[k]; });
      var per = (plan && plan.per) || 4;
      var groups = [];
      for (var i = 0; i + per <= seq.length; i += per) groups.push(seq.slice(i, i + per));
      var weeks = groups.map(function (g) {
        var values = {}, flag = {};
        FIELDS.forEach(function (f, k) {
          var c = g[k];
          if (!c || c.conf < 55 || c.v > f.max) { values[f.key] = null; flag[f.key] = true; return; }
          values[f.key] = c.v; flag[f.key] = false;
        });
        return { values: values, flag: flag };
      });
      return { id: p.id + '_' + idx, name: (p.name || '').trim(), nameMissing: false, weeks: weeks, writtenWeeks: [], writtenMonth: null, review: false };
    });
  }

  /* إعادة تركيب الخطة بعد ما هي تعدّل الشكل بنفسها */
  function rebuildPlan(plan, opts) {
    try {
      var inf = plan && plan.infer;
      if (!inf || !inf.n) return null;
      var n = inf.n, per = opts.per, weeks = opts.weeks;
      var numIdx = -1;
      if (opts.num === 'front') numIdx = (inf.nameIdx === 0) ? n - 1 : 0;
      else if (opts.num === 'end') numIdx = (inf.nameIdx === n - 1) ? 0 : n - 1;
      var body = [], i;
      for (i = 0; i < n; i++) if (i !== inf.nameIdx && i !== numIdx) body.push(i);
      var monCount = opts.monthly === 'none' ? 0 : 1;
      if (body.length !== per * (weeks + monCount)) return null;
      var spans = [];
      for (i = 0; i < body.length; i += per) spans.push([body[i], body[i + per - 1]]);
      var monthlyIdx = -1;
      if (monCount) {
        var near = inf.nameRight ? spans.length - 1 : 0;
        monthlyIdx = (opts.monthly === 'near') ? near : (spans.length - 1 - near);
      }
      return {
        per: per, lead: numIdx >= 0 ? 1 : 0, monthly: monCount ? per : 0,
        weeks: weeks, score: 100,
        infer: {
          nameIdx: inf.nameIdx, numIdx: numIdx, nameRight: inf.nameRight,
          fieldDir: inf.fieldDir, groups: spans, monthly: monthlyIdx,
          ink: inf.ink, ambiguous: false, thick: inf.thick, per: per, n: n
        }
      };
    } catch (e) { return null; }
  }


  /* ===== مسار OpenCV للصور: تحميل مرة واحدة عند أول صورة، وقصّ الورقة بأربع زوايا ===== */
  function cvLoad() {
    if (window.cv && window.cv.Mat) return Promise.resolve(true);
    if (window.__tqCvP) return window.__tqCvP;
    window.__tqCvP = new Promise(function (res) {
      try {
        var s = document.createElement('script');
        s.src = 'https://docs.opencv.org/4.10.0/opencv.js';
        s.onload = function () {
          var n = 0;
          var iv = setInterval(function () {
            if (window.cv && window.cv.Mat) { clearInterval(iv); res(true); }
            else if (++n > 900) { clearInterval(iv); res(false); }
          }, 100);
        };
        s.onerror = function () { res(false); };
        document.head.appendChild(s);
      } catch (e) { res(false); }
    });
    return window.__tqCvP;
  }

  function cvWarp(img) {
    try {
      if (!(window.cv && window.cv.Mat)) return null;
      var cv = window.cv;
      var W0 = img.naturalWidth || img.width, H0 = img.naturalHeight || img.height;
      if (!W0 || !H0) return null;
      var sc = Math.min(1, 1600 / Math.max(W0, H0));
      var w = Math.round(W0 * sc), h = Math.round(H0 * sc);
      var c0 = document.createElement('canvas'); c0.width = w; c0.height = h;
      c0.getContext('2d').drawImage(img, 0, 0, w, h);
      var src = cv.imread(c0), gray = new cv.Mat(), blur = new cv.Mat(), edges = new cv.Mat();
      cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
      cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);
      cv.Canny(blur, edges, 50, 150);
      var conts = new cv.MatVector(), hier = new cv.Mat();
      cv.findContours(edges, conts, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      var best = null, bestA = 0;
      for (var i = 0; i < conts.size(); i++) { var c = conts.get(i); var a = cv.contourArea(c); if (a > bestA) { bestA = a; best = c; } }
      var quad = null;
      if (best) {
        var peri = cv.arcLength(best, true), ap = new cv.Mat();
        cv.approxPolyDP(best, ap, 0.02 * peri, true);
        if (ap.rows === 4) { quad = []; for (var k = 0; k < 4; k++) quad.push([ap.data32S[k * 2], ap.data32S[k * 2 + 1]]); }
        ap.delete();
      }
      src.delete(); gray.delete(); blur.delete(); edges.delete(); conts.delete(); hier.delete();
      if (!quad) return null;
      var s2 = quad.slice().sort(function (a, b) { return (a[0] + a[1]) - (b[0] + b[1]); });
      var tl = s2[0], br = s2[3];
      var s3 = quad.slice().sort(function (a, b) { return (a[0] - a[1]) - (b[0] - b[1]); });
      var tr = s3[3], bl = s3[0];
      var W = Math.round(Math.max(Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), Math.hypot(br[0] - bl[0], br[1] - bl[1])));
      var H = Math.round(Math.max(Math.hypot(bl[0] - tl[0], bl[1] - tl[1]), Math.hypot(br[0] - tr[0], br[1] - tr[1])));
      if (!(W > 200 && H > 150)) return null;
      var s4 = cv.imread(c0);
      var st = cv.matFromArray(4, 1, cv.CV_32FC2, [tl[0], tl[1], tr[0], tr[1], br[0], br[1], bl[0], bl[1]]);
      var dt = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, W - 1, 0, W - 1, H - 1, 0, H - 1]);
      var M = cv.getPerspectiveTransform(st, dt), dst = new cv.Mat();
      cv.warpPerspective(s4, dst, M, new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(255, 255, 255, 255));
      var g2 = new cv.Mat(); cv.cvtColor(dst, g2, cv.COLOR_RGBA2GRAY);
      var b2 = new cv.Mat(); cv.GaussianBlur(g2, b2, new cv.Size(0, 0), 3);
      var sh = new cv.Mat(); cv.addWeighted(g2, 1.9, b2, -0.9, 0, sh);
      var rg = new cv.Mat(); cv.cvtColor(sh, rg, cv.COLOR_GRAY2RGBA);
      var outC = document.createElement('canvas'); outC.width = W; outC.height = H;
      cv.imshow(outC, rg);
      s4.delete(); st.delete(); dt.delete(); M.delete(); dst.delete(); g2.delete(); b2.delete(); sh.delete(); rg.delete();
      return { canvas: outC, info: { srcW: W0, srcH: H0, warped: true, angle: 0, scale: Math.round((W / W0) * 100) / 100, outW: W, outH: H, quadSource: 'opencv' } };
    } catch (e) { return null; }
  }

  function apply() {
    installHooks();
    try { window.__tqRebuildPlan = rebuildPlan; } catch (e) {}
    /* تسوية الإضاءة: الصورة ÷ نسخة مموّهة بشدة = الظل يختفي والخطوط تفضل.
       بتتجرّب بس لما محاولة OpenCV العادية ترفض، فمش بتغيّر أي صورة بتتقرا دلوقتي. */
    function cvFlat(img) {
      try {
        var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        if (!w || !h) return null;
        var c = document.createElement('canvas'); c.width = w; c.height = h;
        var g = c.getContext('2d'); g.drawImage(img, 0, 0, w, h);
        var s2 = 200;
        var sb = document.createElement('canvas');
        sb.width = Math.max(1, Math.round(w / s2)); sb.height = Math.max(1, Math.round(h / s2));
        var sg = sb.getContext('2d'); sg.imageSmoothingEnabled = true;
        sg.drawImage(img, 0, 0, sb.width, sb.height);
        var b = document.createElement('canvas'); b.width = w; b.height = h;
        var bg = b.getContext('2d'); bg.imageSmoothingEnabled = true;
        bg.drawImage(sb, 0, 0, w, h);
        var id = g.getImageData(0, 0, w, h), bd = bg.getImageData(0, 0, w, h);
        var d = id.data, e = bd.data, i, f, lum;
        for (i = 0; i < d.length; i += 4) {
          lum = (e[i] + e[i + 1] + e[i + 2]) / 3 + 1;
          f = 200 / lum;
          d[i] = Math.min(255, d[i] * f);
          d[i + 1] = Math.min(255, d[i + 1] * f);
          d[i + 2] = Math.min(255, d[i + 2] * f);
        }
        g.putImageData(id, 0, 0);
        return c;
      } catch (e2) { return null; }
    }
    try { window.__tqCvEnsure = cvLoad; window.__tqCvEnhance = cvWarp; window.__tqFlat = cvFlat; } catch (e) {}
    try { window.planColumns = planColumns; window.rowsToModel = rowsToModel; window.__taqyeemInfer = true; } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  apply(); setTimeout(apply, 600); setTimeout(apply, 2000);
})();
