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
    var ins = 0.03;
    quad = [[W0 * ins, H0 * ins], [W0 * (1 - ins), H0 * ins], [W0 * (1 - ins), H0 * (1 - ins)], [W0 * ins, H0 * (1 - ins)]];
    info.quadSource = 'inset';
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



/* ===== رقعة ===== */
(function(){
  var planPatched = function planColumns(ncols, hdr) {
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
  add(5, 1, 1, 14, 5); add(5, 0, 1, 12, 5);
  add(5, 1, 1, 8); add(5, 0, 1, 7); add(5, 0, 0, 6); add(5, 1, 0, 4);
  add(4, 1, 1, 4); add(4, 0, 1, 3); add(4, 0, 0, 5); add(4, 1, 0, 2);
  if (!cands.length) return null;
  cands.sort(function (a, b) { return b.score - a.score; });
  return cands[0];
}
/* قيم الصف مرتّبة يمين ← يسار على أعمدة الجدول نفسها، عشان خانة مش مقروءة ما تزحلقش الباقي */;
  var rowsPatched = function rowsToModel(parsed, plan, names) {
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
    /* القطع صح بس لو الصف اللي قبله مش تلميذ — يعني الترقيم يبدأ بـ ١
       عند الصف اللي هنقطعه. لو ١ نفسه ما اتقراش، منقطعش حد */
    if (bestLen >= 3 && bestI > 0 && bestI <= 2 && nums2[bestI] === 1) { cut = bestI; usedRun = true; }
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
  return src.map(function (p, idx) {
    var seq = rowSeq(p);                              // يمين ← يسار على أعمدة الجدول
    if (plan.monthly === 5) {
      /* ورقها: الاسم | المتوسط الشهري (٥) | الأسابيع | رقم — فالمتوسط جنب الاسم والرقم في الطرف التاني */
      seq = seq.slice(5);
      if (plan.lead) seq = seq.slice(0, Math.max(0, seq.length - 1));
    } else {
      if (plan.lead) seq = seq.slice(1);              // عمود رقم الطالب
      if (plan.monthly) seq = seq.slice(0, Math.max(0, seq.length - plan.monthly));
    }
    var groups = [];
    var n = seq.length;
    var per = plan.per || 4;
    for (var i = 0; i + per <= n; i += per) groups.push(seq.slice(i, i + per));
    if (!groups.length && n) groups.push(seq.slice(0, per));

    var weeks = groups.map(function (g) {
      var values = {}, flag = {};
      FIELDS.forEach(function (f, i) {
        var cell = g[i];
        if (!cell) { values[f.key] = null; flag[f.key] = true; return; }
        if (cell.conf < 55 || cell.v > f.max) { values[f.key] = null; flag[f.key] = true; return; }
        values[f.key] = cell.v; flag[f.key] = false;
      });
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
    return {
      id: p.id + '_' + idx,
      name: finalName,
      nameConflict: conflict,
      nameMissing: !finalName || /^طالب\s/.test(finalName),
      weeks: weeks,
      review: !!sameAll && weeks.length > 0
    };
  });
}

var workers = {};;
  function apply(){ try { window.planColumns = planPatched; window.rowsToModel = rowsPatched; } catch(e){} }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  apply(); setTimeout(apply, 600); setTimeout(apply, 2000);
})();
